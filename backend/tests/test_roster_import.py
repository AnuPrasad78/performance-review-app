"""Roster import API contract: one validated file in, one structured report out.

The repository is stubbed here: this file pins the wire contract (envelopes,
codes, camelCase payloads) without a database. Persistence against the real
tables is covered by test_roster_persistence.py; parsing rules by their own
unit tests below.
"""

import csv
import io
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.models.employee import Employee
from app.repositories.admin_activity_repository import (
    get_admin_activity_repository,
)
from app.repositories.employee_repository import get_employee_repository
from app.services.roster_import import RosterRowsInvalid, parse_roster_csv
from app.services.roster_mapping import to_employee
from tests.evaluation_fixtures import NO_ACTIVITY_LEDGER

FIXTURES = Path(__file__).parent / "fixtures"
ADMIN = "hr.admin@emids.com"


def make_client(stored: list[Employee] | None = None) -> TestClient:
    settings = Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        stub_admin_emails=[ADMIN],
    )
    app = create_app(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_employee_repository] = lambda: _StubEmployeeRepository(stored or [])
    app.dependency_overrides[get_admin_activity_repository] = lambda: NO_ACTIVITY_LEDGER
    return TestClient(app, headers={"X-Stub-User": ADMIN})


class _StubEmployeeRepository:
    def __init__(self, stored: list[Employee]) -> None:
        self._stored = {one.employee_id: one for one in stored}

    async def get_by_email(self, email: str) -> Employee | None:
        # The admin is off-roster: identity resolves from the allow-list.
        return None

    async def get_many_by_email(self, emails: list[str]) -> dict[str, Employee]:
        lowered = {email.lower() for email in emails}
        return {
            email: one
            for one in self._stored.values()
            if one.email.lower() in lowered
            for email in (one.email.lower(),)
        }

    async def insert_many(self, employees: list[Employee]) -> None:
        self._stored |= {one.employee_id: one for one in employees}

    async def update_many(self, updates: list[tuple[str, Employee]]) -> set[str]:
        return {employee.employee_id for _stored_pk, employee in updates}


def upload(client: TestClient, text: str) -> Any:
    return client.post(
        "/api/employees/import",
        files={"file": ("roster.csv", text.encode("utf-8"), "text/csv")},
    )


def valid_roster_text() -> str:
    return (FIXTURES / "roster_valid.csv").read_text(encoding="utf-8")


def parsed_valid_rows() -> list[Any]:
    return parse_roster_csv(valid_roster_text().encode("utf-8-sig")).rows


# --- report shape against a stubbed table -----------------------------------


@pytest.mark.parametrize("path", ["/api/employees/import", "/api/employees/import/apply"])
def test_roster_writes_are_admin_only(path: str) -> None:
    # An anonymous caller must be refused before any body is read: these
    # routes rewrite the whole roster.
    response = make_client().post(path, headers={"X-Stub-User": ""})
    assert response.status_code == 401
    assert response.json()["code"] == "auth_required"


def test_valid_roster_reports_new_rows_no_conflicts() -> None:
    response = upload(make_client(), valid_roster_text())
    assert response.status_code == 200
    report = response.json()
    assert report["importedCount"] == 8
    assert report["duplicatesSkipped"] == 0
    assert report["conflicts"] == []


def test_existing_emails_are_reported_as_conflicts() -> None:
    stored = to_employee(parsed_valid_rows()[0])
    stored.location = "Bengaluru"  # type: ignore[assignment]
    response = upload(make_client([stored]), valid_roster_text())
    assert response.status_code == 200
    report = response.json()
    assert report["importedCount"] == 7
    conflict = report["conflicts"][0]
    assert conflict["email"] == stored.email
    assert conflict["changedFields"] == ["location"]
    assert conflict["existing"]["location"] == "Bengaluru"
    assert conflict["incoming"]["location"] == "India"


def test_employee_id_change_is_reported_as_a_changed_field() -> None:
    stored = to_employee(parsed_valid_rows()[0])
    text = valid_roster_text().replace("EMP-V001", "EMP-V200", 1)
    response = upload(make_client([stored]), text)
    assert response.status_code == 200
    (conflict,) = response.json()["conflicts"]
    assert conflict["changedFields"] == ["employeeId"]
    assert conflict["existing"]["employeeId"] == "EMP-V001"
    assert conflict["incoming"]["employeeId"] == "EMP-V200"


def test_email_match_is_case_insensitive() -> None:
    stored = to_employee(parsed_valid_rows()[0])
    stored.email = stored.email.upper()
    response = upload(make_client([stored]), valid_roster_text())
    report = response.json()
    assert report["importedCount"] == 7
    assert report["conflicts"][0]["email"] == stored.email.lower()


def test_header_rejection_keeps_envelope_and_code() -> None:
    text = valid_roster_text().replace("Employee ID", "EmployeeID", 1)
    response = upload(make_client(), text)
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "roster_header_invalid"


def test_legacy_merged_account_project_header_is_rejected() -> None:
    # The split (migration A8) retired the merged "Current Account / Project"
    # column: a CSV still carrying it fails the header contract (the header
    # set no longer contains it), so a stale export re-uploads with a clear
    # message instead of silently mapping the merged value somewhere.
    text = valid_roster_text().replace(
        "Current Account,Project", "Current Account / Project", 1
    )
    response = upload(make_client(), text)
    assert response.status_code == 400
    assert response.json()["code"] == "roster_header_invalid"


def test_row_rejection_payload_lists_every_bad_line() -> None:
    text = valid_roster_text()
    lines = text.splitlines()
    lines[4] = lines[4].replace("devika.nair@emids.com", "")
    broken = "\n".join(lines) + "\n"
    response = upload(make_client(), broken)
    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "roster_rows_invalid"
    errors = body["errors"]
    assert len(errors) == 1
    assert errors[0]["line"] == 5
    assert "email" in errors[0]["message"]


def test_non_utf8_upload_uses_unreadable_code() -> None:
    response = make_client().post(
        "/api/employees/import",
        files={"file": ("roster.csv", "Asha Menon,\xff\xfe".encode("latin-1"), "text/csv")},
    )
    body = json.loads(response.content)
    assert response.status_code == 400
    assert body["code"] == "roster_file_unreadable"


# --- parsing rules (unit level: fields, duplicates, status) -------------------


def test_parsed_rows_mirror_csv_fields() -> None:
    rows = parsed_valid_rows()
    first = rows[0]
    assert first.employee_id == "EMP-V001"
    assert first.name == "Asha Menon"
    assert first.email == "asha.menon@emids.com"
    assert first.designation == "Software Engineer"
    assert first.joining_date is not None
    assert first.joining_date.isoformat() == "2025-02-10"
    assert first.location == "India"
    assert first.current_account == "Cigna One"
    assert first.project == "Patient Portal"
    assert first.reporting_manager == "Priya Raghavan"
    assert first.reporting_manager_email == "priya.raghavan@emids.com"
    assert first.delivery_manager == "Priya Raghavan"
    assert first.delivery_manager_email == "priya.raghavan@emids.com"
    assert first.delivery_head == "Arumugam Thiraviam"
    assert first.delivery_head_email == "arumugam.thiraviam@emids.com"
    assert first.business_partner == "John D"
    assert first.business_partner_email == "john.d@emids.com"
    assert first.org == "Delivery"
    assert first.business_unit == "Payer Digital"
    assert first.status == "Active"


def test_multi_value_cell_parses_and_normalizes_its_list() -> None:
    # Bilal reports to two delivery managers; the paired email column holds
    # the two addresses in the same order. The stored form is the ", "-joined
    # list regardless of the file's comma spacing.
    bilal = next(row for row in parsed_valid_rows() if row.employee_id == "EMP-V002")
    assert bilal.delivery_manager == "Suresh Iyer, Anil Menon"
    assert bilal.delivery_manager_email == "suresh.iyer@emids.com, anil.menon@emids.com"


def test_inactive_status_survives_as_inactive() -> None:
    gaurav = next(row for row in parsed_valid_rows() if row.employee_id == "EMP-V007")
    assert gaurav.status == "Inactive"


def test_duplicate_email_inside_file_is_skipped_and_counted() -> None:
    text = valid_roster_text()
    lines = text.splitlines()
    duplicate = lines[1].replace("EMP-V001", "EMP-V099")
    duplicated = "\n".join([*lines, duplicate]) + "\n"
    parsed = parse_roster_csv(duplicated.encode("utf-8-sig"))
    assert len(parsed.rows) == 8
    assert parsed.duplicates_skipped == 1


def test_duplicate_employee_id_inside_file_is_a_row_error() -> None:
    text = valid_roster_text()
    lines = text.splitlines()
    duplicate = lines[1].replace("asha.menon@emids.com", "new_person@emids.com")
    duplicated = "\n".join([*lines, duplicate]) + "\n"
    with pytest.raises(RosterRowsInvalid) as excinfo:
        parse_roster_csv(duplicated.encode("utf-8-sig"))
    assert "EMP-V001" in excinfo.value.payload.errors[0].message  # type: ignore[union-attr]


def test_quoted_field_with_embedded_comma_parses() -> None:
    text = valid_roster_text()
    lines = text.splitlines()
    lines[1] = lines[1].replace("Cigna One", '"Cigna, Account One"')
    quoted = "\n".join(lines) + "\n"
    rows = parse_roster_csv(quoted.encode("utf-8-sig")).rows
    assert rows[0].current_account == "Cigna, Account One"


def test_bad_status_is_rejected() -> None:
    text = valid_roster_text().replace(",Inactive", ",Contract", 1)
    with pytest.raises(RosterRowsInvalid) as excinfo:
        parse_roster_csv(text.encode("utf-8-sig"))
    assert "status" in excinfo.value.payload.errors[0].message  # type: ignore[union-attr]


def _row_with_status(status: str) -> str:
    """One upload where the first data row carries this Status cell."""
    table = list(csv.reader(io.StringIO(valid_roster_text())))
    table[1][18] = status
    buffer = io.StringIO(newline="")
    csv.writer(buffer, lineterminator="\n").writerows(table)
    return buffer.getvalue()


def test_blank_status_imports_as_active() -> None:
    # The master-data export leaves Status empty for active staff; the
    # upload fills the blank with Active rather than rejecting the row.
    rows = parse_roster_csv(_row_with_status("").encode("utf-8-sig")).rows
    assert rows[0].status == "Active"


def test_header_order_is_free() -> None:
    # The contract maps header names to cells, never positions: the same
    # rows in any column order parse identically. Rotating one column over
    # keeps the other eighteen names and cells in lockstep.
    table = list(csv.reader(io.StringIO(valid_roster_text())))
    header, rows = table[0], table[1:]
    rotated = [header[-1], *header[:-1]]
    rotated_rows = [[row[-1], *row[:-1]] for row in rows]
    # Rows serialize through the csv writer, never a bare comma join: the
    # multi-value cells are quoted in the file and the writer requotes them.
    buffer = io.StringIO(newline="")
    csv.writer(buffer, lineterminator="\n").writerows([rotated, *rotated_rows])
    parsed = parse_roster_csv(buffer.getvalue().encode("utf-8-sig"))
    assert len(parsed.rows) == len(rows)
    assert parsed.rows[0].employee_id == "EMP-V001"
    assert parsed.rows[0].name == "Asha Menon"
    assert parsed.rows[1].delivery_manager == "Suresh Iyer, Anil Menon"


# --- completeness: the employee columns are required, the leader columns
# --- are optional (the 2026-12 rule change) ----------------------------------


def _row_without_leaders() -> str:
    """The first fixture row with all eight leader cells blank."""
    table = list(csv.reader(io.StringIO(valid_roster_text())))
    for position in range(10, 18):
        table[1][position] = ""
    buffer = io.StringIO(newline="")
    csv.writer(buffer, lineterminator="\n").writerows(table)
    return buffer.getvalue()


def test_leader_columns_may_be_blank() -> None:
    # The team's master data carries no leader assignments yet; the eight
    # leader cells upload blank, the employee fields stand alone.
    rows = parse_roster_csv(_row_without_leaders().encode("utf-8-sig")).rows
    first = rows[0]
    assert first.employee_id == "EMP-V001"
    assert first.reporting_manager == ""
    assert first.reporting_manager_email == ""
    assert first.delivery_manager == ""
    assert first.delivery_manager_email == ""
    assert first.delivery_head == ""
    assert first.delivery_head_email == ""
    assert first.business_partner == ""
    assert first.business_partner_email == ""
    # The employee's own fields arrive intact.
    assert first.current_account == "Cigna One"
    assert first.project == "Patient Portal"
    assert first.status == "Active"


def test_a_row_missing_employee_fields_names_each_of_them() -> None:
    # The identity's email is the one cell the row carries; the rest blank.
    text = valid_roster_text()
    lines = text.splitlines()
    lines[1] = ",".join(["", "", "asha.menon@emids.com", *[""] * 16])
    broken = "\n".join(lines) + "\n"
    with pytest.raises(RosterRowsInvalid) as excinfo:
        parse_roster_csv(broken.encode("utf-8-sig"))
    message = excinfo.value.payload.errors[0].message  # type: ignore[union-attr]
    expected = (
        "missing required value(s): employee id, employee name, designation, "
        "date of joining, location, current account, project."
    )
    assert message == expected


def test_names_upload_without_their_emails() -> None:
    # 2026-12-10: a blank email cell uploads whatever names the role
    # carries — no email validation runs when the cell is empty.
    table = list(csv.reader(io.StringIO(valid_roster_text())))
    table[2][13] = ""  # Bilal's DM email cell, beside his two DM names
    buffer = io.StringIO(newline="")
    csv.writer(buffer, lineterminator="\n").writerows(table)
    rows = parse_roster_csv(buffer.getvalue().encode("utf-8-sig")).rows
    bilal = rows[1]
    assert bilal.delivery_manager == "Suresh Iyer, Anil Menon"
    assert bilal.delivery_manager_email == ""


def test_paired_email_count_mismatch_notes_and_stores() -> None:
    # 2026-12-10: a count mismatch stops blocking the row — both cells
    # store exactly as sent, and a note rides the parsed roster asking for
    # the missing addresses in a later upload.
    text = valid_roster_text().replace(
        '"suresh.iyer@emids.com, anil.menon@emids.com"', "suresh.iyer@emids.com", 1
    )
    parsed = parse_roster_csv(text.encode("utf-8-sig"))
    bilal = parsed.rows[1]
    assert bilal.delivery_manager == "Suresh Iyer, Anil Menon"
    assert bilal.delivery_manager_email == "suresh.iyer@emids.com"
    (note,) = parsed.pairing_notes
    assert note.message.startswith("delivery manager has")
    assert "2 name(s)" in note.message and "carries 1" in note.message


def test_emails_without_their_name_note_and_store() -> None:
    # The reverse leg takes the same leniency: an email cell that carries
    # addresses with no names stores what it was sent and the note explains
    # the pairing, instead of blocking the row.
    text = valid_roster_text().replace(
        "Priya Raghavan,priya.raghavan@emids.com,", ",priya.raghavan@emids.com,", 1
    )
    parsed = parse_roster_csv(text.encode("utf-8-sig"))
    asha = parsed.rows[0]
    assert asha.reporting_manager == ""
    assert asha.reporting_manager_email == "priya.raghavan@emids.com"
    (note,) = parsed.pairing_notes
    assert "reporting manager has 0 name(s)" in note.message


def test_a_blank_item_inside_a_list_is_rejected() -> None:
    text = valid_roster_text().replace(
        '"Suresh Iyer, Anil Menon"', '"Suresh Iyer,, Anil Menon"', 1
    )
    with pytest.raises(RosterRowsInvalid) as excinfo:
        parse_roster_csv(text.encode("utf-8-sig"))
    message = excinfo.value.payload.errors[0].message  # type: ignore[union-attr]
    assert "delivery manager" in message and "blank" in message


def test_a_malformed_address_in_a_paired_list_is_rejected() -> None:
    text = valid_roster_text().replace(
        "arumugam.thiraviam@emids.com", "arumugam.thiraviam-at-emids.com", 1
    )
    with pytest.raises(RosterRowsInvalid) as excinfo:
        parse_roster_csv(text.encode("utf-8-sig"))
    message = excinfo.value.payload.errors[0].message  # type: ignore[union-attr]
    assert "delivery head email" in message
    assert "not a valid email" in message


# --- date of joining: day-first multi-format ----------------------------------
# The contract the parser implements (accepts; storage stays ISO). DOJ is
# required now, so _row_with_joining("") lands in the missing-fields error.

def _row_with_joining(joining: str) -> str:
    """One upload where the first data row carries this DOJ cell."""
    table = list(csv.reader(io.StringIO(valid_roster_text())))
    table[1][4] = joining
    buffer = io.StringIO(newline="")
    csv.writer(buffer, lineterminator="\n").writerows(table)
    return buffer.getvalue()


def test_joining_dates_accept_every_documented_spelling() -> None:
    for cell, expected in [
        ("2025-02-01", "2025-02-01"),
        ("01/02/2025", "2025-02-01"),
        ("1-2-2025", "2025-02-01"),
        ("01.02.2025", "2025-02-01"),
        ("1 Feb 2025", "2025-02-01"),
        ("01 February 2025", "2025-02-01"),
    ]:
        parsed = parse_roster_csv(_row_with_joining(cell).encode("utf-8-sig"))
        joining = parsed.rows[0].joining_date
        assert joining is not None and joining.isoformat() == expected, cell


def test_joining_ambiguity_resolves_day_first() -> None:
    # 01/02 is the FIRST of February, whatever a US tool would say; an
    # unambiguous day like 13 needs no convention and parses either way.
    for cell, expected in [("01/02/2025", "2025-02-01"), ("13/02/2025", "2025-02-13")]:
        parsed = parse_roster_csv(_row_with_joining(cell).encode("utf-8-sig"))
        joining = parsed.rows[0].joining_date
        assert joining is not None and joining.isoformat() == expected, cell


def test_joining_date_rejects_non_dates_as_row_errors() -> None:
    # Year-first-slash, 2-digit years, impossible calendar dates, prose —
    # each a row error that names the cell's content, like every other rule.
    for cell in ("2025/02/01", "01/02/25", "1 Feb 25", "31/02/2025", "soon"):
        with pytest.raises(RosterRowsInvalid) as excinfo:
            parse_roster_csv(_row_with_joining(cell).encode("utf-8-sig"))
        message = excinfo.value.payload.errors[0].message  # type: ignore[union-attr]
        assert "date of joining" in message and cell in message, cell


def test_blank_date_of_joining_is_a_missing_required_value() -> None:
    # DOJ is required: the eligibility gate reads the date, and a blank
    # cell no longer passes as "no restriction".
    with pytest.raises(RosterRowsInvalid):
        parse_roster_csv(_row_with_joining("").encode("utf-8-sig"))