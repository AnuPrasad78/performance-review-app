"""Roster import contracts.

Field names mirror the roster CSV header, so a report row can be matched
against the source file without a translation table. Over the wire the keys
are camelCase to match the TypeScript client; internal code uses snake_case.

The import is diff-then-decide: /import reports which uploads are new and
which collide with stored employees, and /import/apply writes only after the
admin confirms (new rows as inserts, collided rows where the admin chose
Update).

Multi-value cells: the leader-role fields and current_account / project
reflect the 2026 template's comma-separated lists — the importer normalizes
them to ", "-joined values, and each leader role keeps a `_email` partner
that pairs positionally with the names (pr_0017).
"""

import datetime
from typing import Literal

from app.schemas.base import ApiModel


class RosterEmployeeOut(ApiModel):
    employee_id: str
    name: str
    email: str
    designation: str
    joining_date: datetime.date | None
    location: str
    org: str
    business_unit: str
    current_account: str
    project: str
    reporting_manager: str
    reporting_manager_email: str
    delivery_manager: str
    delivery_manager_email: str
    delivery_head: str
    delivery_head_email: str
    business_partner: str
    business_partner_email: str
    status: str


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
    #: Non-blocking pairing notes (pr_ interaction: leader email counts that
    #: differ from their names) — the client reads them as advice, never as
    #: a rejection; the rows stored exactly as the file sent them.
    pairing_notes: list[RosterRowError]
    #: Every validated row of the file. The client echoes the new ones back in
    #: RosterApplyPayload (those it decided to keep are left out) — the apply
    #: step writes only what this report produced, verbatim.
    employees: list[RosterEmployeeOut]
    #: pr_0023/pr_0024 — rows the file carried whose cells answer no token
    #: of the acting admin's scope (any of the three dimensions): parsed,
    #: then set aside unapplied. 0 for an unscoped admin, since nothing is
    #: ever set aside.
    out_of_scope_count: int = 0
    #: The fence-post lock — update rows that would move a dimension the
    #: acting admin's scope pins: refused, never applied, and counted here
    #: so the preview names them beside the set-aside.
    boundary_changed_count: int = 0


class RosterApplyPayload(ApiModel):
    inserts: list[RosterEmployeeOut]
    updates: list[RosterEmployeeOut]


class RosterApplyReport(ApiModel):
    imported_count: int
    updated_count: int
    #: pr_0023/pr_0024 — payload rows set aside unapplied because their
    #: cells answer no token of the acting admin's scope. The preview's
    #: filter makes this 0 in the honest flow; the count is the defense-
    #: in-depth evidence when it is not.
    out_of_scope_count: int = 0
    #: The fence-post lock's apply-side count: payload rows set aside
    #: because they would move a pinned dimension. 0 in the honest flow.
    boundary_changed_count: int = 0


class RosterConflictEmails(ApiModel):
    emails: list[str]


class EmployeeList(ApiModel):
    employees: list[RosterEmployeeOut]
    total: int
    page: int
    page_size: int


class RosterFacets(ApiModel):
    """Distinct whole-roster dropdown values per filterable roster column —
    the admin tables' filter option lists, independent of any current filter.
    Multi-value columns contribute per-token values (the repository splits
    the ", "-joined cells), so no dropdown option is ever an "A, B" blob."""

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
    the stored column alone; the multi-value fields arrive pre-comma-joined
    by the client, the identities and the employment word carry the same
    vocabularies the roster CSV stores."""

    employee_id: str | None = None
    name: str | None = None
    email: str | None = None
    designation: str | None = None
    joining_date: datetime.date | None = None
    location: str | None = None
    org: str | None = None
    business_unit: str | None = None
    current_account: str | None = None
    project: str | None = None
    reporting_manager: str | None = None
    reporting_manager_email: str | None = None
    delivery_manager: str | None = None
    delivery_manager_email: str | None = None
    delivery_head: str | None = None
    delivery_head_email: str | None = None
    business_partner: str | None = None
    business_partner_email: str | None = None
    status: EmployeeEmploymentStatus | None = None


#: (RosterEmployeeOut field, employees column) pairs, including the identities.
#: employee_id — the primary key — is deliberately excluded from the copy-over
#: loop: it identifies a row, never a copied value. roster_mapping diffs it
#: separately (changed_wire_fields) so an ID move still previews as a change;
#: roster_apply carries it as the updated row's (possibly new) PK. Plain
#: strings; the one date (joining_date) stays nullable in the wire row so a
#: record written before pr_0016's template (no DOJ) round-trips.
ROSTER_ATTRIBUTES: tuple[tuple[str, str], ...] = (
    ("name", "employee_name"),
    ("email", "email"),
    ("designation", "designation"),
    ("joining_date", "joining_date"),
    ("location", "location"),
    ("org", "org"),
    ("business_unit", "business_unit"),
    ("current_account", "current_account"),
    ("project", "project"),
    ("reporting_manager", "reporting_manager"),
    ("reporting_manager_email", "reporting_manager_email"),
    ("delivery_manager", "delivery_manager"),
    ("delivery_manager_email", "delivery_manager_email"),
    ("delivery_head", "delivery_head"),
    ("delivery_head_email", "delivery_head_email"),
    ("business_partner", "business_partner"),
    ("business_partner_email", "business_partner_email"),
    ("status", "employment_status"),
)
