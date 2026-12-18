"""The reminder receipts ledger and the Notified tab's read: immediate and
scheduled sends receipt together, and the endpoint answers one entry per
event — pending moments first (the timers), mail history after."""

import datetime

import pytest

import app.services.mail as mail
from app.models.reminder_receipt import ReminderReceipt
from tests.evaluation_fixtures import (
    RECEIPT_STUB,
    SCHEDULE_REMINDER_STUB,
    evaluation,
    make_notify_client,
    notify_reminders,
    roster_employee,
)

ADMIN = "asha_menon@emids.com"
TOKEN = "cron-secret"


@pytest.fixture(autouse=True)
def clean_stubs() -> object:
    SCHEDULE_REMINDER_STUB.rows.clear()
    RECEIPT_STUB.rows.clear()
    yield
    SCHEDULE_REMINDER_STUB.rows.clear()
    RECEIPT_STUB.rows.clear()


class SendRecorder:
    def __init__(self) -> None:
        self.payloads: list[dict] = []
        self._originals = ()

    def __enter__(self) -> "SendRecorder":
        self._originals = (mail._acquire_token, mail._send_sync)

        async def token(settings: object) -> str:
            return "test-token"

        mail._acquire_token = token
        mail._send_sync = lambda url, headers, payload: self.payloads.append(payload)
        return self

    def __exit__(self, *exc: object) -> None:
        mail._acquire_token, mail._send_sync = self._originals


def _world() -> tuple[object, object]:
    asha = roster_employee("EMP-V001", "Asha Menon")
    bilal = roster_employee("EMP-V002", "Bilal Khan")
    cara = roster_employee("EMP-V003", "Cara Fernandes")
    rows = [evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id="EMP-V001")]
    return [asha, bilal, cara], rows


def test_an_immediate_send_receipts_every_recipient() -> None:
    employees, rows = _world()
    client = make_notify_client(employees, rows, admin_emails=[ADMIN])  # type: ignore[arg-type]

    with SendRecorder():
        notify_reminders(client, ["EMP-V001", "EMP-V003"], ADMIN)

    assert [(r.employee_id, r.notification_kind) for r in RECEIPT_STUB.rows] == [
        ("EMP-V001", "IMMEDIATE"),
        ("EMP-V003", "IMMEDIATE"),
    ]


def test_a_receipt_freezes_the_progress_the_email_quoted() -> None:
    # One employee one-seventh done, another untouched: the receipt's snapshot
    # reads each one's progress as it stood at the send — the log must be
    # able to answer "what was the progress when the mail left", whatever
    # the roster read says later.
    from app.models.evaluation import RESPONSE_TOPICS

    asha = roster_employee("EMP-V001", "Asha Menon")
    bilal = roster_employee("EMP-V002", "Bilal Khan")
    cara = roster_employee("EMP-V003", "Cara Fernandes")
    draft = evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id="EMP-V001")
    setattr(draft, RESPONSE_TOPICS[0][1], "Delivered the intake rewrite.")
    client = make_notify_client([asha, bilal, cara], [draft], admin_emails=[ADMIN])  # type: ignore[arg-type]

    with SendRecorder():
        notify_reminders(client, ["EMP-V001", "EMP-V003"], ADMIN)

    assert {r.employee_id: r.progress_percent for r in RECEIPT_STUB.rows} == {
        "EMP-V001": 14,
        "EMP-V003": 0,
    }


def test_a_cron_send_receipts_under_its_batch() -> None:
    from app.models.scheduled_reminder import ScheduledReminder

    employees, rows = _world()
    client = make_notify_client(
        employees, rows, admin_emails=[ADMIN], dispatch_token=TOKEN  # type: ignore[arg-type]
    )
    row = ScheduledReminder(
        employee_ids=["EMP-V001", "EMP-V003"],
        admin_email=ADMIN,
        scheduled_at=datetime.datetime(
            2026, 11, 1, 9, 0, tzinfo=datetime.UTC
        ),
        status="PENDING",
    )
    SCHEDULE_REMINDER_STUB.rows.append(row)
    row.id = 1  # the stub's add() assigns in-row identity; the direct plant names its own

    with SendRecorder():
        client.post(
            "/api/notifications/self-eval-reminders/dispatch",
            headers={"Authorization": f"Bearer {TOKEN}"},
        )

    assert [(r.employee_id, r.notification_kind, r.scheduled_reminder_id) for r in RECEIPT_STUB.rows] == [
        ("EMP-V001", "SCHEDULED", 1),
        ("EMP-V003", "SCHEDULED", 1),
    ]


def test_the_notified_tab_dockets_promises_then_history() -> None:
    employees, rows = _world()
    client = make_notify_client(employees, rows, admin_emails=[ADMIN])  # type: ignore[arg-type]

    from app.models.scheduled_reminder import ScheduledReminder

    SCHEDULE_REMINDER_STUB.rows.append(
        ScheduledReminder(
            employee_ids=["EMP-V002"],
            admin_email=ADMIN,
            scheduled_at=datetime.datetime(
                2027, 1, 10, 9, 0, tzinfo=datetime.UTC
            ),
            status="PENDING",
        )
    )
    RECEIPT_STUB.rows.append(
        ReminderReceipt(
            employee_id="EMP-V001",
            notification_kind="IMMEDIATE",
            emailed_at=datetime.datetime(
                2026, 11, 30, 12, 0, tzinfo=datetime.UTC
            ),
            progress_percent=17,
        )
    )

    listing = client.get(
        "/api/notifications/reminders/notified",
        headers={"X-Stub-User": ADMIN},
    )

    assert listing.status_code == 200
    entries = listing.json()["entries"]
    assert [entry["state"] for entry in entries] == ["scheduled", "sent"]
    assert entries[0]["sendAt"].startswith("2027-01-10")
    assert entries[0]["employee"]["employeeId"] == "EMP-V002"
    # A scheduled promise quotes no progress — its mail has not left yet.
    assert entries[0]["progressPercent"] is None
    assert entries[1]["emailedAt"].startswith("2026-11-30")
    assert entries[1]["employee"]["employeeId"] == "EMP-V001"
    # The send's own snapshot rides along, not today's roster number.
    assert entries[1]["progressPercent"] == 17
    # Roster columns ride along at full fidelity.
    assert entries[1]["employee"]["name"] == "Asha Menon"
    # The evaluation columns ride the entry itself — the Logs table renders
    # its pill and Submitted date straight off the event, no roster join.
    assert entries[1]["evaluationStatus"] == "self_evaluation_in_progress"
    assert entries[1]["submittedAt"] is None
    # An employee the cycle has not reached is not-started by definition.
    assert entries[0]["evaluationStatus"] == "not_started"


def test_the_ledger_answers_every_receipt_beyond_any_roster_page_cap() -> None:
    """The Logs table renders the ledger whole — each entry carries its own
    evaluation columns, so no roster paging cap can drop an event."""
    employees = [roster_employee(f"EMP-B{n:03d}", f"Batch Employee {n}") for n in range(150)]
    client = make_notify_client(
        employees, [], admin_emails=[ADMIN]  # type: ignore[arg-type]
    )
    for n in range(150):
        RECEIPT_STUB.rows.append(
            ReminderReceipt(
                employee_id=f"EMP-B{n:03d}",
                notification_kind="IMMEDIATE",
                emailed_at=datetime.datetime(
                    2026, 12, 1, 9, n % 60, tzinfo=datetime.UTC
                ),
                progress_percent=33,
            )
        )

    listing = client.get(
        "/api/notifications/reminders/notified",
        headers={"X-Stub-User": ADMIN},
    )

    assert listing.status_code == 200
    entries = listing.json()["entries"]
    assert len(entries) == 150
    assert all(entry["evaluationStatus"] == "not_started" for entry in entries)
    assert {entry["employee"]["employeeId"] for entry in entries} == {
        f"EMP-B{n:03d}" for n in range(150)
    }
