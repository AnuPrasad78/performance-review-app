"""Shared backend test fixtures.

Hermetic Settings: tests never read the developer's local `.env` — except
the modules that declare `needs_local_dotenv` on purpose.

The local `.env` is exactly where real deployments differ — a mail-wired
submission receipt (`PR_MAIL_SENDER_ADDRESS`), special stub admins, anything
a developer is experimenting with. Every test builds its own Settings
explicitly, so the local file leaking those values into them makes suite
results machine-dependent: the disabled-mail guard fails on any machine
whose `.env` carries a sender address, and an env key the branch doesn't
declare yet is an `extra_forbidden` error in every Settings-constructing
test. Branch differences belong in the fixtures that state them explicitly.

One deliberate exception: test_roster_persistence runs against the real
database, whose URL comes from the local `.env`, so that module carries
`pytestmark = pytest.mark.needs_local_dotenv` and this fixture stands down
for it.

For every other test the autouse fixture points pydantic-settings at no
env file for the length of the test (and restores the class afterwards).
Process-env vars (`PR_*` exported into the shell) still apply — CI may
legitimately drive them — but the local file does not.
"""

import pytest

from app.core.config import Settings


@pytest.fixture(autouse=True)
def settings_ignore_local_dotenv(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> None:
    if request.node.get_closest_marker("needs_local_dotenv"):
        return
    config = dict(Settings.model_config)
    config["env_file"] = None
    monkeypatch.setattr(Settings, "model_config", config)
