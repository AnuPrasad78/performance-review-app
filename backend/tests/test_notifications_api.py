"""POST /api/notifications/self-eval-reminders — the admin Notify send:
skip rules, per-recipient results, auth gate, and the mocked transport.
Repositories are stubbed; mail goes through a monkeypatched _send_sync."""

import app.services.mail as mail
from tests.evaluation_fixtures import (
    evaluation,
    make_notify_client,
    notify_reminders,
    roster_employee,
)
from tests.mail_fixtures import ThrottlingMailbox

ADMIN = "asha_menon@emids.com"
EMPLOYEE = "cara_fernandes@emids.com"


class SendRecorder:
    """Stubs the mail module's two network seams (token + send) and records
    every payload _send_sync was asked to deliver. `fail` turns each send
    into a transport failure (the swallow path) instead."""

    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.payloads: list[dict] = []
        self._originals = ()

    def __enter__(self) -> "SendRecorder":
        self._originals = (mail._acquire_token, mail._send_sync)

        async def token(settings: object) -> str:
            return "test-token"

        mail._acquire_token = token
        if self.fail:

            def failing(url: str, headers: dict, payload: dict) -> None:
                raise mail.MailDeliveryError("graph down")

            mail._send_sync = failing
        else:
            mail._send_sync = lambda url, headers, payload: self.payloads.append(payload)
        return self

    def __exit__(self, *exc: object) -> None:
        mail._acquire_token, mail._send_sync = self._originals


def _notify_world() -> dict[str, object]:
    """Asha halfway through a draft, Bilal submitted, Cara untouched (no
    row), Devika deactivated — every skip reason plus both sender shapes."""
    asha = roster_employee("EMP-V001", "Asha Menon")
    bilal = roster_employee("EMP-V002", "Bilal Khan")
    cara = roster_employee("EMP-V003", "Cara Fernandes")
    devika = roster_employee("EMP-V004", "Devika Nair")
    devika.employment_status = "Inactive"
    rows = [
        evaluation(
            "SELF_EVALUATION_IN_PROGRESS",
            employee_id="EMP-V001",
            q1_employee_response="Led the intake rewrite",
            q2_employee_response="Owned the API surface",
        ),
        evaluation(
            "SELF_EVALUATION_COMPLETED",
            employee_id="EMP-V002",
            q1_employee_response="Led the intake rewrite",
            q2_employee_response="Owned the API surface",
            q3_employee_response="Grew into design reviews",
            q4_employee_response="Mentored two juniors",
            self_rating=4,
            employee_overall_comments="Steady year",
        ),
    ]
    return {"employees": [asha, bilal, cara, devika], "rows": rows}


def test_admin_sends_to_live_rows_and_skips_the_rest() -> None:
    world = _notify_world()
    client = make_notify_client(world["employees"], world["rows"], admin_emails=[ADMIN])  # type: ignore[arg-type]

    with SendRecorder() as recorder:
        response = notify_reminders(
            client,
            ["EMP-V001", "EMP-V002", "EMP-V003", "EMP-V005", "EMP-V004"],
            ADMIN,
        )

    assert response.status_code == 200
    payload = response.json()
    assert payload["sentCount"] == 2  # Asha (a draft) + Cara (untouched, 0%)
    assert payload["failedCount"] == 0
    assert [(skip["employeeId"], skip["reason"]) for skip in payload["skipped"]] == [
        ("EMP-V002", "already_submitted"),
        ("EMP-V005", "not_found"),
        ("EMP-V004", "inactive"),
    ]
    assert payload["reviewYear"] == 2026
    assert payload["deadline"].startswith("2027-01-15")
    # One addressed send per recipient, Graph's sendMail shape, skip order kept.
    assert len(recorder.payloads) == 2
    addresses = {
        payload["message"]["toRecipients"][0]["emailAddress"]["address"]
        for payload in recorder.payloads
    }
    assert addresses == {"asha_menon@emids.com", "cara_fernandes@emids.com"}


def test_a_send_failure_counts_as_failed_without_breaking_the_batch() -> None:
    world = _notify_world()
    client = make_notify_client(world["employees"], world["rows"], admin_emails=[ADMIN])  # type: ignore[arg-type]

    with SendRecorder(fail=True):
        response = notify_reminders(client, ["EMP-V001", "EMP-V003"], ADMIN)

    assert response.status_code == 200
    payload = response.json()
    assert payload["sentCount"] == 0
    assert payload["failedCount"] == 2
    assert payload["skipped"] == []


def test_blank_sender_reports_failure_for_every_candidates() -> None:
    world = _notify_world()
    client = make_notify_client(
        world["employees"], world["rows"], admin_emails=[ADMIN], sender_address=""  # type: ignore[arg-type]
    )

    response = notify_reminders(client, ["EMP-V001", "EMP-V003"], ADMIN)

    assert response.status_code == 200
    payload = response.json()
    assert payload["sentCount"] == 0
    assert payload["failedCount"] == 2


def test_employee_persona_is_refused() -> None:
    world = _notify_world()
    client = make_notify_client(world["employees"], world["rows"], admin_emails=[ADMIN])  # type: ignore[arg-type]

    response = notify_reminders(client, ["EMP-V001"], EMPLOYEE)

    assert response.status_code == 403
    assert response.json()["code"] == "admin_required"


def test_empty_selection_is_a_400_with_a_human_detail() -> None:
    world = _notify_world()
    client = make_notify_client(world["employees"], world["rows"], admin_emails=[ADMIN])  # type: ignore[arg-type]

    response = notify_reminders(client, [], ADMIN)

    assert response.status_code == 400
    assert response.json()["code"] == "selection_empty"


def test_oversized_selection_is_refused() -> None:
    world = _notify_world()
    client = make_notify_client(world["employees"], world["rows"], admin_emails=[ADMIN])  # type: ignore[arg-type]

    response = notify_reminders(client, [f"EMP-X{index}" for index in range(501)], ADMIN)

    assert response.status_code == 400
    assert response.json()["code"] == "selection_too_large"


def test_missing_cycle_is_the_shared_404() -> None:
    world = _notify_world()
    client = make_notify_client(
        world["employees"], world["rows"], cycle=None, admin_emails=[ADMIN]  # type: ignore[arg-type]
    )

    response = notify_reminders(client, ["EMP-V001"], ADMIN)

    assert response.status_code == 404
    assert response.json()["code"] == "cycle_missing"


def test_a_via_dup_intersects_nothing() -> None:
    """A duplicated id sends once: the selection dedupes in order."""
    world = _notify_world()
    client = make_notify_client(world["employees"], world["rows"], admin_emails=[ADMIN])  # type: ignore[arg-type]

    with SendRecorder() as recorder:
        response = notify_reminders(client, ["EMP-V001", "EMP-V001"], ADMIN)

    assert response.status_code == 200
    assert response.json()["sentCount"] == 1
    assert len(recorder.payloads) == 1


def test_a_bulk_send_reaches_everyone_through_a_throttling_mailbox() -> None:
    """The 17 Dec prod run: 819 reminders, 460 lost to Graph's 429
    ApplicationThrottled (MailboxConcurrency) because sends raced past the
    mailbox's concurrency and were never retried. Every recipient must land."""
    employees = [
        roster_employee(f"EMP-T{index:03d}", f"Test Person{index:03d}")
        for index in range(30)
    ]
    client = make_notify_client(employees, [], admin_emails=[ADMIN])
    mailbox = ThrottlingMailbox()

    with SendRecorder():
        mail._send_sync = mailbox.send
        response = notify_reminders(
            client, [employee.employee_id for employee in employees], ADMIN
        )

    assert response.status_code == 200
    payload = response.json()
    assert payload["sentCount"] == 30
    assert payload["failedCount"] == 0
    assert mailbox.accepted == 30
    assert mailbox.deferred == 0
