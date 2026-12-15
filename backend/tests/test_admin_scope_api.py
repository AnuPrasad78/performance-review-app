"""The admin business-unit scope (pr_0023): the session carries the word,
the master's management endpoints set and clear it, and the scope re-binds
at the admin's next request — the same contract pr_0022 pinned for the
access ladder, so a scope change never needs a re-sign-in.

The refusal/enforcement itself is Module E2's surface — these tests pin
the identity seam: who carries the scope, where the master sets it, and
what the ledger records.
"""

import datetime

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.admin_account import (
    STATUS_ACTIVE,
    AdminAccount,
)
from app.models.employee import Employee
from app.repositories.admin_account_repository import get_admin_account_repository
from app.repositories.admin_activity_repository import get_admin_activity_repository
from app.repositories.employee_repository import get_employee_repository
from app.schemas.employee import ROSTER_ATTRIBUTES

UTC = datetime.UTC

MASTER = "boss@emids.com"
ADMIN = "team.admin@emids.com"
ASHA = "asha.menon@emids.com"

MASTER_HEADERS = {"X-Stub-User": MASTER}
ADMIN_HEADERS = {"X-Stub-User": ADMIN}
EMPLOYEE_HEADERS = {"X-Stub-User": ASHA}


def account(
    admin_account_id: int,
    email: str,
    access_level: str = "full",
    business_unit: str | None = None,
    status: str = STATUS_ACTIVE,
    business_partner: str | None = None,
    delivery_head: str | None = None,
) -> AdminAccount:
    return AdminAccount(
        admin_account_id=admin_account_id,
        email=email,
        display_name=None,
        status=status,
        access_level=access_level,
        business_unit=business_unit,
        business_partner=business_partner,
        delivery_head=delivery_head,
        created_by_email=MASTER,
        created_at=datetime.datetime(2026, 12, 14, 9, 0, tzinfo=UTC),
    )


def roster_employee(employee_id: str, email: str, name: str) -> Employee:
    employee = Employee(employee_id=employee_id)
    for _schema_field, column in ROSTER_ATTRIBUTES:
        setattr(employee, column, "" if column != "email" else email)
    # joining_date is a Date-typed wire field — a blank string is not a date
    # the roster render (to_row) may hand to the response model.
    employee.joining_date = datetime.date(2020, 1, 1)
    employee.employee_name = name
    return employee


class _MutableAdminAccounts:
    def __init__(self, rows: list[AdminAccount]) -> None:
        self.rows = list(rows)

    async def is_active_admin(self, email: str) -> bool:
        row = next(
            (
                one
                for one in self.rows
                if one.email == email.strip().lower() and one.status == STATUS_ACTIVE
            ),
            None,
        )
        return row is not None

    async def get_by_email(self, email: str) -> AdminAccount | None:
        return next(
            (one for one in self.rows if one.email == email.strip().lower()), None
        )

    async def list_all(self) -> list[AdminAccount]:
        return sorted(self.rows, key=lambda one: one.email)

    async def get(self, admin_account_id: int) -> AdminAccount | None:
        return next(
            (one for one in self.rows if one.admin_account_id == admin_account_id),
            None,
        )

    async def add(self, row: AdminAccount) -> None:
        row.admin_account_id = len(self.rows) + 1
        self.rows.append(row)

    async def save(self, row: AdminAccount) -> None:
        return None


class _RosterRepository:
    """The roster by id and email, with the patch service's two writes."""

    def __init__(self, rows: list[Employee]) -> None:
        self._by_id = {one.employee_id: one for one in rows}
        self._by_email = {one.email.lower(): one for one in rows}

    async def get(self, employee_id: str) -> Employee | None:
        return self._by_id.get(employee_id)

    async def get_by_email(self, email: str) -> Employee | None:
        return self._by_email.get(email.strip().lower())

    async def update_employee(
        self,
        employee: Employee,
        values: dict,
        employee_id_to: str,
    ) -> None:
        employee.employee_id = employee_id_to
        for column, value in values.items():
            setattr(employee, column, value)


class _CapturingActivityRepository:
    def __init__(self) -> None:
        self.recorded: list[dict] = []

    async def record(
        self,
        actor_email: str,
        actor_role: str,
        action: str,
        detail: dict | None = None,
        csv_filename: str | None = None,
        csv_content: bytes | None = None,
    ) -> None:
        self.recorded.append({"actor_email": actor_email, "action": action, "detail": detail})


def make_client(
    accounts: list[AdminAccount] | None = None,
    roster: list[Employee] | None = None,
) -> tuple[TestClient, _MutableAdminAccounts, _CapturingActivityRepository]:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=[MASTER],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _RosterRepository(
        roster if roster is not None else [roster_employee("EMP-V001", ASHA, "Asha Menon")]
    )
    accounts_stub = _MutableAdminAccounts(accounts or [])
    app.dependency_overrides[get_admin_account_repository] = lambda: accounts_stub
    activity_stub = _CapturingActivityRepository()
    app.dependency_overrides[get_admin_activity_repository] = lambda: activity_stub
    return TestClient(app), accounts_stub, activity_stub


def sign_in(client: TestClient, email: str) -> dict:
    response = client.post("/api/auth/session", json={"email": email})
    assert response.status_code == 200
    return response.json()


# --- the session carries the scope ---------------------------------------------


def test_session_carries_the_business_unit_for_a_scoped_admin() -> None:
    client, _, _ = make_client(accounts=[account(1, ADMIN, "full", "Claims")])

    session = sign_in(client, ADMIN)

    assert session["businessUnit"] == "Claims"


def test_session_omits_the_key_for_an_unscoped_admin() -> None:
    # Absent on the wire means "All business units" — exclude_none keeps the
    # unscoped shape letter-identical to every pre-pr_0023 session.
    client, _, _ = make_client(accounts=[account(1, ADMIN, "full")])

    session = sign_in(client, ADMIN)

    assert "businessUnit" not in session


def test_session_says_nothing_about_an_employee_or_a_master() -> None:
    client, _, _ = make_client()

    employee = sign_in(client, ASHA)
    master = sign_in(client, MASTER)

    assert "businessUnit" not in employee
    assert "businessUnit" not in master


# --- creation carries the chosen scope -----------------------------------------


def test_create_carries_the_chosen_business_unit() -> None:
    client, accounts, activity = make_client()

    response = client.post(
        "/api/admin-users",
        json={"email": ADMIN, "accessLevel": "view_only", "businessUnit": "Claims"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 201
    assert response.json()["businessUnit"] == "Claims"
    assert accounts.rows[0].business_unit == "Claims"
    assert activity.recorded[0]["action"] == "admin_created"
    assert activity.recorded[0]["detail"]["businessUnit"] == "Claims"


def test_create_without_a_scope_defaults_to_all() -> None:
    # The bare create behaves exactly as before pr_0023: an unscoped admin.
    client, accounts, activity = make_client()

    response = client.post(
        "/api/admin-users",
        json={"email": ADMIN},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 201
    # AdminUserOut has no exclude_none — All is an explicit null on this
    # model; the session answer is where All reads as an absent key.
    assert response.json()["businessUnit"] is None
    assert accounts.rows[0].business_unit is None
    assert activity.recorded[0]["detail"]["businessUnit"] is None


def test_create_with_a_blank_scope_means_all() -> None:
    # A UI's empty field is the choice of unscoped, not a business unit
    # whose name is empty.
    client, accounts, _ = make_client()

    response = client.post(
        "/api/admin-users",
        json={"email": ADMIN, "businessUnit": "   "},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 201
    assert accounts.rows[0].business_unit is None


def test_create_refuses_an_over_long_scope() -> None:
    client, accounts, activity = make_client()

    response = client.post(
        "/api/admin-users",
        json={"email": ADMIN, "businessUnit": "x" * 151},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 400
    assert response.json()["code"] == "admin_scope_invalid"
    assert accounts.rows == []
    assert activity.recorded == []


# --- the master's scope management ------------------------------------------------


def test_scope_change_updates_the_row_and_records_the_ledger() -> None:
    client, accounts, activity = make_client(accounts=[account(1, ADMIN)])

    response = client.post(
        "/api/admin-users/1/scope",
        json={"businessUnit": "Healthcare"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["businessUnit"] == "Healthcare"
    assert accounts.rows[0].business_unit == "Healthcare"
    assert len(activity.recorded) == 1
    assert activity.recorded[0]["action"] == "admin_scope_updated"
    assert activity.recorded[0]["detail"] == {
        "email": ADMIN,
        "businessUnit": "Healthcare",
        "businessPartner": None,
        "deliveryHead": None,
    }


def test_scope_change_to_null_clears_the_scope() -> None:
    # The Change-BU dialog can clear a scope as well as set one; the ledger
    # records the master's decision either way.
    client, accounts, activity = make_client(
        accounts=[account(1, ADMIN, business_unit="Claims")]
    )

    response = client.post(
        "/api/admin-users/1/scope",
        json={"businessUnit": None},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 200
    assert accounts.rows[0].business_unit is None
    assert activity.recorded[0]["action"] == "admin_scope_updated"
    assert activity.recorded[0]["detail"]["businessUnit"] is None


def test_scope_change_of_an_unknown_id_is_a_missing_404() -> None:
    client, _, activity = make_client()

    response = client.post(
        "/api/admin-users/9/scope",
        json={"businessUnit": "Claims"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 404
    assert response.json()["code"] == "admin_missing"
    assert activity.recorded == []


def test_scope_change_refuses_an_over_long_word() -> None:
    client, accounts, _ = make_client(accounts=[account(1, ADMIN)])

    response = client.post(
        "/api/admin-users/1/scope",
        json={"businessUnit": "x" * 151},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 400
    assert response.json()["code"] == "admin_scope_invalid"
    assert accounts.rows[0].business_unit is None


# --- the scope re-binds at the next request ----------------------------------------


def test_scope_change_binds_at_the_next_request() -> None:
    # The end-to-end point, mirroring the access ladder's test: the master
    # scopes an admin mid-flight, and the admin's very next session read
    # carries the new scope — no re-sign-in needed.
    client, accounts, _ = make_client(accounts=[account(1, ADMIN, "full")])
    assert "businessUnit" not in sign_in(client, ADMIN)

    client.post(
        "/api/admin-users/1/scope",
        json={"businessUnit": "Claims"},
        headers=MASTER_HEADERS,
    )

    assert sign_in(client, ADMIN)["businessUnit"] == "Claims"


def test_a_master_is_never_scoped_even_by_a_hostile_row() -> None:
    client, _, _ = make_client(
        accounts=[account(1, MASTER, business_unit="Claims")]
    )

    session = sign_in(client, MASTER)

    # Configuration outranks the table: the env master list answers first,
    # the row is never consulted, and the master stays unscoped.
    assert "businessUnit" not in session


# --- three scope dimensions (pr_0024) ----------------------------------------------


def test_session_carries_all_three_scope_words() -> None:
    client, _, _ = make_client(
        accounts=[
            account(
                1,
                ADMIN,
                "full",
                "Claims",
                business_partner="Priya Nair",
                delivery_head="Ramesh Gupta",
            )
        ]
    )

    session = sign_in(client, ADMIN)

    assert session["businessUnit"] == "Claims"
    assert session["businessPartner"] == "Priya Nair"
    assert session["deliveryHead"] == "Ramesh Gupta"


def test_create_carries_all_three_words() -> None:
    client, accounts, activity = make_client()

    response = client.post(
        "/api/admin-users",
        json={
            "email": ADMIN,
            "businessUnit": "Claims",
            "businessPartner": "Priya Nair",
            "deliveryHead": "Ramesh Gupta",
        },
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 201
    assert response.json()["businessPartner"] == "Priya Nair"
    assert response.json()["deliveryHead"] == "Ramesh Gupta"
    assert accounts.rows[0].business_partner == "Priya Nair"
    assert accounts.rows[0].delivery_head == "Ramesh Gupta"
    assert activity.recorded[0]["detail"]["businessPartner"] == "Priya Nair"
    assert activity.recorded[0]["detail"]["deliveryHead"] == "Ramesh Gupta"


def test_scope_change_replaces_the_whole_scope() -> None:
    # The Change-scope dialog submits the admin's whole scope, full-replace
    # like the access ladder: an omitted dimension is a CLEARED one, not an
    # untouched one — the payload IS the scope, so the ledger always records
    # the complete set the master chose.
    client, accounts, activity = make_client(
        accounts=[
            account(1, ADMIN, business_unit="Claims", business_partner="Priya Nair")
        ]
    )

    response = client.post(
        "/api/admin-users/1/scope",
        json={"businessUnit": None, "deliveryHead": "Ramesh Gupta"},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 200
    assert accounts.rows[0].business_unit is None
    assert accounts.rows[0].business_partner is None
    assert accounts.rows[0].delivery_head == "Ramesh Gupta"
    assert activity.recorded[0]["detail"] == {
        "email": ADMIN,
        "businessUnit": None,
        "businessPartner": None,
        "deliveryHead": "Ramesh Gupta",
    }


def test_scope_change_refuses_an_over_long_business_partner() -> None:
    # The BP/DH columns are String(500) — the refusal moves to 501.
    client, accounts, _ = make_client(accounts=[account(1, ADMIN)])

    response = client.post(
        "/api/admin-users/1/scope",
        json={"businessPartner": "x" * 501},
        headers=MASTER_HEADERS,
    )

    assert response.status_code == 400
    assert response.json()["code"] == "admin_scope_invalid"
    assert accounts.rows[0].business_partner is None


def test_a_master_is_unscoped_on_every_dimension() -> None:
    client, _, _ = make_client(
        accounts=[
            account(
                1,
                MASTER,
                business_unit="Claims",
                business_partner="Priya Nair",
                delivery_head="Ramesh Gupta",
            )
        ]
    )

    session = sign_in(client, MASTER)

    assert "businessUnit" not in session
    assert "businessPartner" not in session
    assert "deliveryHead" not in session
