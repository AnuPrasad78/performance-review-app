"""GET /api/evaluations/export/status — the review board's CSV export: the
whole matched set (no paging), the roster columns plus Form Status and
Submitted Date, honoring the composed search/filter/sort the board runs.
Repositories are stubbed through the shared board fixtures."""

import datetime

import pytest

from app.models.employee import Employee
from app.services import roster_read
from tests.evaluation_fixtures import (
    IDENTITY,
    evaluation,
    make_board_client,
    roster_employee,
)

ASHA_EMAIL = "asha_menon@emids.com"

#: The roster columns render in the 2026 master-data template's own order
#: (Employee ID first, the four leader-role email columns beside their
#: roles), then the board's two columns.
EXPECTED_HEADER = (
    "﻿Employee ID,Employee Name,Email,Designation,Date of Joining,Location,Org,"
    "Business Unit,Current Account,Project,Reporting Manager,"
    "Reporting Manager Email,Delivery Manager,Delivery Manager Email,"
    "Delivery Head,Delivery Head Email,Business Partner,Business Partner Email,"
    "Status,Form Status,Submitted Date"
)


def export(client: object, **params: str) -> object:
    return client.get("/api/evaluations/export/status", params=params, headers=IDENTITY)


def csv_lines(response: object) -> list[str]:
    return [line for line in response.content.decode("utf-8").split("\r\n") if line]


def _board() -> object:
    """Four roster rows spanning the lifecycle: Bilal mid self-eval, Devika
    stored not-started, Cara signed and in the manager phase, and Asha with
    no evaluation row at all."""
    asha = roster_employee("EMP-V001", "Asha Menon")
    bilal = roster_employee("EMP-V002", "Bilal Khan")
    cara = roster_employee("EMP-V003", "Cara Fernandes")
    devika = roster_employee("EMP-V004", "Devika Nair")
    rows = [
        evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id="EMP-V002"),
        evaluation("NOT_STARTED", employee_id="EMP-V004"),
        evaluation(
            "IN_MANAGER_REVIEW",
            employee_id="EMP-V003",
            employee_signed_at=datetime.datetime(
                2027, 1, 10, 14, 30, tzinfo=datetime.UTC
            ),
        ),
    ]
    return make_board_client([asha, bilal, cara, devika], rows, admin_emails=[ASHA_EMAIL])


def test_the_export_renders_every_matched_row_with_board_columns() -> None:
    client = _board()

    response = export(client)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/csv")
    assert 'attachment; filename="review-status.csv"' in response.headers["content-disposition"]
    lines = csv_lines(response)
    assert lines[0] == EXPECTED_HEADER
    assert len(lines) == 5  # header + 4 rows: the whole roster, no paging
    assert response.status_code == 200
    # The board's display words, from the stored lifecycle: the open word
    # reads In progress, the stored not-started and the no-row cases Not
    # started, the manager phase (past submission) Submitted — with the
    # signature date beside it only where the form closed.
    assert lines[1].startswith("EMP-V001,Asha Menon")
    assert lines[1].endswith("Not started,")
    assert lines[2].startswith("EMP-V002,Bilal Khan")
    assert lines[2].endswith("In progress,")
    assert lines[3].startswith("EMP-V003,Cara Fernandes")
    assert lines[3].endswith("Submitted,2027-01-10")
    assert lines[4].startswith("EMP-V004,Devika Nair")
    assert lines[4].endswith("Not started,")


def test_the_export_builds_each_wire_row_once_per_employee(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Regression: each roster cell rebuilt the whole wire row, so the board
    # export cost 14 row builds per employee instead of one.
    built: list[str] = []
    original = roster_read.to_row

    def counting_to_row(employee: Employee) -> object:
        built.append(employee.employee_id)
        return original(employee)

    monkeypatch.setattr(roster_read, "to_row", counting_to_row)
    client = _board()

    response = export(client)

    assert response.status_code == 200
    assert built == ["EMP-V001", "EMP-V002", "EMP-V003", "EMP-V004"]


def test_the_export_honors_the_board_search_sort_and_status_filter() -> None:
    client = _board()

    response = export(client, search="Khan", status="self_evaluation_in_progress")

    lines = csv_lines(response)
    assert len(lines) == 2  # header + Bilal alone: in-progress status
    assert lines[1].startswith("EMP-V002,Bilal Khan,bilal_khan@emids.com,Software Engineer")


def test_the_status_filter_narrows_to_the_completed_bucket_in_board_order() -> None:
    client = _board()

    response = export(
        client, status="in_manager_review", sortBy="employeeName", sortOrder="desc"
    )

    lines = csv_lines(response)
    assert len(lines) == 2  # header + Cara alone: in-manager-review status
    assert lines[1].startswith("EMP-V003,Cara Fernandes,cara_fernandes@emids.com,Software Engineer")


def test_a_missing_cycle_answers_cycle_missing() -> None:
    asha = roster_employee("EMP-V001", "Asha Menon")
    client = make_board_client([asha], [], cycle=None, admin_emails=[ASHA_EMAIL])

    response = export(client)

    assert response.status_code == 404
    assert response.json()["code"] == "cycle_missing"


def test_the_export_requires_an_admin_identity() -> None:
    client = _board()

    anonymous = client.get("/api/evaluations/export/status")
    non_admin = client.get(
        "/api/evaluations/export/status", headers={"X-Stub-User": "bilal_khan@emids.com"}
    )

    assert anonymous.status_code == 401
    assert non_admin.status_code == 403
