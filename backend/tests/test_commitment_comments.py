"""The goal sheet's third column, live: the wire joins the words from
evaluations.manager_commitment_comments by row position, the employee's
write path can never plant one (the JSONB keeps exactly two keys), the
manager saves ride rule 1 — the words are saveable while the review is
open and lock once the manager's review completes — and the delegation
covered-save shares every rule. Repositories are stubbed; no database is
involved."""

import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.repositories.employee_repository import get_employee_repository
from app.repositories.evaluation_repository import get_evaluation_repository
from app.repositories.review_cycle_repository import get_review_cycle_repository
from tests.evaluation_fixtures import (
    CYCLE,
    GOAL_PASSED_CYCLE,
    PASSED_CYCLE,
    WINDOW_OPEN_GOAL_AHEAD_CYCLE,
    evaluation,
    roster_employee,
)

EMPLOYEE = roster_employee("EMP-C001", "Asha Menon")
MANAGER = roster_employee("EMP-C002", "Priya Raghavan")

UTC = datetime.UTC
IDENTITY = {"X-Stub-User": "asha_menon@emids.com"}
MANAGER_IDENTITY = {"X-Stub-User": "priya_raghavan@emids.com"}


class CycleRepository:
    def __init__(self, cycle: object = CYCLE) -> None:
        self._cycle = cycle

    async def current(self) -> object:
        return self._cycle


class StubRosterRepository:
    def __init__(self, employees: list[Employee], rows: dict[str, object]) -> None:
        self._employees = {one.employee_id: one for one in employees}
        self._rows = rows

    async def get(self, employee_id: str) -> Employee | None:
        return self._employees.get(employee_id)

    async def get_by_email(self, email: str) -> Employee | None:
        return next((one for one in self._employees.values() if one.email == email), None)

    async def get_many(self, employee_ids: list[str]) -> dict[str, Employee]:
        return {
            one_id: self._employees[one_id]
            for one_id in employee_ids
            if one_id in self._employees
        }

    async def has_direct_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        return any(
            one.reporting_manager == manager_name
            and one.employee_id != exclude_employee_id
            for one in self._employees.values()
        )

    async def direct_reportees(
        self, manager_name: str, exclude_employee_id: str, review_year: int
    ) -> list[tuple[Employee, object | None]]:
        pairs = [
            (one, self._rows.get(one.employee_id))
            for one in self._employees.values()
            if one.reporting_manager == manager_name
            and one.employee_id != exclude_employee_id
        ]
        return sorted(pairs, key=lambda pair: (pair[0].employee_name, pair[0].employee_id))


class MutableEvaluationRepository:
    def __init__(self, row: Evaluation | None) -> None:
        self.row = row

    async def get_for_employee(self, employee_id: str, review_year: int) -> Evaluation | None:
        if self.row is None or self.row.employee_id != employee_id:
            return None
        return self.row

    async def add(self, evaluation: Evaluation) -> None:
        self.row = evaluation


def make_client(
    cycle: object = CYCLE,
    evaluation_row: Evaluation | None = None,
) -> tuple[TestClient, MutableEvaluationRepository]:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored"
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    roster = StubRosterRepository(
        [EMPLOYEE, MANAGER],
        {evaluation_row.employee_id: evaluation_row} if evaluation_row is not None else {},
    )
    app.dependency_overrides[get_employee_repository] = lambda: roster
    evaluations = MutableEvaluationRepository(evaluation_row)
    app.dependency_overrides[get_evaluation_repository] = lambda: evaluations
    app.dependency_overrides[get_review_cycle_repository] = lambda: CycleRepository(cycle)
    return TestClient(app), evaluations


def submitted_row(overrides: dict[str, object] | None = None) -> Evaluation:
    row = evaluation(
        "SELF_EVALUATION_COMPLETED",
        employee_id=EMPLOYEE.employee_id,
        employee_signed_at=datetime.datetime(2026, 11, 25, tzinfo=UTC),
        forward_commitments=[
            {"commitment": "Own the intake rewrite", "support": "Lead mentoring"},
            {"commitment": "Document the runbook", "support": "N/A"},
        ],
    )
    for key, value in (overrides or {}).items():
        setattr(row, key, value)
    return row


def test_wire_joins_the_words_by_row_position() -> None:
    row = submitted_row({"manager_commitment_comments": ["Reword to be sharper"]})
    client, _ = make_client(evaluation_row=row)

    response = client.get("/api/evaluations/me", headers=IDENTITY)

    assert response.status_code == 200
    commitments = response.json()["forwardCommitments"]
    assert commitments[0]["managerComment"] == "Reword to be sharper"
    # A row whose word was never written reads as absent, never as "".
    assert commitments[1]["managerComment"] is None


def test_employee_payload_never_plants_a_word() -> None:
    row = submitted_row()
    client, repo = make_client(evaluation_row=row)

    response = client.patch(
        "/api/evaluations/me",
        json={
            "forwardCommitments": [
                {
                    "commitment": "Own the intake rewrite",
                    "support": "Lead mentoring",
                    "managerComment": "injected",
                }
            ]
        },
        headers=IDENTITY,
    )

    assert response.status_code == 200
    stored_rows = repo.row.forward_commitments
    assert set(stored_rows[0]) == {"commitment", "support"}
    # The read join consults the column — still untouched, so None.
    assert response.json()["forwardCommitments"][0]["managerComment"] is None


def test_manager_save_writes_row_words_after_the_sheet_closes() -> None:
    row = submitted_row()
    client, repo = make_client(cycle=GOAL_PASSED_CYCLE, evaluation_row=row)

    response = client.patch(
        f"/api/manager/reportees/{EMPLOYEE.employee_id}/manager-comments",
        json={"commitmentComments": ["Reword to be sharper", ""]},
        headers=MANAGER_IDENTITY,
    )

    assert response.status_code == 200
    assert repo.row.manager_commitment_comments == ["Reword to be sharper", ""]
    assert response.json()["forwardCommitments"][0]["managerComment"] == "Reword to be sharper"


def test_manager_save_writes_words_before_the_goal_deadline() -> None:
    # Rule 1's new reading: once the employee submitted, the manager's words
    # ride along even while the goal deadline is still ahead — the sheet is
    # expected to move under them, that edit-back is the point. The cycle is
    # WINDOW_OPEN_GOAL_AHEAD_CYCLE because CYCLE's manager window has not
    # begun, and the window gate refuses the save before its day.
    row = submitted_row()
    client, repo = make_client(cycle=WINDOW_OPEN_GOAL_AHEAD_CYCLE, evaluation_row=row)

    response = client.patch(
        f"/api/manager/reportees/{EMPLOYEE.employee_id}/manager-comments",
        json={"commitmentComments": ["Reword to be sharper", ""]},
        headers=MANAGER_IDENTITY,
    )

    assert response.status_code == 200
    assert repo.row.manager_commitment_comments == ["Reword to be sharper", ""]


def test_manager_save_locked_once_the_review_is_done() -> None:
    row = submitted_row({"status": "MANAGER_EVALUATION_COMPLETED"})
    client, repo = make_client(cycle=PASSED_CYCLE, evaluation_row=row)

    response = client.patch(
        f"/api/manager/reportees/{EMPLOYEE.employee_id}/manager-comments",
        json={"commitmentComments": ["Reword to be sharper", ""]},
        headers=MANAGER_IDENTITY,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_done_locked"
    assert repo.row.manager_commitment_comments is None


def test_manager_save_reopens_a_done_review_while_the_window_is_open() -> None:
    row = submitted_row({"status": "MANAGER_EVALUATION_COMPLETED"})
    client, repo = make_client(cycle=GOAL_PASSED_CYCLE, evaluation_row=row)

    response = client.patch(
        f"/api/manager/reportees/{EMPLOYEE.employee_id}/manager-comments",
        json={"commitmentComments": ["Reword to be sharper", ""]},
        headers=MANAGER_IDENTITY,
    )

    assert response.status_code == 200
    assert repo.row.status == "MANAGER_EVALUATION_IN_PROGRESS"
    assert response.json()["status"] == "manager_evaluation_in_progress"


def test_employee_commitments_editable_until_the_review_is_done() -> None:
    row = submitted_row()
    client, repo = make_client(cycle=GOAL_PASSED_CYCLE, evaluation_row=row)

    response = client.patch(
        "/api/evaluations/me",
        json={
            "forwardCommitments": [
                {"commitment": "Own the intake rewrite", "support": "Lead mentoring"}
            ]
        },
        headers=IDENTITY,
    )

    assert response.status_code == 200
    assert repo.row.forward_commitments[0]["commitment"] == "Own the intake rewrite"


def test_employee_commitments_lock_once_the_review_is_done() -> None:
    row = submitted_row({"status": "MANAGER_EVALUATION_COMPLETED"})
    client, repo = make_client(cycle=GOAL_PASSED_CYCLE, evaluation_row=row)

    response = client.patch(
        "/api/evaluations/me",
        json={
            "forwardCommitments": [
                {"commitment": "Own the intake rewrite", "support": "Lead mentoring"}
            ]
        },
        headers=IDENTITY,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "commitments_locked"


def test_manager_save_must_cover_every_row() -> None:
    row = submitted_row()
    client, _ = make_client(cycle=GOAL_PASSED_CYCLE, evaluation_row=row)

    response = client.patch(
        f"/api/manager/reportees/{EMPLOYEE.employee_id}/manager-comments",
        json={"commitmentComments": ["Reword to be sharper"]},
        headers=MANAGER_IDENTITY,
    )

    assert response.status_code == 400
    assert response.json()["code"] == "commitment_comments_length"


def test_sheet_grows_to_ten_and_stops_at_eleven() -> None:
    row = submitted_row(
        {"status": "SELF_EVALUATION_IN_PROGRESS", "employee_signed_at": None}
    )
    client, repo = make_client(evaluation_row=row)
    sheet = [
        {"commitment": f"Goal {index}", "support": "N/A"} for index in range(1, 7)
    ]

    grown = client.patch(
        "/api/evaluations/me", json={"forwardCommitments": sheet}, headers=IDENTITY
    )
    assert grown.status_code == 200
    assert len(repo.row.forward_commitments) == 6

    over = client.patch(
        "/api/evaluations/me",
        json={"forwardCommitments": sheet + [{"commitment": f"Goal {i}", "support": ""} for i in range(7, 12)]},
        headers=IDENTITY,
    )
    assert over.status_code == 400
    assert over.json()["code"] == "commitment_cap_exceeded"


def test_covered_save_rides_the_same_rule_set() -> None:
    # The delegation suite's client and roster: the delegate must pass the
    # manager gate on the stub roster, so the full module roster rides in;
    # the words go through the covered route with the sheet closed.
    from tests.test_manager_delegations import (
        ASHA,
        DELEGATE_EMAIL,
        ROSTER,
        grant,
        make_client,
    )

    row = evaluation(
        "SELF_EVALUATION_COMPLETED",
        employee_id=ASHA.employee_id,
        employee_signed_at=datetime.datetime(2026, 11, 25, tzinfo=UTC),
        forward_commitments=[
            {"commitment": "Own the intake rewrite", "support": "Lead mentoring"},
            {"commitment": "Document the runbook", "support": "N/A"},
        ],
    )
    client, _ = make_client(
        ROSTER,
        rows={ASHA.employee_id: row},
        delegations=[grant()],  # Priya's whole team is covered to Devika
        cycle=GOAL_PASSED_CYCLE,
    )

    response = client.patch(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/manager-comments",
        json={"commitmentComments": ["Words via coverage", ""]},
        headers={"X-Stub-User": DELEGATE_EMAIL},
    )

    assert response.status_code == 200
    assert response.json()["forwardCommitments"][0]["managerComment"] == "Words via coverage"
