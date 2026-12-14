"""Documentation of what one roster upload would change — before writing it.

Given a parsed CSV and the stored employees table, the diff splits the upload
into brand-new rows and conflicts (an email identity that exists already,
matched case-insensitively). The report is returned to the caller without
writing anything: the admin decides per conflict, and only /import/apply
commits anything to the database.

A scoped admin's analyze is already the scoped truth: rows whose roster
cells lie outside the acting admin's scope are set aside BEFORE the diff —
the preview never names a row the apply would not write, and the report's
out_of_scope_count says how many were (pr_0023). The apply service applies
the same filter to the confirm payload — defense in depth, so a hand-built
payload cannot reach past the preview's word.
"""

from app.core.auth import EmployeeScope, changes_scoped_dimensions, employee_in_scope
from app.models.employee import Employee
from app.repositories.employee_repository import EmployeeRepository
from app.schemas.employee import RosterConflict, RosterEmployeeOut, RosterImportReport
from app.services.roster_import import ParsedRoster
from app.services.roster_mapping import changed_wire_fields, to_row


async def diff_roster(
    parsed: ParsedRoster,
    repository: EmployeeRepository,
    scope: EmployeeScope | None = None,
) -> RosterImportReport:
    rows = parsed.rows
    out_of_scope = 0
    if scope is not None and not scope.is_unscoped:
        # Token semantics, the same rule the scoped reads apply: a row
        # answers when every dimension the scope sets matches its cell.
        in_scope = [row for row in rows if employee_in_scope(row, scope)]
        out_of_scope = len(rows) - len(in_scope)
        rows = in_scope
    existing = await repository.get_many_by_email(
        [row.email for row in rows if row.email]
    )
    # The fence-post lock: an update row that would move any dimension the
    # scope pins is set aside here — the preview never names a row the
    # apply would refuse, and the count rides the report beside the
    # set-aside. This closes the pull-in hole too: a stored row outside
    # the boundary whose uploaded cell was re-written to match the scope
    # is exactly a pinned dimension changing.
    boundary_changed = 0
    if scope is not None and not scope.is_unscoped:
        keep = []
        for row in rows:
            stored = existing.get(row.email.lower())
            if stored is not None and changes_scoped_dimensions(row, stored, scope):
                boundary_changed += 1
                continue
            keep.append(row)
        rows = keep
    conflicts = [
        _conflict(row, existing[row.email.lower()])
        for row in rows
        if row.email.lower() in existing
    ]
    return RosterImportReport(
        imported_count=len(rows) - len(conflicts),
        duplicates_skipped=parsed.duplicates_skipped,
        conflicts=conflicts,
        employees=rows,
        pairing_notes=parsed.pairing_notes,
        out_of_scope_count=out_of_scope,
        boundary_changed_count=boundary_changed,
    )


def _conflict(incoming: RosterEmployeeOut, stored: Employee) -> RosterConflict:
    return RosterConflict(
        email=incoming.email,
        existing=to_row(stored),
        incoming=incoming,
        changed_fields=changed_wire_fields(stored, incoming),
    )
