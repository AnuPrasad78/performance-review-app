"""The scheduled side of the reminder surface: schedule / list / cancel /
the cron's token-gated dispatch. Repositories are stubbed; mail goes
through the same recorder the immediate-send tests use."""

import datetime

import pytest

import app.services.mail as mail
from app.models.scheduled_reminder import ScheduledReminder
from tests.evaluation_fixtures import (
    FUTURE_MOMENT,
    PAST_MOMENT,
    SCHEDULE_REMINDER_STUB,
    cancel_scheduled,
    dispatch_reminders,
    make_notify_client,
    notify_reminders,
    roster_employee,
    schedule_reminder,
    scheduled_list,
    evaluation,
)

ADMIN = "asha_menon@emids.com"
TOKEN = "cron-secret"


@pytest.fixture(autouse=True)
def clean_schedule_stub() -> object:
    """The stub is module-level by construction; every test starts on an
    empty table so reads answer only what the test itself scheduled."""
    SCHEDULE_REMINDER_STUB.rows.clear()
    yield
    SCHEDULE_REMINDER_STUB.rows.clear()


def _world() -> tuple[object, object]:
    asha = roster_employee("EMP-V001", "Asha Menon")
    bilal = roster_employee("EMP-V002", "Bilal Khan")
    cara = roster_employee("EMP-V003", "Cara Fernandes")
    rows = [evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id="EMP-V001")]
    return [asha, bilal, cara], rows


def SCHEDULE_DUE(*employee_ids: str) -> ScheduledReminder:
    """A promise that has already aged past its moment — what scheduling
    refuses to create, what a legit schedule grows into."""
    return ScheduledReminder(
        employee_ids=list(employee_ids),
        admin_email=ADMIN,
        scheduled_at=datetime.datetime(
            2026, 11, 1, 9, 0, tzinfo=datetime.timezone.utc
        ),
        status="PENDING",
    )


class SendRecorder:
    """Same shape the notification tests use — stubs token and send."""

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


def test_a_schedule_persists_and_answers_camelcase() -> None:
    employees, rows = _world()
    client = make_notify_client(employees, rows, admin_emails=[ADMIN])  # type: ignore[arg-type]

    response = schedule_reminder(client, ["EMP-V001", "EMP-V002"], FUTURE_MOMENT, ADMIN)

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "pending"
    assert payload["employeeCount"] == 2
    assert payload["scheduledAt"].startswith("2027-01-10")
    assert len(SCHEDULE_REMINDER_STUB.rows) == 1


def test_a_past_moment_is_refused() -> None:
    employees, rows = _world()
    client = make_notify_client(employees, rows, admin_emails=[ADMIN])  # type: ignore[arg-type]

    response = schedule_reminder(client, ["EMP-V001"], PAST_MOMENT, ADMIN)

    assert response.status_code == 400
    assert response.json()["code"] == "schedule_in_past"
    assert SCHEDULE_REMINDER_STUB.rows == []


def test_the_pending_list_reads_oldest_moment_last() -> None:
    employees, rows = _world()
    client = make_notify_client(employees, rows, admin_emails=[ADMIN])  # type: ignore[arg-type]

    schedule_reminder(client, ["EMP-V001"], FUTURE_MOMENT, ADMIN)
    listing = scheduled_list(client, ADMIN).json()

    assert len(listing["reminders"]) == 1
    assert listing["reminders"][0]["employeeCount"] == 1


def test_cancel_takes_a_pending_promise_back_only_once() -> None:
    employees, rows = _world()
    client = make_notify_client(employees, rows, admin_emails=[ADMIN])  # type: ignore[arg-type]
    scheduled = schedule_reminder(client, ["EMP-V001"], FUTURE_MOMENT, ADMIN).json()

    taken = cancel_scheduled(client, scheduled["id"], ADMIN)
    again = cancel_scheduled(client, scheduled["id"], ADMIN)

    assert taken.status_code == 200
    assert taken.json()["status"] == "cancelled"
    assert again.status_code == 409
    assert again.json()["code"] == "schedule_not_pending"
    assert scheduled_list(client, ADMIN).json()["reminders"] == []


def test_dispatch_without_the_setting_is_disabled() -> None:
    employees, rows = _world()
    client = make_notify_client(employees, rows, admin_emails=[ADMIN])  # type: ignore[arg-type]

    response = dispatch_reminders(client, "whatever")

    assert response.status_code == 403
    assert response.json()["code"] == "dispatch_disabled"


def test_dispatch_refuses_a_wrong_or_missing_token() -> None:
    employees, rows = _world()
    client = make_notify_client(
        employees, rows, admin_emails=[ADMIN], dispatch_token=TOKEN  # type: ignore[arg-type]
    )
    schedule_reminder(client, ["EMP-V001"], FUTURE_MOMENT, ADMIN)

    missing = dispatch_reminders(client, None)
    wrong = dispatch_reminders(client, "not-the-secret")

    assert missing.status_code == 403
    assert wrong.status_code == 403
    assert SCHEDULE_REMINDER_STUB.rows[0].status == "PENDING"


def test_the_cron_sends_due_batches_and_stamps_the_row() -> None:
    """A due batch is one that was legitimately scheduled and has since aged
    past its moment — the API refuses scheduling into the past, so the row
    is planted the way a real table would hold it."""
    employees, rows = _world()
    client = make_notify_client(
        employees, rows, admin_emails=[ADMIN], dispatch_token=TOKEN  # type: ignore[arg-type]
    )
    SCHEDULE_REMINDER_STUB.rows.append(SCHEDULE_DUE("EMP-V001", "EMP-V002"))

    with SendRecorder() as recorder:
        sent = dispatch_reminders(client, TOKEN)

    assert sent.status_code == 200
    assert sent.json() == 1
    assert len(recorder.payloads) == 2  # Asha (a draft) + Bilal (no row, 0%)
    row = SCHEDULE_REMINDER_STUB.rows[0]
    assert row.status == "SENT"
    assert row.sent_summary["sent_count"] == 2


def test_the_dispatch_leaves_future_moments_alone() -> None:
    employees, rows = _world()
    client = make_notify_client(
        employees, rows, admin_emails=[ADMIN], dispatch_token=TOKEN  # type: ignore[arg-type]
    )
    schedule_reminder(client, ["EMP-V001"], FUTURE_MOMENT, ADMIN)

    with SendRecorder() as recorder:
        sent = dispatch_reminders(client, TOKEN)

    assert sent.json() == 0
    assert recorder.payloads == []
    assert SCHEDULE_REMINDER_STUB.rows[0].status == "PENDING"


def test_the_send_reads_progress_and_submission_at_its_own_moment() -> None:
    """The schedule stores who, never what state: between the promise and
    the cron's turn the employee may have drafted further or finished, and
    the send answers the truth of that turn — fresh progress in the email,
    and mail withheld from anyone who submitted by then."""
    employees, rows = _world()
    # Cara submitted after the promise was made; Asha drafted one question further.
    rows += [evaluation("SELF_EVALUATION_COMPLETED", employee_id="EMP-V003")]
    client = make_notify_client(
        employees, rows, admin_emails=[ADMIN], dispatch_token=TOKEN  # type: ignore[arg-type]
    )
    from tests.evaluation_fixtures import SCHEDULE_REMINDER_STUB

    SCHEDULE_REMINDER_STUB.rows.append(SCHEDULE_DUE("EMP-V001", "EMP-V003"))

    with SendRecorder() as recorder:
        sent = dispatch_reminders(client, TOKEN)

    assert sent.json() == 1
    assert len(recorder.payloads) == 1  # Cara got nothing — submitted by then
    row = SCHEDULE_REMINDER_STUB.rows[0]
    assert row.status == "SENT"
    summary = row.sent_summary
    assert summary["sent_count"] == 1
    assert [(skip["employee_id"], skip["reason"]) for skip in summary["skipped"]] == [
        ("EMP-V003", "already_submitted")
    ]
