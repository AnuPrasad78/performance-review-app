"""Roster import contracts.

Field names mirror the roster CSV header, so a report row can be matched
against the source file without a translation table. Over the wire the keys
are camelCase to match the TypeScript client; internal code uses snake_case.

The import is diff-then-decide: /import reports which uploads are new and
which collide with stored employees, and /import/apply writes only after the
admin confirms (new rows as inserts, collided rows where the admin chose
Update).
"""

import datetime
from typing import Literal

from app.schemas.base import ApiModel


class RosterEmployeeOut(ApiModel):
    employee_id: str
    name: str
    email: str
    designation: str
    location: str
    org: str
    business_unit: str
    current_account: str
    project: str
    delivery_head: str
    delivery_manager: str
    business_partner: str
    reporting_manager: str
    status: str
    #: The roster's Date of Joining — parsed to a date at import (="YYYY-MM-DD"
    #: cell), not a plain string like the names above it, because the review
    #: form's eligibility gate compares it as a date. A blank cell is None.
    joining_date: datetime.date | None


class RosterRowError(ApiModel):
    line: int
    message: str


class RosterRowErrors(ApiModel):
    errors: list[RosterRowError]


class RosterConflict(ApiModel):
    """One upload row whose email identity is already stored (case-insensitive
    match) — the admin must decide per row whether the stored employee is
    overwritten or kept."""

    email: str
    existing: RosterEmployeeOut
    incoming: RosterEmployeeOut
    changed_fields: list[str]


class RosterImportReport(ApiModel):
    imported_count: int
    duplicates_skipped: int
    conflicts: list[RosterConflict]
    #: Every validated row of the file. The client echoes the new ones back in
    #: RosterApplyPayload (those it decided to keep are left out) — the apply
    #: step writes only what this report produced, verbatim.
    employees: list[RosterEmployeeOut]


class RosterApplyPayload(ApiModel):
    inserts: list[RosterEmployeeOut]
    updates: list[RosterEmployeeOut]


class RosterApplyReport(ApiModel):
    imported_count: int
    updated_count: int


class RosterConflictEmails(ApiModel):
    emails: list[str]


class EmployeeList(ApiModel):
    employees: list[RosterEmployeeOut]
    total: int
    page: int
    page_size: int


class RosterFacets(ApiModel):
    """Distinct whole-roster dropdown values per filterable roster column —
    the admin tables' filter option lists, independent of any current filter."""

    designations: list[str]
    locations: list[str]
    orgs: list[str]
    business_units: list[str]
    business_partners: list[str]
    reporting_managers: list[str]
    employment_statuses: list[str]
    current_accounts: list[str]
    projects: list[str]
    delivery_heads: list[str]
    delivery_managers: list[str]


#: The employment words the roster CSV's Status column stores — the profile
#: card's toggle flips among these two only.
EmployeeEmploymentStatus = Literal["Active", "Inactive"]


class EmployeePatch(ApiModel):
    """One employee's roster write over PATCH /api/employees/{id}: any subset
    of the roster record, so the card's Active/Inactive flip and the edit
    form's field save share one wire shape. A None (or omitted) field leaves
    the stored column alone; identities and the employment word carry the
    same vocabularies the roster CSV stores."""

    employee_id: str | None = None
    name: str | None = None
    email: str | None = None
    designation: str | None = None
    location: str | None = None
    org: str | None = None
    business_unit: str | None = None
    current_account: str | None = None
    project: str | None = None
    delivery_head: str | None = None
    delivery_manager: str | None = None
    business_partner: str | None = None
    reporting_manager: str | None = None
    status: EmployeeEmploymentStatus | None = None
    joining_date: datetime.date | None = None


#: (RosterEmployeeOut field, employees column) pairs, including the identities.
#: employee_id — the primary key — is deliberately excluded from the copy-over
#: loop: it identifies a row, never a copied value. roster_mapping diffs it
#: separately (changed_wire_fields) so an ID move still previews as a change;
#: roster_apply carries it as the updated row's (possibly new) PK. Plain
#: strings except the one date (joining_date — see RosterEmployeeOut), so this
#: contract table stays importable from every layer without reaching into
#: models.
ROSTER_ATTRIBUTES: tuple[tuple[str, str], ...] = (
    ("name", "employee_name"),
    ("email", "email"),
    ("designation", "designation"),
    ("location", "location"),
    ("org", "org"),
    ("business_unit", "business_unit"),
    ("current_account", "current_account"),
    ("project", "project"),
    ("delivery_head", "delivery_head"),
    ("delivery_manager", "delivery_manager"),
    ("business_partner", "business_partner"),
    ("reporting_manager", "reporting_manager"),
    ("status", "employment_status"),
    ("joining_date", "joining_date"),
)
