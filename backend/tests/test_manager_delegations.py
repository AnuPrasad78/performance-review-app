"""Delegation contracts: the supersede assign rule, scope validation, the
owner-only end, the delegate's email notice, and the covered side —
reviews list, submitted-only reads and covered-column saves ride the same
rule set the own-team paths run. Repositories are stubbed; no database is
involved."""

import datetime
import urllib.parse

from fastapi.testclient import TestClient

import app.services.mail as mail
from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.employee import Employee
from app.models.manager_delegation import (
    DELEGATION_ACTIVE,
    DELEGATION_ENDED,
    ManagerDelegation,
)
from app.repositories.employee_repository import get_employee_repository
from app.repositories.manager_delegation_repository import (
    get_manager_delegation_repository,
)
from app.repositories.review_cycle_repository import get_review_cycle_repository
from tests.evaluation_fixtures import (
    MANAGER_OPEN_CYCLE,
    PASSED_CYCLE,
    evaluation,
    roster_employee,
)

MANAGER = roster_employee("EMP-M001", "Priya Raghavan")
MANAGER_EMAIL = "priya_raghavan@emids.com"
# The fixture names Priya Raghavan as the default reporting manager, so
# ASHA and OLEVIA are her direct reports.
ASHA = roster_employee("EMP-M002", "Asha Menon")
OLEVIA = roster_employee("EMP-M003", "Olevia Fernandes")
# The delegate: a reporting manager in her own right (the route gate still
# requires the roster's manager verdict in this pass), not one of Priya's.
DELEGATE = roster_employee("EMP-M004", "Devika Menon")
DELEGATE.reporting_manager = "Someone Else"
DELEGATE_EMAIL = "devika_menon@emids.com"
DEEPA = roster_employee("EMP-M005", "Deepa Nair")
DEEPA.reporting_manager = "Devika Menon"
# On the roster but neither a manager nor Priya's report.
VIKRAM = roster_employee("EMP-M006", "Vikram Shetty")
VIKRAM.reporting_manager = "Someone Else"

UTC = datetime.UTC


class CycleRepository:
    def __init__(self, cycle: object = MANAGER_OPEN_CYCLE) -> None:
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

    async def distinct_covering_managers(self) -> list[tuple[Employee, list[str]]]:
        named = {
            one.reporting_manager.strip().lower()
            for one in self._employees.values()
            if one.reporting_manager
        }
        return [
            (one, ["Reporting Manager"])
            for one in sorted(
                (
                    one
                    for one in self._employees.values()
                    if one.employee_name.strip().lower() in named
                ),
                key=lambda one: (one.employee_name, one.employee_id),
            )
        ]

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


class StubDelegationRepository:
    def __init__(self, rows: list[ManagerDelegation] | None = None) -> None:
        self.rows = list(rows or [])

    async def active_by_manager(self, manager_id: str) -> list[ManagerDelegation]:
        return [row for row in self.rows if row.delegating_manager_id == manager_id and row.status == DELEGATION_ACTIVE]

    async def active_for_delegate(
        self, delegate_id: str, today: datetime.date
    ) -> list[ManagerDelegation]:
        return [
            row
            for row in self.rows
            if row.delegate_id == delegate_id
            and row.status == DELEGATION_ACTIVE
            and (row.starts_on is None or row.starts_on <= today)
            and (row.ends_on is None or row.ends_on >= today)
        ]

    async def get(self, delegation_id: int) -> ManagerDelegation | None:
        return next(
            (row for row in self.rows if row.delegation_id == delegation_id), None
        )

    async def add(self, delegation: ManagerDelegation) -> None:
        delegation.delegation_id = len(self.rows) + 1
        self.rows.append(delegation)

    async def end_active_for_manager(self, manager_id: str) -> None:
        for row in self.rows:
            if row.delegating_manager_id == manager_id and row.status == DELEGATION_ACTIVE:
                row.status = DELEGATION_ENDED

    async def end(self, delegation: ManagerDelegation) -> None:
        delegation.status = DELEGATION_ENDED

    async def save(self, delegation: ManagerDelegation) -> None:
        pass


def make_client(
    employees: list[Employee],
    rows: dict[str, object] | None = None,
    delegations: list[ManagerDelegation] | None = None,
    cycle: object = MANAGER_OPEN_CYCLE,
    mail_sender_address: str = "",
) -> tuple[TestClient, StubDelegationRepository]:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        mail_sender_address=mail_sender_address,
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: StubRosterRepository(
        employees, rows or {}
    )
    app.dependency_overrides[get_review_cycle_repository] = lambda: CycleRepository(cycle)
    delegation_repo = StubDelegationRepository(delegations)
    app.dependency_overrides[get_manager_delegation_repository] = lambda: delegation_repo
    return TestClient(app), delegation_repo


def headers(email: str) -> dict[str, str]:
    return {"X-Stub-User": email}


ROSTER = [MANAGER, ASHA, OLEVIA, DELEGATE, DEEPA, VIKRAM]
MANAGER_HEADERS = headers(MANAGER_EMAIL)
DELEGATE_HEADERS = headers(DELEGATE_EMAIL)


def grant(
    delegate_id: str = DELEGATE.employee_id,
    employee_ids: list[str] | None = None,
    **overrides: object,
) -> ManagerDelegation:
    row = ManagerDelegation(
        delegating_manager_id=MANAGER.employee_id,
        delegate_id=delegate_id,
        employee_ids=employee_ids,
        cycle_id=1,
        starts_on=None,
        ends_on=None,
        assigned_by="MANAGER",
        status=DELEGATION_ACTIVE,
    )
    for key, value in overrides.items():
        setattr(row, key, value)
    if row.delegation_id is None:
        row.delegation_id = 9
    return row


def submitted_asha() -> dict[str, object]:
    return {
        ASHA.employee_id: evaluation(
            "SELF_EVALUATION_COMPLETED",
            employee_id=ASHA.employee_id,
            employee_signed_at=datetime.datetime(2026, 11, 25, tzinfo=UTC),
        )
    }


def submit_ready_asha(status: str = "SELF_EVALUATION_COMPLETED") -> dict[str, object]:
    """Asha's row with every submit-required slot filled — the same bar the
    owner's submit tests meet (the four question comments, the rating, the
    overall words, the promotion verdict)."""
    return {
        ASHA.employee_id: evaluation(
            status,
            employee_id=ASHA.employee_id,
            employee_signed_at=datetime.datetime(2026, 11, 25, tzinfo=UTC),
            manager_rating=4,
            manager_overall_comments="A strong year.",
            promotion_recommendation="NO",
            promotion_justification="",
            q1_manager_comments="Drove the intake rewrite.",
            q2_manager_comments="Dependable on the core paths.",
            q3_manager_comments="Grows into design reviews.",
            q4_manager_comments="Mentors the juniors well.",
        )
    }


def test_team_wide_assignment_and_the_supersede_rule() -> None:
    client, repo = make_client(ROSTER)

    first = client.post(
        "/api/manager/delegations",
        json={"delegateId": DELEGATE.employee_id},
        headers=MANAGER_HEADERS,
    )
    assert first.status_code == 201
    assert first.json()["teamWide"] is True
    assert first.json()["status"] == "ACTIVE"

    second = client.post(
        "/api/manager/delegations",
        json={"delegateId": VIKRAM.employee_id},
        headers=MANAGER_HEADERS,
    )
    assert second.status_code == 201

    # The new grant supersedes: the older one is ENDED in the same move.
    assert [row.status for row in repo.rows] == [DELEGATION_ENDED, DELEGATION_ACTIVE]


def test_subset_transfer_trims_the_old_grant_not_wholesale() -> None:
    """Transferring one record of a two-record grant keeps the other
    record with the original delegate — the old grant is trimmed, not
    ended, and both grants stay ACTIVE."""
    client, repo = make_client(ROSTER)

    first = client.post(
        "/api/manager/delegations",
        json={
            "delegateId": DELEGATE.employee_id,
            "employeeIds": [ASHA.employee_id, OLEVIA.employee_id],
        },
        headers=MANAGER_HEADERS,
    )
    assert first.status_code == 201

    second = client.post(
        "/api/manager/delegations",
        json={
            "delegateId": VIKRAM.employee_id,
            "employeeIds": [ASHA.employee_id],
        },
        headers=MANAGER_HEADERS,
    )
    assert second.status_code == 201

    statuses = {(row.delegate_id, row.status): row.employee_ids for row in repo.rows}
    assert statuses[(VIKRAM.employee_id, DELEGATION_ACTIVE)] == [ASHA.employee_id]
    assert statuses[(DELEGATE.employee_id, DELEGATION_ACTIVE)] == [OLEVIA.employee_id]


def test_assignment_records_the_scope_list() -> None:
    client, repo = make_client(ROSTER)

    response = client.post(
        "/api/manager/delegations",
        json={
            "delegateId": DELEGATE.employee_id,
            "employeeIds": [ASHA.employee_id, OLEVIA.employee_id],
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201
    assert response.json()["teamWide"] is False
    assert [one["employeeId"] for one in response.json()["coveringEmployees"]] == [
        ASHA.employee_id,
        OLEVIA.employee_id,
    ]


def test_assignment_rejects_a_delegate_not_on_the_roster() -> None:
    client, _ = make_client(ROSTER)

    response = client.post(
        "/api/manager/delegations",
        json={"delegateId": "EMP-NOPE"},
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 404
    assert response.json()["code"] == "delegate_missing"


def test_assignment_rejects_delegating_to_yourself() -> None:
    client, _ = make_client(ROSTER)

    response = client.post(
        "/api/manager/delegations",
        json={"delegateId": MANAGER.employee_id},
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 400
    assert response.json()["code"] == "delegation_self"


def test_assignment_rejects_a_scope_outside_the_team() -> None:
    client, _ = make_client(ROSTER)

    response = client.post(
        "/api/manager/delegations",
        json={
            "delegateId": DELEGATE.employee_id,
            "employeeIds": [VIKRAM.employee_id],
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "delegation_scope_invalid"


def test_assignment_refuses_an_empty_scope() -> None:
    client, _ = make_client(ROSTER)

    response = client.post(
        "/api/manager/delegations",
        json={"delegateId": DELEGATE.employee_id, "employeeIds": []},
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 400
    assert response.json()["code"] == "delegation_scope_empty"


def test_assignment_rejects_a_reversed_window() -> None:
    client, _ = make_client(ROSTER)

    response = client.post(
        "/api/manager/delegations",
        json={
            "delegateId": DELEGATE.employee_id,
            "startsOn": "2027-03-01",
            "endsOn": "2027-02-01",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 422
    assert response.json()["code"] == "delegation_window_invalid"


def test_end_is_owner_only_and_idempotent() -> None:
    client, repo = make_client(ROSTER, delegations=[grant()])
    delegation_id = repo.rows[0].delegation_id

    other = client.post(
        f"/api/manager/delegations/{delegation_id}/end", headers=DELEGATE_HEADERS
    )
    assert other.status_code == 403
    assert other.json()["code"] == "not_delegation_owner"

    ended = client.post(
        f"/api/manager/delegations/{delegation_id}/end", headers=MANAGER_HEADERS
    )
    assert ended.status_code == 200
    assert ended.json()["status"] == "ENDED"

    again = client.post(
        f"/api/manager/delegations/{delegation_id}/end", headers=MANAGER_HEADERS
    )
    assert again.status_code == 200
    assert again.json()["status"] == "ENDED"


def test_coverage_view_lists_active_grants_only() -> None:
    past = grant()
    past.status = DELEGATION_ENDED
    client, _ = make_client(ROSTER, delegations=[past, grant()])

    response = client.get("/api/manager/delegations", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    assert len(response.json()["delegations"]) == 1
    assert response.json()["delegations"][0]["delegate"]["employeeId"] == DELEGATE.employee_id


def test_delegated_reviews_list_the_covered_team() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
    }
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.get("/api/manager/delegated-reviews", headers=DELEGATE_HEADERS)

    assert response.status_code == 200
    payload = response.json()
    assert [one["employee"]["employeeId"] for one in payload["reviews"]] == [
        ASHA.employee_id,
        OLEVIA.employee_id,
    ]
    assert payload["reviews"][0]["delegatedBy"] == MANAGER.employee_name
    assert payload["reviews"][0]["status"] == "self_evaluation_completed"
    assert payload["total"] == 2


def test_delegated_reviews_page_server_side() -> None:
    third = roster_employee("EMP-M007", "Ravi Kumar")
    third.reporting_manager = "Priya Raghavan"
    paged_roster = [MANAGER, ASHA, OLEVIA, third, DELEGATE, DEEPA, VIKRAM]
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("NOT_STARTED", employee_id=OLEVIA.employee_id),
        third.employee_id: evaluation("NOT_STARTED", employee_id=third.employee_id),
    }
    client, _ = make_client(paged_roster, rows=rows, delegations=[grant()])

    first = client.get(
        "/api/manager/delegated-reviews",
        params={"page": 1, "pageSize": 2},
        headers=DELEGATE_HEADERS,
    )
    assert first.status_code == 200
    payload = first.json()
    assert [one["employee"]["employeeId"] for one in payload["reviews"]] == [
        ASHA.employee_id,
        OLEVIA.employee_id,
    ]
    assert payload["total"] == 3

    second = client.get(
        "/api/manager/delegated-reviews",
        params={"page": 2, "pageSize": 2},
        headers=DELEGATE_HEADERS,
    )
    assert second.status_code == 200
    second_payload = second.json()
    assert [one["employee"]["employeeId"] for one in second_payload["reviews"]] == [
        third.employee_id
    ]
    assert second_payload["total"] == 3


def test_expired_grants_do_not_cover() -> None:
    rows = {ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id)}
    expired = grant(starts_on=datetime.date(2026, 1, 1), ends_on=datetime.date(2026, 1, 31))
    client, _ = make_client(ROSTER, rows=rows, delegations=[expired])

    response = client.get("/api/manager/delegated-reviews", headers=DELEGATE_HEADERS)

    assert response.status_code == 200
    assert response.json()["reviews"] == []


def test_an_out_of_scope_member_is_not_listed() -> None:
    rows = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=ASHA.employee_id),
        OLEVIA.employee_id: evaluation("SELF_EVALUATION_COMPLETED", employee_id=OLEVIA.employee_id),
    }
    client, _ = make_client(
        ROSTER, rows=rows, delegations=[grant(employee_ids=[ASHA.employee_id])]
    )

    response = client.get("/api/manager/delegated-reviews", headers=DELEGATE_HEADERS)

    assert response.status_code == 200
    assert [one["employee"]["employeeId"] for one in response.json()["reviews"]] == [
        ASHA.employee_id
    ]


def test_covered_evaluation_read_serves_submitted_only() -> None:
    unsubmitted_asha: dict[str, object] = {
        ASHA.employee_id: evaluation("SELF_EVALUATION_IN_PROGRESS", employee_id=ASHA.employee_id)
    }
    client, _ = make_client(
        ROSTER, rows=unsubmitted_asha, delegations=[grant(employee_ids=[ASHA.employee_id])]
    )

    response = client.get(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/evaluation",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_covered_evaluation_read_serves_the_document() -> None:
    client, _ = make_client(ROSTER, rows=submitted_asha(), delegations=[grant()])

    response = client.get(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/evaluation",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["employee"]["employeeId"] == ASHA.employee_id
    assert payload["forwardCommitments"] == [
        {
            "commitment": "Own the intake rewrite",
            "support": "Lead mentoring",
            "managerComment": None,
        }
    ]


def test_covered_open_flips_the_lifecycle_word_for_the_delegate() -> None:
    rows = submitted_asha()
    row = rows[ASHA.employee_id]
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.get(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/evaluation",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["status"] == "manager_evaluation_in_progress"
    assert row.status == "MANAGER_EVALUATION_IN_PROGRESS"
    assert row.manager_started_at is not None


def test_an_uncovered_manager_cannot_open_a_delegated_review() -> None:
    # Asha is the manager's OWN reportee — the delegated route still
    # refuses, object-level: this surface is coverage, not a synonym.
    client, _ = make_client(ROSTER, rows=submitted_asha(), delegations=[grant()])

    response = client.get(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/evaluation",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "not_a_covered_review"


def test_covered_save_writes_the_same_columns_the_owner_saves() -> None:
    rows = submitted_asha()
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.patch(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/manager-comments",
        json={
            "managerComments": {
                "contribution": "Solid cycle.",
                "strengths": "",
                "development": "",
                "support": "",
            },
            "managerRating": 4,
        },
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 200
    row = rows[ASHA.employee_id]
    assert row.q1_manager_comments == "Solid cycle."
    assert row.manager_rating == 4
    assert row.manager_started_at is not None
    # The covered save is the delegate's touch — the stamp says so.
    assert row.manager_reviewed_by == DELEGATE.employee_id


def test_covered_save_records_the_delegate_in_the_edit_history() -> None:
    rows = submitted_asha()
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.patch(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/manager-comments",
        json={
            "managerComments": {
                "contribution": "Solid cycle.",
                "strengths": "",
                "development": "",
                "support": "",
            },
            "managerRating": 4,
        },
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 200
    row = rows[ASHA.employee_id]
    history = row.edit_history
    assert history is not None and len(history) == 1
    # The trail names the delegate and marks the touch as delegated.
    assert history[0]["by"] == DELEGATE.employee_id
    assert history[0]["name"] == DELEGATE.employee_name
    assert history[0]["viaDelegation"] is True
    assert row.manager_edited_at is not None
    # The wire carries the trail too.
    payload = response.json()
    assert payload["editHistory"][0]["name"] == DELEGATE.employee_name
    assert payload["editHistory"][0]["viaDelegation"] is True


def test_edit_history_keeps_both_the_owner_and_the_delegate_touches() -> None:
    rows = submitted_asha()
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])
    patch = {
        "managerComments": {
            "contribution": "x",
            "strengths": "",
            "development": "",
            "support": "",
        }
    }

    owner = client.patch(
        f"/api/manager/reportees/{ASHA.employee_id}/manager-comments",
        json=patch,
        headers=MANAGER_HEADERS,
    )
    delegate = client.patch(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/manager-comments",
        json=patch,
        headers=DELEGATE_HEADERS,
    )

    assert owner.status_code == 200 and delegate.status_code == 200
    history = rows[ASHA.employee_id].edit_history
    assert history is not None and len(history) == 2
    # Newest first: the delegate's save leads, the owner's follows — one
    # entry per editor, distinct people so both stay.
    assert history[0]["by"] == DELEGATE.employee_id
    assert history[0]["viaDelegation"] is True
    assert history[1]["by"] == MANAGER.employee_id
    assert history[1]["viaDelegation"] is False


def test_edit_history_updates_the_delegate_entry_in_place_on_repeat_saves() -> None:
    rows = submitted_asha()
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])
    patch = {
        "managerComments": {
            "contribution": "x",
            "strengths": "",
            "development": "",
            "support": "",
        }
    }

    first = client.patch(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/manager-comments",
        json=patch,
        headers=DELEGATE_HEADERS,
    )
    second = client.patch(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/manager-comments",
        json=patch,
        headers=DELEGATE_HEADERS,
    )

    assert first.status_code == 200 and second.status_code == 200
    history = rows[ASHA.employee_id].edit_history
    # The delegate's second save refreshes their single entry rather than
    # appending a duplicate.
    assert history is not None and len(history) == 1
    assert history[0]["by"] == DELEGATE.employee_id
    assert history[0]["viaDelegation"] is True


def test_coverage_read_lists_peer_managers_for_the_assign_modal() -> None:
    client, _ = make_client(ROSTER)

    response = client.get("/api/manager/delegations", headers=MANAGER_HEADERS)

    assert response.status_code == 200
    peers = response.json()["peers"]
    # Priya is herself a reporting manager — excluded as the caller; Devika
    # (Deepa's manager) is the peer the assign modal offers.
    assert [one["employee"]["employeeId"] for one in peers] == [DELEGATE.employee_id]
    assert [one["roles"] for one in peers] == [["Reporting Manager"]]


def test_assignment_notifies_the_delegate_from_the_manager_s_mailbox(monkeypatch) -> None:
    """The delegate hears the assignment from the assigner: one mail, the
    manager's own sendMail endpoint, the delegate as the only recipient."""
    urls: list[str] = []
    recipients: list[str] = []

    async def fake_token(settings: object) -> str:
        return "test-token"

    def fake_send(url: str, headers: dict, payload: dict) -> None:
        urls.append(url)
        recipients.append(
            payload["message"]["toRecipients"][0]["emailAddress"]["address"]
        )

    monkeypatch.setattr(mail, "_acquire_token", fake_token)
    monkeypatch.setattr(mail, "_send_sync", fake_send)

    client, _ = make_client(ROSTER, mail_sender_address="noreply@emids.com")
    response = client.post(
        "/api/manager/delegations",
        json={"delegateId": DELEGATE.employee_id},
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201
    assert len(urls) == 1
    assert urllib.parse.unquote(urls[0]).endswith(f"/users/{MANAGER_EMAIL}/sendMail")
    assert recipients == [DELEGATE_EMAIL]


def test_assignment_notice_names_the_scope_and_the_window(monkeypatch) -> None:
    payloads: list[dict] = []

    async def fake_token(settings: object) -> str:
        return "test-token"

    def fake_send(url: str, headers: dict, payload: dict) -> None:
        payloads.append(payload)

    monkeypatch.setattr(mail, "_acquire_token", fake_token)
    monkeypatch.setattr(mail, "_send_sync", fake_send)

    client, _ = make_client(
        ROSTER,
        mail_sender_address="noreply@emids.com",
    )
    response = client.post(
        "/api/manager/delegations",
        json={
            "delegateId": DELEGATE.employee_id,
            "employeeIds": [ASHA.employee_id],
            "startsOn": "2026-12-15",
            "endsOn": "2027-01-05",
        },
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 201
    content = payloads[0]["message"]["body"]["content"]
    assert "Asha Menon" in content  # the scope names the covered report
    # the window wording left the mail: no Coverage window section, no dates
    assert "Coverage window" not in content
    assert "Dec. 15, 2026" not in content
    assert "Warm regards,<br>Priya Raghavan" in content


def test_assignment_notice_reaches_the_manager_s_business_partner(monkeypatch) -> None:
    """The delegating manager's TnC BP/BP is informed of the hand-over — the
    same mail path, from the manager's own mailbox, when the roster carries
    a business-partner e-mail for them."""
    urls: list[str] = []
    recipients: list[str] = []

    async def fake_token(settings: object) -> str:
        return "test-token"

    def fake_send(url: str, headers: dict, payload: dict) -> None:
        urls.append(url)
        recipients.append(
            payload["message"]["toRecipients"][0]["emailAddress"]["address"]
        )

    monkeypatch.setattr(mail, "_acquire_token", fake_token)
    monkeypatch.setattr(mail, "_send_sync", fake_send)

    manager_with_bp = roster_employee("EMP-M009", "BP-Reporting Manager")
    manager_with_bp.business_partner_email = "bp@emids.com"
    reportee_of_bp_mgr = roster_employee("EMP-M010", "Kiran Varghese")
    reportee_of_bp_mgr.reporting_manager = "BP-Reporting Manager"
    roster = [manager_with_bp, ASHA, OLEVIA, DELEGATE, DEEPA, VIKRAM, reportee_of_bp_mgr]
    client, _ = make_client(roster, mail_sender_address="noreply@emids.com")
    response = client.post(
        "/api/manager/delegations",
        json={"delegateId": DELEGATE.employee_id},
        headers=headers(manager_with_bp.email),
    )

    assert response.status_code == 201
    # two mails leave the manager's mailbox: the delegate's notice and the
    # business partner's
    assert len(urls) == 2
    for url in urls:
        assert urllib.parse.unquote(url).endswith(
            f"/users/{manager_with_bp.email}/sendMail"
        )
    assert sorted(recipients) == sorted(
        [DELEGATE.employee_id and "bp@emids.com", DELEGATE.email]
    )


def test_bp_notice_skipped_when_the_roster_carries_no_bp_e_mail(monkeypatch) -> None:
    urls: list[str] = []
    recipients: list[str] = []

    async def fake_token(settings: object) -> str:
        return "test-token"

    def fake_send(url: str, headers: dict, payload: dict) -> None:
        urls.append(url)
        recipients.append(
            payload["message"]["toRecipients"][0]["emailAddress"]["address"]
        )

    monkeypatch.setattr(mail, "_acquire_token", fake_token)
    monkeypatch.setattr(mail, "_send_sync", fake_send)

    client, _ = make_client(ROSTER, mail_sender_address="noreply@emids.com")
    response = client.post(
        "/api/manager/delegations",
        json={"delegateId": DELEGATE.employee_id},
        headers=MANAGER_HEADERS,
    )

    # the standard fixture's manager carries no BP e-mail — only the
    # delegate's notice leaves, and it still addresses the delegate
    assert response.status_code == 201
    assert len(urls) == 1
    assert recipients == [DELEGATE_EMAIL]


def test_covered_submit_closes_the_review_as_the_delegate() -> None:
    rows = submit_ready_asha()
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.post(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/submit-review",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "manager_evaluation_completed"
    row = rows[ASHA.employee_id]
    assert row.status == "MANAGER_EVALUATION_COMPLETED"
    # The covered submit is the delegate's last word — the stamp says so.
    assert row.manager_reviewed_by == DELEGATE.employee_id
    history = row.edit_history
    assert history is not None and len(history) == 1
    assert history[0]["by"] == DELEGATE.employee_id
    assert history[0]["viaDelegation"] is True


def test_covered_submit_runs_the_owner_rule_set() -> None:
    # No rating filled: the same refusal the owner's submit answers.
    rows = submit_ready_asha()
    rows[ASHA.employee_id].manager_rating = None
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.post(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/submit-review",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_incomplete"
    assert rows[ASHA.employee_id].status == "SELF_EVALUATION_COMPLETED"


def test_covered_submit_refused_before_the_employee_submits() -> None:
    rows = submit_ready_asha(status="SELF_EVALUATION_IN_PROGRESS")
    rows[ASHA.employee_id].employee_signed_at = None
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.post(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/submit-review",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_an_uncovered_manager_cannot_submit_a_delegated_review() -> None:
    client, _ = make_client(ROSTER, rows=submit_ready_asha(), delegations=[grant()])

    response = client.post(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/submit-review",
        headers=MANAGER_HEADERS,
    )

    assert response.status_code == 403
    assert response.json()["code"] == "not_a_covered_review"


def test_covered_resubmit_works_while_the_window_is_open() -> None:
    rows = submit_ready_asha(status="MANAGER_EVALUATION_COMPLETED")
    client, _ = make_client(ROSTER, rows=rows, delegations=[grant()])

    response = client.post(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/submit-review",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 200
    assert rows[ASHA.employee_id].status == "MANAGER_EVALUATION_COMPLETED"


def test_covered_resubmit_refused_once_the_window_closes() -> None:
    rows = submit_ready_asha(status="MANAGER_EVALUATION_COMPLETED")
    client, _ = make_client(
        ROSTER, rows=rows, delegations=[grant()], cycle=PASSED_CYCLE
    )

    response = client.post(
        f"/api/manager/delegated-reviews/{ASHA.employee_id}/submit-review",
        headers=DELEGATE_HEADERS,
    )

    assert response.status_code == 409
    assert response.json()["code"] == "review_done_locked"
    assert rows[ASHA.employee_id].status == "MANAGER_EVALUATION_COMPLETED"
