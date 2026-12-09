"""Serves the admin Users table's reads: the list page and its CSV export.

The Users table shares the board's form-status filter (`status`: all | one
of the six stored lifecycle words), so both reads resolve query.status
through the same per-word map the board's service owns
(FILTER_STATUS_WORDS), against the current cycle. The export renders the
roster CSV contract verbatim — the same headers the import validates, in
the 2026 template's own column order — so a download round-trips through
the upload.
"""

import csv
import io
from collections.abc import Iterable, Sequence

from app.models.employee import Employee
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.table_query import TableQuery
from app.services.roster_mapping import to_row
from app.services.self_evaluation import FILTER_STATUS_WORDS, current_cycle

#: The UTF-8 byte-order mark one csv writer prepends. Built from its code
#: point rather than a typed character: an invisible literal in source is a
#: diff-and-review hazard this one line never needs.
_BOM = chr(0xFEFF)

#: The roster export column contract: (CSV header, RosterEmployeeOut field)
#: — the wire shape the import parses, so title changes never drift from the
#: parse contract. rosterCsv.ts (frontend) mirrors this order. The leader-role
#: email columns ride between their names and the next role, in the
#: template's order. The review status export appends its own two board
#: columns after these.
EXPORT_COLUMNS: tuple[tuple[str, str], ...] = (
    ("Employee ID", "employee_id"),
    ("Employee Name", "name"),
    ("Email", "email"),
    ("Designation", "designation"),
    # Rendered by csv.writer: None prints as the empty string (records written
    # before the template may lack a date), a date as its ISO form — the
    # upload contract round-trips both.
    ("Date of Joining", "joining_date"),
    ("Location", "location"),
    ("Org", "org"),
    ("Business Unit", "business_unit"),
    ("Current Account", "current_account"),
    ("Project", "project"),
    ("Reporting Manager", "reporting_manager"),
    ("Reporting Manager Email", "reporting_manager_email"),
    ("Delivery Manager", "delivery_manager"),
    ("Delivery Manager Email", "delivery_manager_email"),
    ("Delivery Head", "delivery_head"),
    ("Delivery Head Email", "delivery_head_email"),
    ("Business Partner", "business_partner"),
    ("Business Partner Email", "business_partner_email"),
    ("Status", "status"),
)


def roster_cells(employee: Employee) -> list[object]:
    """One employee's EXPORT_COLUMNS cells. The wire row is built once per
    employee, never once per column: exports render the whole roster, and a
    per-cell rebuild multiplied the CPU cost by the column count."""
    row = to_row(employee)
    return [getattr(row, field) for _header, field in EXPORT_COLUMNS]


def export_csv(headers: Sequence[str], rows: Iterable[Sequence[object]]) -> str:
    """RFC 4180 CSV text, Excel-friendly: CRLF rows, a UTF-8 BOM, and empty
    roster cells as empty strings (the parse round-trips them). Both admin
    CSV exports render through this one writer."""
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow(row)
    return _BOM + buffer.getvalue()


async def _status_terms(
    query: TableQuery, cycle_repository: ReviewCycleRepository
) -> tuple[frozenset[str] | None, int | None]:
    """query.status as the repository's narrowing terms: the wire words (None
    = any) and the cycle year they filter through, or (None, None) when no
    status word narrows the read. A status filter without a configured cycle
    is the board's cycle_missing envelope, not a silent all-roster read."""
    if query.status == "all":
        return None, None
    cycle = await current_cycle(cycle_repository)
    return FILTER_STATUS_WORDS[query.status], cycle.review_year


async def employees_page(
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    query: TableQuery,
    page: int,
    page_size: int,
) -> tuple[list[Employee], int]:
    """One Users-table page with the filtered total under the composed query."""
    statuses, review_year = await _status_terms(query, cycle_repository)
    return await employee_repository.paged(
        query,
        page,
        page_size,
        review_year=review_year,
        statuses=statuses,
    )


async def employees_to_export(
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    query: TableQuery,
) -> str:
    """CSV text of every roster row the composed query matches."""
    statuses, review_year = await _status_terms(query, cycle_repository)
    employees = await employee_repository.matching(
        query, review_year=review_year, statuses=statuses
    )
    return export_csv(
        [header for header, _field in EXPORT_COLUMNS],
        [roster_cells(employee) for employee in employees],
    )
