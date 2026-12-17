"""admin_accounts — runtime-managed admin identities (the hybrid role model).

The env allow-list (PR_STUB_ADMIN_EMAILS) carries the MASTER admins:
console access by configuration, so no table edit can strand them. The
ordinary admins a master admin creates live here. Deactivation, never
deletion — an admin who loses the console keeps their row, so the activity
ledger's history still names real people, and a re-activation resumes the
same row.

Emails are stored normalized lowercase — the same rule every sign-in
lookup follows — and the lower() unique index is the DB-level backstop, so
two spellings of one address can never both hold a row.

access_level (pr_0022) is the admin's Users-surface capability word:
'view_only' reads the roster, 'edit' adds single-row writes, 'full' adds
the CSV import. Masters never consult it — their level is full by
definition. Config masters are untouchable from the app.

business_unit (pr_0023) is the admin's data scope: one nullable word
narrowing every employee-data surface to that business unit (matched as a
comma-token, the roster cells being ", "-joined lists). business_partner
and delivery_head (pr_0024) are the same contract on the other two
narrowing axes — the dimensions AND together, each NULL meaning "no
constraint on that dimension", and all three NULL the unscoped admin (the
create-time default, every pre-existing admin's state, masters by
definition).
"""

import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, Index, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base

#: The download permission's server default as a SQL expression — the
#: migration and the column's server_default must state the same truth.
CAN_DOWNLOAD_REVIEWS_DEFAULT = "true"

STATUS_ACTIVE = "ACTIVE"
STATUS_INACTIVE = "INACTIVE"
ADMIN_ACCOUNT_STATUSES = (STATUS_ACTIVE, STATUS_INACTIVE)

ACCESS_LEVEL_VIEW_ONLY = "view_only"
ACCESS_LEVEL_EDIT = "edit"
ACCESS_LEVEL_FULL = "full"
ACCESS_LEVELS = (ACCESS_LEVEL_VIEW_ONLY, ACCESS_LEVEL_EDIT, ACCESS_LEVEL_FULL)


class AdminAccount(Base):
    __tablename__ = "admin_accounts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('ACTIVE', 'INACTIVE')",
            name="ck_admin_accounts_status",
        ),
        CheckConstraint(
            "access_level IN ('view_only', 'edit', 'full')",
            name="ck_admin_accounts_access_level",
        ),
    )

    admin_account_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(255))
    #: Filled from the roster row when the person is on it; a bare address
    #: otherwise — never a made-up name.
    display_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    status: Mapped[str] = mapped_column(String(20), server_default=STATUS_ACTIVE)
    #: The Users-surface ladder: view_only < edit < full. Defaults to full,
    #: so pre-existing admins never lose a capability when this column lands.
    #: server_default fills existing rows at migration time; default= only
    #: applies at INSERT (flush) — SQLAlchemy never evaluates column
    #: defaults at construction, so test fixtures state the level
    #: explicitly.
    access_level: Mapped[str] = mapped_column(
        String(20), default=ACCESS_LEVEL_FULL, server_default=ACCESS_LEVEL_FULL
    )
    #: The data scope (pr_0023): the business unit this admin's console is
    #: narrowed to, or NULL for "every business unit" — the create-time
    #: default and every pre-existing admin's state. No CHECK and no
    #: default on purpose: the valid words are the roster's own business
    #: units, discovered through the facets read, so a new one must not
    #: cost a migration; the service layer normalizes instead (blank →
    #: NULL, over-long → admin_scope_invalid).
    business_unit: Mapped[str | None] = mapped_column(String(150), nullable=True)
    #: The other two scope dimensions (pr_0024), same contract as
    #: business_unit above but String(500): the roster's BP/DH cells are
    #: ", "-joined multi-name lists (pr_0017) whose single names can run
    #: long, and a scope must be able to hold any token the roster can.
    business_partner: Mapped[str | None] = mapped_column(String(500), nullable=True)
    delivery_head: Mapped[str | None] = mapped_column(String(500), nullable=True)
    #: The review-document download permission (pr_0030): whether this admin
    #: may download employees' evaluation forms — the review status page's
    #: "Download submitted reviews" bulk ZIP and the profile card's
    #: per-employee PDF. True is the create-time default, so pre-existing
    #: admins and a bare create keep the capability they always had; a
    #: master admin is never constrained by it (configuration outranks the
    #: table, the same rule the scope words follow).
    can_download_reviews: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=CAN_DOWNLOAD_REVIEWS_DEFAULT
    )
    #: The master admin who ran the create — the ledger's "who did this".
    created_by_email: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    deactivated_at: Mapped[datetime.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    deactivated_by: Mapped[str | None] = mapped_column(String(255), nullable=True)


Index("uq_admin_accounts_email_lower", func.lower(AdminAccount.email), unique=True)
