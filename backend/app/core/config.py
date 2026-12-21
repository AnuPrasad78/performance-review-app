"""Typed application settings, loaded exclusively from environment variables.

Why this module exists: configuration is the seam between runtime environments
(developer laptop, CI, a deployed server). Nothing else in the app may read
os.environ directly — the one source of truth is this class, so a mistake like
a hardcoded credential is structurally impossible, not just discouraged.

The PR_ prefix keeps these variables namespaced when this process shares an
environment with other tooling (alembic, dev servers, ...).
"""

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class DatabaseSettings(BaseSettings):
    """The database connection alone: everything a migration runner needs.

    alembic/env.py loads this, not Settings, so the migration job runs with
    nothing but PR_DATABASE_URL — and the app-only invariants on Settings
    (prod requires SSO and a session key) never block a schema upgrade.
    Settings extends this class, so the URL and its rule live here once.
    """

    # extra="ignore": a shared .env file carries the app's other PR_ keys.
    model_config = SettingsConfigDict(env_prefix="PR_", env_file=".env", extra="ignore")

    # Required with no default: neither the app nor a migration starts without it.
    # postgresql+asyncpg://<user>:<password>@<host>:<port>/<database>
    # Azure Database for PostgreSQL enforces TLS: append ?ssl=require there.
    database_url: str

    @field_validator("database_url")
    @classmethod
    def require_async_driver(cls, value: str) -> str:
        # The engine in app.core.db is async-only; a sync `postgresql://`
        # scheme would boot today and only fail at the first connection.
        # Fail at boot instead.
        if not value.startswith("postgresql+asyncpg://"):
            raise ValueError(
                "PR_DATABASE_URL must start with postgresql+asyncpg:// "
                "(the async driver), got: " + value.split(":")[0]
            )
        return value


class Settings(DatabaseSettings):
    model_config = SettingsConfigDict(env_prefix="PR_", env_file=".env", extra="forbid")

    app_name: str = "Performance Review API"

    # The stub-auth crutch is only ever legal in a developer environment; the
    # validator below turns a misconfigured prod deploy into an instant boot
    # failure rather than an unauthenticated enterprise app.
    environment: Literal["dev", "prod"] = "dev"

    # Connection pool, per process. The total a deployment can open is
    # replicas x workers x (pool_size + max_overflow); keep it under the
    # server's max_connections (docs/deployment.md has the arithmetic).
    db_pool_size: int = Field(default=5, ge=1)
    db_max_overflow: int = Field(default=5, ge=0)
    # Seconds to wait for a free pooled connection before failing the request.
    db_pool_timeout: int = Field(default=10, ge=1)
    # Recycle connections before Azure's idle-connection reaping can kill them.
    db_pool_recycle: int = Field(default=1800, ge=60)

    # Stub-auth phase: header that carries the acting user until SSO arrives.
    stub_user_header: str = "X-Stub-User"

    # Entra ID (Microsoft) OIDC login. Empty defaults keep SSO disabled in dev;
    # the prod validator below refuses to boot without them — identity in prod
    # never falls back to a stub.
    entra_tenant_id: str = ""
    entra_client_id: str = ""
    entra_client_secret: str = ""
    sso_redirect_uri: str = ""

    # Where the SPA lives; the SSO callback bounces the browser here. Same
    # origin as PR_SSO_REDIRECT_URI in the Vite-proxied dev setup.
    app_url: str = "http://localhost:5173"

    # Signs the server-side session cookie (JWT). Not loaded from Entra —
    # it is this app's own credential, independent of the IdP.
    session_secret: str = ""
    session_cookie_name: str = "pr_session"

    # The roster employees' shared sign-in password on the email form
    # (Key Vault secret `provision-password`, the same scheme as the Apex
    # portal) — and every role's fallback when its own password is unset.
    # Empty keeps the form email-only in dev and closed in prod. When any
    # form password is set, a correct pair earns the same session cookie
    # as SSO, and the stub header stops being honored, so knowing an
    # address is no longer enough.
    provision_password: str = ""

    # The console personas' own form passwords (the lead's split of the
    # shared one): masters answer PR_MASTER_ADMIN_PASSWORD, ordinary
    # admins PR_ADMIN_PASSWORD, roster employees the shared
    # PR_PROVISION_PASSWORD. A role whose own password is unset falls
    # back to the shared one; a role with no credential at all cannot use
    # the form (its persona signs in through SSO, or through the
    # address-only dev regime when no password exists anywhere).
    master_admin_password: str = ""
    admin_password: str = ""

    # Submission-receipt mail: the no-reply mailbox Microsoft Graph sends the
    # self-evaluation acknowledgment from (the Entra app registration needs
    # the Mail.Send application permission, admin-consented). Empty disables
    # the notification — same dev-safe pattern as the Entra endpoints above.
    mail_sender_address: str = ""

    # Brand artwork is no longer configured by URL: both mails embed the
    # app package's assets/mail files as inline Graph attachments referenced
    # by content id. See services/mail.py.
    portal_url: str = ""

    # The reminder dispatch's one credential (PR_DISPATCH_TOKEN): the server
    # cron presents it on POST /api/notifications/self-eval-reminders/dispatch
    # so due scheduled sends can fire when nobody is signed in. Empty keeps
    # the dispatch disabled — the same dev-safe pattern as the sender
    # address, and prod cron environments set it in the Key Vault.
    dispatch_token: str = ""

    # The in-process dispatch heartbeat (PR_DISPATCH_INTERVAL, seconds): with
    # the dispatch token set, the api process itself checks for due scheduled
    # reminders this often — the admin session's lifetime plays no part.
    dispatch_interval_seconds: int = 120

    # The console's MASTER admins (hybrid roles, pr_0020): this env list is
    # the one role source an app edit can never touch — the master admins
    # who create, deactivate and reactivate the ordinary admins that live in
    # the admin_accounts table. The variable keeps its historical name so a
    # running deployment's configuration survives the change of meaning; its
    # master_admin_emails_normalized alias documents the new semantics.
    # Env syntax:
    #   PR_STUB_ADMIN_EMAILS='["boss@emids.com"]'
    # Everyone not listed here — and not holding an active admin_accounts
    # row — is the employee persona.
    stub_admin_emails: list[str] = []

    # Supporting documents on the self-evaluation: hard ceiling on one
    # attachment's bytes and the allowed extension/content-type vocabulary.
    # The service reads these — never hardcode the cutoff in a route.
    documents_max_upload_bytes: int = Field(default=10 * 1024 * 1024, ge=1024)
    documents_allowed_extensions: list[str] = [
        ".pdf",
        ".doc",
        ".docx",
        ".jpg",
        ".png",
        ".eml",
        ".msg",
    ]
    documents_allowed_content_types: list[str] = [
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "image/jpeg",
        "image/png",
        "message/rfc822",
        "application/vnd.ms-outlook",
    ]

    # The activity ledger's storage cap (PR_ACTIVITY_MAX_CSV_BYTES): an
    # uploaded CSV's exact bytes ride its ledger row only while they fit;
    # larger uploads keep their filename and lose their content, so one
    # giant file can never bloat the table the Logs page reads.
    activity_max_csv_bytes: int = Field(default=4 * 1024 * 1024, ge=1024)

    # Vite's default dev-server origin; extend per environment via PR_CORS_ORIGINS.
    cors_origins: list[str] = ["http://localhost:5173"]

    # AI providers, in fallback order: the internal company LLM gateway first
    # (an OpenAI-style endpoint: base URL, API key, model name), then the
    # public OpenAI API as the fallback. Empty keys mean "provider not
    # configured" — the summarizer answers ai_not_configured at request time
    # instead of failing the boot, so a laptop without credentials still
    # starts the app. Provider talk is httpx-only; no SDK anywhere.
    ai_gateway_base_url: str = ""
    ai_gateway_api_key: str = ""
    ai_gateway_model: str = ""
    ai_openai_api_key: str = ""
    ai_openai_model: str = ""
    # The fallback's endpoint: the public OpenAI API unless an environment
    # names another host speaking the same wire format — Azure OpenAI's v1
    # endpoint (https://<resource>.openai.azure.com/openai/v1) accepts the
    # key as a Bearer token and takes the deployment name as the model.
    ai_openai_base_url: str = "https://api.openai.com/v1"

    # Per-request timeout against one provider (seconds), and how many times
    # a fallback-able provider failure (timeout, connection error, 5xx,
    # unparseable body) is retried on that same provider before the client
    # moves to the next one. 4xx answers are never retried or fallback.
    ai_timeout_seconds: int = Field(default=30, ge=1)
    ai_max_retries: int = Field(default=2, ge=0)

    # The document summarizer's map-reduce shape: extracted text is split on
    # paragraph boundaries into chunks of this many characters, and every
    # outgoing request's text (a chunk or a consolidation input) must stay
    # under the context ceiling — a larger document answers the structured
    # ai_context_exceeded envelope, never a raw provider failure.
    ai_summary_chunk_chars: int = Field(default=6000, ge=1)
    ai_summary_max_context_chars: int = Field(default=40000, ge=1)

    # The vision reads' budget: per-image bytes after normalization (the
    # base64 wire form is a third larger) and how many images one document
    # may ride — a scanned PDF beyond the count answers its first pages.
    ai_vision_max_image_bytes: int = Field(default=2_500_000, gt=0)
    ai_vision_max_images_per_document: int = Field(default=4, ge=1)

    @property
    def stub_admin_emails_normalized(self) -> frozenset[str]:
        return frozenset(
            one.strip().lower()
            for one in self.stub_admin_emails
            if one.strip() != ""
        )

    @property
    def master_admin_emails_normalized(self) -> frozenset[str]:
        """The same list under its post-hybrid meaning (pr_0020): this env
        list names the MASTER admins — configuration, never editable from
        the app. Ordinary admins live in the admin_accounts table, managed
        at runtime by a master admin; core/auth.resolve_role is where the
        two sources meet."""
        return self.stub_admin_emails_normalized

    @model_validator(mode="after")
    def stub_auth_only_in_dev(self) -> "Settings":
        # No secret check here is intentional: production identity comes from
        # SSO. The invariant we must hold is that the stub credential path
        # cannot be enabled where real credentials exist.
        if self.environment == "prod" and self.stub_user_header.strip() == "":
            raise ValueError("stub_user_header must be unset/empty in prod")
        return self

    @model_validator(mode="after")
    def password_sign_in_needs_a_session_key(self) -> "Settings":
        # A password sign-in is only as good as the cookie it issues; without
        # a signing key every correct password would bounce at the next call.
        if self.password_sign_in_enabled and self.session_secret.strip() == "":
            raise ValueError(
                "a form password (PR_PROVISION_PASSWORD / "
                "PR_MASTER_ADMIN_PASSWORD / PR_ADMIN_PASSWORD) requires "
                "PR_SESSION_SECRET"
            )
        return self

    @model_validator(mode="after")
    def prod_identity_comes_from_sso(self) -> "Settings":
        # A prod deploy without the Entra endpoint values or a session
        # signing key would boot into an app no one can sign into; fail the
        # boot instead of the first login.
        if self.environment != "prod":
            return self
        missing = [
            name
            for name, value in (
                ("PR_ENTRA_TENANT_ID", self.entra_tenant_id),
                ("PR_ENTRA_CLIENT_ID", self.entra_client_id),
                ("PR_ENTRA_CLIENT_SECRET", self.entra_client_secret),
                ("PR_SSO_REDIRECT_URI", self.sso_redirect_uri),
                ("PR_SESSION_SECRET", self.session_secret),
            )
            if value.strip() == ""
        ]
        if missing:
            raise ValueError("SSO is mandatory in prod; missing " + ", ".join(missing))
        return self

    @property
    def password_sign_in_enabled(self) -> bool:
        # Any of the three form passwords turns the check on.
        return (
            self.provision_password.strip() != ""
            or self.master_admin_password.strip() != ""
            or self.admin_password.strip() != ""
        )

    def password_for_role(self, role: str) -> str | None:
        """The form credential the persona must answer: their own role's
        password when one is configured, else the shared provision
        password (the fallback ops asked for), else None — the form holds
        no credential for that persona and cannot authenticate it."""
        own = {
            "master_admin": self.master_admin_password,
            "admin": self.admin_password,
            "employee": self.provision_password,
        }.get(role, "").strip()
        if own != "":
            return own
        shared = self.provision_password.strip()
        return shared if shared != "" else None

    @property
    def email_only_sign_in(self) -> bool:
        # The trust-the-typed-address crutch: developer machines only, and
        # never once a password exists to check.
        return self.environment == "dev" and not self.password_sign_in_enabled

    @property
    def sso_enabled(self) -> bool:
        return (
            self.entra_tenant_id.strip() != ""
            and self.entra_client_id.strip() != ""
            and self.entra_client_secret.strip() != ""
            and self.sso_redirect_uri.strip() != ""
            and self.session_secret.strip() != ""
        )


@lru_cache
def get_database_settings() -> DatabaseSettings:
    """Cached accessor for processes that only talk to the database
    (alembic/env.py): it never applies the app's boot invariants."""
    return DatabaseSettings()


@lru_cache
def get_settings() -> Settings:
    """Cached accessor — FastAPI dependencies call this per request; the cache
    turns that into one parse per process instead of one per request."""
    return Settings()
