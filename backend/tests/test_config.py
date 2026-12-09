"""The settings split: DatabaseSettings is what migrations load, Settings is
what the app loads. The app's prod invariants must not leak into the first."""

import pytest
from pydantic import ValidationError

from app.core.config import DatabaseSettings, Settings

DATABASE_URL = "postgresql+asyncpg://user:secret@db.example:5432/performance_review"


@pytest.fixture
def prod_environment_with_database_url_only(monkeypatch: pytest.MonkeyPatch) -> None:
    # Exactly the prod migration job's environment (scripts/azure/setup.sh).
    monkeypatch.setenv("PR_ENVIRONMENT", "prod")
    monkeypatch.setenv("PR_DATABASE_URL", DATABASE_URL)
    for name in (
        "PR_ENTRA_TENANT_ID",
        "PR_ENTRA_CLIENT_ID",
        "PR_ENTRA_CLIENT_SECRET",
        "PR_SSO_REDIRECT_URI",
        "PR_SESSION_SECRET",
    ):
        monkeypatch.delenv(name, raising=False)


@pytest.mark.usefixtures("prod_environment_with_database_url_only")
def test_database_settings_load_in_prod_without_sso() -> None:
    assert DatabaseSettings(_env_file=None).database_url == DATABASE_URL


@pytest.mark.usefixtures("prod_environment_with_database_url_only")
def test_app_settings_still_refuse_prod_without_sso() -> None:
    with pytest.raises(ValidationError, match="SSO is mandatory in prod"):
        Settings(_env_file=None)


def test_database_settings_require_the_async_driver() -> None:
    with pytest.raises(ValidationError, match="postgresql\\+asyncpg://"):
        DatabaseSettings(database_url="postgresql://user:secret@db.example/x", _env_file=None)
