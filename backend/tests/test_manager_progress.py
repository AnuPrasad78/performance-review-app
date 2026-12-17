"""Manager Progress contracts: the manager-of-managers flag on /status,
the per-manager team counts the tab reads, the IC reports it keeps off the
wire, and the gates it inherits (manager role, window). Repositories are
stubbed, so no database is involved — the stub mirrors the real
repository's name-match chain (reportee matched by the manager's name,
member matched by the reportee's name, the reportee's own row excluded
from the inner match) the way test_manager_view.py mirrors its pair."""


import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.employee import Employee
from app.models.manager_delegation import ManagerDelegation
from app.repositories.employee_repository import get_employee_repository
from app.repositories.manager_delegation_repository import (
    get_manager_delegation_repository,
)
from app.repositories.review_cycle_repository import get_review_cycle_repository
from tests.evaluation_fixtures import (
    CYCLE,
    MANAGER_OPEN_CYCLE,
    evaluation,
    roster_employee,
)

#: The manager of managers: two of their direct reports manage teams of
#: their own, one is an IC report, and one manages a team with no
#: evaluations yet — the four shapes the tab must tell apart.
DELIVERY = roster_employee("EMP-D001", "Priya Raghavan")
DELIVERY.reporting_manager = "Devika Menon"
ASHA = roster_employee("EMP-D002", "Asha Menon")
ASHA.reporting_manager = "Priya Raghavan"
RAVI = roster_employee("EMP-D003", "Ravi Kumar")
RAVI.reporting_manager = "Priya Raghavan"
MEERA = roster_employee("EMP-D004", "Meera Pillai")  # an IC report
MEERA.reporting_manager = "Priya Raghavan"
DEEPA = roster_employee("EMP-D008", "Deepa Nair")
DEEPA.reporting_manager = "Priya Raghavan"

#: The second level — each names their own manager in reporting_manager.
OLEVIA = roster_employee("EMP-D005", "Olevia Fernandes")
OLEVIA.reporting_manager = "Asha Menon"
VIKRAM = roster_employee("EMP-D006", "Vikram Shetty")
VIKRAM.reporting_manager = "Asha Menon"
KAVYA = roster_employee("EMP-D007", "Kavya Rao")
KAVYA.reporting_manager = "Ravi Kumar"
MOHAN = roster_employee("EMP-D009", "Mohan Das")
MOHAN.reporting_manager = "Deepa Nair"

ROSTER = [DELIVERY, ASHA, RAVI, MEERA, DEEPA, OLEVIA, VIKRAM, KAVYA, MOHAN]

PRIYA_HEADERS = {"X-Stub-User": "priya_raghavan@emids.com"}
ASHA_HEADERS = {"X-Stub-User": "asha_menon@emids.com"}
MEERA_HEADERS = {"X-Stub-User": "meera_pillai@emids.com"}


class CycleRepository:
    def __init__(self, cycle: object = MANAGER_OPEN_CYCLE) -> None:
        self._cycle = cycle

    async def current(self) -> object:
        return self._cycle


def _name_key(value: str) -> str:
    return value.strip().lower()


class StubRosterRepository:
    """The Manager Progress read mirrored: the real repository's two-level
    name-match chain and whole-cell conditions, in Python. `rows` keys the
    evaluations the second level's counts read — the reportee's OWN
    evaluation deliberately does not enter their counts."""

    def __init__(self, employees: list[Employee], rows: dict[str, object]) -> None:
        self._employees = {one.employee_id: one for one in employees}
        self._rows = rows

    async def get(self, employee_id: str) -> Employee | None:
        return self._employees.get(employee_id)

    async def get_many(self, employee_ids: list[str]) -> dict[str, Employee]:
        return {
            one_id: self._employees[one_id]
            for one_id in employee_ids
            if one_id in self._employees
        }

    async def get_by_email(self, email: str) -> Employee | None:
        return next(
            (
                one
                for one in self._employees.values()
                if one.email == email.strip().lower()
            ),
            None,
        )

    def _direct_reportees(self, manager_name: str, exclude_employee_id: str):
        return [
            one
            for one in self._employees.values()
            if _name_key(one.reporting_manager or "") == _name_key(manager_name)
            and one.employee_id != exclude_employee_id
        ]

    async def has_direct_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        return bool(self._direct_reportees(manager_name, exclude_employee_id))

    async def direct_reportees(
        self, manager_name: str, exclude_employee_id: str, review_year: int
    ) -> list[tuple[Employee, object | None]]:
        pairs = [
            (one, self._rows.get(one.employee_id))
            for one in self._direct_reportees(manager_name, exclude_employee_id)
        ]
        return sorted(
            pairs, key=lambda pair: (pair[0].employee_name, pair[0].employee_id)
        )

    async def has_manager_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        for reportee in self._direct_reportees(manager_name, exclude_employee_id):
            if any(
                _name_key(one.reporting_manager or "")
                == _name_key(reportee.employee_name)
                and one.employee_id != reportee.employee_id
                for one in self._employees.values()
            ):
                return True
        return False

    async def manager_reportees(
        self, manager_name: str, exclude_employee_id: str, review_year: int
    ) -> list[tuple[Employee, dict[str, int]]]:
        # The lifecycle rank the real repository orders its count keys by.
        rank = {
            "not_started": 0,
            "self_evaluation_in_progress": 1,
            "self_evaluation_completed": 2,
            "in_manager_review": 3,
            "manager_evaluation_in_progress": 4,
            "manager_evaluation_completed": 5,
        }
        results = []
        for reportee in self._direct_reportees(manager_name, exclude_employee_id):
            members = [
                one
                for one in self._employees.values()
                if _name_key(one.reporting_manager or "")
                == _name_key(reportee.employee_name)
                and one.employee_id != reportee.employee_id
            ]
            if not members:
                continue  # the inner join: an IC report drops out
            counts: dict[str, int] = {}
            for member in members:
                row = self._rows.get(member.employee_id)
                word = (
                    row.status.lower()
                    if row is not None and row.review_year == review_year
                    else "not_started"
                )
                counts[word] = counts.get(word, 0) + 1
            ordered = dict(
                sorted(counts.items(), key=lambda item: rank.get(item[0], len(rank)))
            )
            results.append((reportee, ordered))
        results.sort(key=lambda pair: (pair[0].employee_name, pair[0].employee_id))
        return results


def make_progress_client(
    cycle: object = MANAGER_OPEN_CYCLE,
    rows: dict[str, object] | None = None,
    delegations: list[ManagerDelegation] | None = None,
) -> TestClient:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        mail_sender_address="",
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: StubRosterRepository(
        ROSTER, rows or {}
    )
    app.dependency_overrides[get_review_cycle_repository] = lambda: CycleRepository(cycle)
    app.dependency_overrides[get_manager_delegation_repository] = (
        lambda: StubDelegationRepository(delegations or [])
    )
    return TestClient(app)


class StubDelegationRepository:
    """The delegating side's read mirrored: ACTIVE grants of the asked
    managers, inside their window — the temporal rule the real repository
    applies, widened to the many-manager form the progress read calls."""

    def __init__(self, rows: list[ManagerDelegation]) -> None:
        self.rows = rows

    async def active_for_delegating_managers(
        self, manager_ids: list[str], today: datetime.date
    ) -> list[ManagerDelegation]:
        return [
            row
            for row in self.rows
            if row.delegating_manager_id in manager_ids
            and row.status == "ACTIVE"
            and (row.starts_on is None or row.starts_on <= today)
            and (row.ends_on is None or row.ends_on >= today)
        ]


def delegation(**overrides: object) -> ManagerDelegation:
    row = ManagerDelegation(
        delegation_id=1,
        delegating_manager_id=ASHA.employee_id,
        delegate_id=MEERA.employee_id,
        employee_ids=None,
        cycle_id=1,
        assigned_by="MANAGER",
        status="ACTIVE",
        starts_on=None,
        ends_on=None,
    )
    for key, value in overrides.items():
        setattr(row, key, value)
    return row


def test_progress_lists_manager_reportees_with_team_counts() -> None:
    rows = {
        # The teams' rows — the only evaluations the counts read.
        OLEVIA.employee_id: evaluation(
            "MANAGER_EVALUATION_COMPLETED", employee_id=OLEVIA.employee_id
        ),
        VIKRAM.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=VIKRAM.employee_id
        ),
        KAVYA.employee_id: evaluation(
            "IN_MANAGER_REVIEW", employee_id=KAVYA.employee_id
        ),
        # Asha's own row: a reportee's evaluation never enters her counts.
        ASHA.employee_id: evaluation(
            "MANAGER_EVALUATION_COMPLETED", employee_id=ASHA.employee_id
        ),
    }
    client = make_progress_client(rows=rows)

    response = client.get("/api/manager/manager-progress", headers=PRIYA_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    # Only the reporting managers appear — Meera, the IC report, stays off
    # the wire; Deepa stays on it even with an unsigned team. Name order.
    assert [one["employee"]["employeeId"] for one in payload["managers"]] == [
        ASHA.employee_id,
        DEEPA.employee_id,
        RAVI.employee_id,
    ]
    # The counts key by the board's wire words, in lifecycle order, and
    # Asha's own completed evaluation is not among her team's numbers.
    assert payload["managers"][0]["statusCounts"] == {
        "self_evaluation_completed": 1,
        "manager_evaluation_completed": 1,
    }
    assert payload["managers"][0]["teamSize"] == 2
    assert payload["managers"][1]["statusCounts"] == {"not_started": 1}
    assert payload["managers"][1]["teamSize"] == 1
    assert payload["managers"][2]["statusCounts"] == {"in_manager_review": 1}


def test_progress_carries_the_coverage_counts() -> None:
    # Asha's whole team covered by Meera; Ravi's named subset (Kavya only)
    # covered by Deepa; Deepa reviews her own team — zero coverage.
    rows = {
        OLEVIA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=OLEVIA.employee_id
        ),
        VIKRAM.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=VIKRAM.employee_id
        ),
        KAVYA.employee_id: evaluation(
            "IN_MANAGER_REVIEW", employee_id=KAVYA.employee_id
        ),
    }
    grants = [
        delegation(),  # Asha -> Meera, team-wide
        delegation(
            delegation_id=2,
            delegating_manager_id=RAVI.employee_id,
            delegate_id=DEEPA.employee_id,
            employee_ids=[KAVYA.employee_id],
        ),
    ]
    client = make_progress_client(rows=rows, delegations=grants)

    response = client.get("/api/manager/manager-progress", headers=PRIYA_HEADERS)

    assert response.status_code == 200
    by_id = {
        one["employee"]["employeeId"]: one for one in response.json()["managers"]
    }
    # The team-wide grant covers Asha's whole direct-report team.
    assert by_id[ASHA.employee_id]["delegatedCount"] == 2
    assert by_id[ASHA.employee_id]["delegates"] == ["Meera Pillai"]
    # The named grant covers exactly the listed employees.
    assert by_id[RAVI.employee_id]["delegatedCount"] == 1
    assert by_id[RAVI.employee_id]["delegates"] == ["Deepa Nair"]
    # An uncovered manager reads zero with no delegate names.
    assert by_id[DEEPA.employee_id]["delegatedCount"] == 0
    assert by_id[DEEPA.employee_id]["delegates"] == []


def test_progress_coverage_ignores_ended_and_future_grants() -> None:
    # An ENDED grant and one whose window has not begun cover nobody —
    # the same temporal rule the covered board resolves by.
    rows = {
        OLEVIA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=OLEVIA.employee_id
        ),
        VIKRAM.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED", employee_id=VIKRAM.employee_id
        ),
    }
    grants = [
        delegation(status="ENDED"),
        delegation(
            delegation_id=2,
            delegate_id=DEEPA.employee_id,
            starts_on=datetime.date(2027, 6, 1),
        ),
    ]
    client = make_progress_client(rows=rows, delegations=grants)

    response = client.get("/api/manager/manager-progress", headers=PRIYA_HEADERS)

    assert response.status_code == 200
    by_id = {
        one["employee"]["employeeId"]: one for one in response.json()["managers"]
    }
    assert by_id[ASHA.employee_id]["delegatedCount"] == 0
    assert by_id[ASHA.employee_id]["delegates"] == []


def test_status_carries_the_manages_managers_flag() -> None:
    client = make_progress_client()

    response = client.get("/api/manager/status", headers=PRIYA_HEADERS)

    assert response.status_code == 200
    assert response.json()["isManager"] is True
    assert response.json()["managesManagers"] is True


def test_status_flag_false_for_a_plain_manager() -> None:
    # Asha manages two ICs — a reporting manager, but not one of managers:
    # her shell keeps today's shape, the third tab stays hidden.
    client = make_progress_client()

    response = client.get("/api/manager/status", headers=ASHA_HEADERS)

    assert response.status_code == 200
    assert response.json()["isManager"] is True
    assert response.json()["managesManagers"] is False


def test_status_flags_false_for_an_ic_employee() -> None:
    # Meera is not a manager at all — nobody names her in reporting_manager.
    client = make_progress_client()

    response = client.get("/api/manager/status", headers=MEERA_HEADERS)

    assert response.status_code == 200
    assert response.json()["isManager"] is False
    assert response.json()["managesManagers"] is False


def test_progress_refuses_a_non_manager() -> None:
    client = make_progress_client()

    response = client.get("/api/manager/manager-progress", headers=MEERA_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "manager_required"


def test_progress_refuses_before_the_window() -> None:
    # CYCLE's manager window has not begun (its start is 2027-01-16) — the
    # same before-window cycle the reportees tests refuse with. PASSED_CYCLE
    # cannot serve: the window rule never re-closes, so its Feb 2026 window
    # is still open today.
    client = make_progress_client(cycle=CYCLE)

    response = client.get("/api/manager/manager-progress", headers=PRIYA_HEADERS)

    assert response.status_code == 403
    assert response.json()["code"] == "manager_review_not_open"
