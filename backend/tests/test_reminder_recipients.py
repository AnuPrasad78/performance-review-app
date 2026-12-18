"""GET /api/evaluations/reminder-recipients — the Notify page's "select all
matching": every employee the board's filters match who would get a
reminder (form still open, roster row active), unpaged, in board order.
Repositories are stubbed through the shared board fixtures."""

import datetime

from tests.evaluation_fixtures import (
    IDENTITY,
    evaluation,
    make_board_client,
    roster_employee,
)

ADMIN = "asha_menon@emids.com"


def _board() -> object:
    """Six rows covering every case the rule decides: Asha has no evaluation
    row (not started), Bilal is mid self-eval, Devika stored not-started,
    Cara submitted and in the manager phase, Esha submitted only, and Farid
    is untouched but inactive."""
    asha = roster_employee("EMP-V001", "Asha Menon")
    bilal = roster_employee("EMP-V002", "Bilal Khan")
    cara = roster_employee("EMP-V003", "Cara Fernandes")
    devika = roster_employee("EMP-V004", "Devika Nair")
    esha = roster_employee("EMP-V005", "Esha Kapoor")
    farid = roster_employee("EMP-V006", "Farid Sheikh")
    farid.employment_status = "Inactive"
    signed = datetime.datetime(2027, 1, 10, 14, 30, tzinfo=datetime.UTC)
    rows = [
        evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id="EMP-V002"),
        evaluation("IN_MANAGER_REVIEW", employee_id="EMP-V003", employee_signed_at=signed),
        evaluation("NOT_STARTED", employee_id="EMP-V004"),
        evaluation("SELF_EVALUATION_COMPLETED", employee_id="EMP-V005", employee_signed_at=signed),
    ]
    return make_board_client(
        [asha, bilal, cara, devika, esha, farid], rows, admin_emails=[ADMIN]
    )


def recipients(client: object, **params: str) -> object:
    return client.get("/api/evaluations/reminder-recipients", params=params, headers=IDENTITY)


def test_every_open_active_employee_is_a_recipient_without_paging() -> None:
    response = recipients(_board())

    assert response.status_code == 200
    # Board order (name ascending); submitted Cara and Esha and inactive
    # Farid are out — exactly who a send would mail.
    assert response.json() == {"employeeIds": ["EMP-V001", "EMP-V002", "EMP-V004"]}


def test_the_status_filter_narrows_within_the_open_forms() -> None:
    client = _board()

    in_progress = recipients(client, status="self_evaluation_in_progress")
    pending = recipients(client, status="self_evaluation_open")

    assert in_progress.json() == {"employeeIds": ["EMP-V002"]}
    assert pending.json() == {"employeeIds": ["EMP-V001", "EMP-V002", "EMP-V004"]}


def test_a_submitted_only_filter_has_no_recipients() -> None:
    response = recipients(_board(), status="self_evaluation_completed")

    assert response.status_code == 200
    assert response.json() == {"employeeIds": []}


def test_search_and_filters_compose_like_the_board() -> None:
    response = recipients(_board(), search="bilal")

    assert response.json() == {"employeeIds": ["EMP-V002"]}


def test_recipients_need_an_admin() -> None:
    response = _board().get(
        "/api/evaluations/reminder-recipients",
        headers={"X-Stub-User": "bilal_khan@emids.com"},
    )

    assert response.status_code in (401, 403)
