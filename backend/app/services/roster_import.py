"""Roster CSV parsing and validation.

The single source of truth for what the app accepts as a roster upload —
per CLAUDE.md the backend rule is authoritative, the frontend only renders.

Accepted shape — the 2026 master-data template, in its own column order:

    Employee ID, Employee Name, Email, Designation, Date of Joining,
    Location, Org, Business Unit, Current Account, Project,
    Reporting Manager, Reporting Manager Email, Delivery Manager,
    Delivery Manager Email, Delivery Head, Delivery Head Email,
    Business Partner, Business Partner Email, Status

Row rules: the EMPLOYEE-evaluation columns are required — Employee ID,
Name, Email, Designation, Date of Joining, Location, Org, Business Unit,
Current Account, Project. A row missing any of those is rejected
with a message naming every missing column at once. The LEADER-role
columns (reporting/delivery manager, delivery head, business partner —
names and their emails) are OPTIONAL as of the 2026-12 rule change: the
team's master data carries no leader assignments yet, so a row may leave
all eight cells blank. When a cell is present it validates as before:
Current Account and Project trim; the leader-role columns may hold
SEVERAL comma-separated values — split on the comma, every item trimmed,
stored re-joined as "A, B", a blank item in the middle is a row error;
each leader's email column, WHEN it carries values, parses as its own
comma-separated list of valid addresses pairwise against the names —
one email per name, same count, same order; names without any email
column upload as-is since the 2026-12-10 ask (a lone email with no name
stays the uneven-pair row error it always was). Cell-level
rules: Email is shape-checked; Status may be blank, importing as Active,
and otherwise is limited to Active/Inactive;
the Date of Joining cell is one of the accepted spellings — ISO
YYYY-MM-DD unchanged, day-first D/M/YYYY (separators / - ., leading
zeros optional; the DAY wins when the cell is ambiguous), or a
spelled-out 'D Month YYYY'. There is no blank-DOJ leniency: the
review-cycle eligibility gate compares the stored date, and only
records written outside the CSV can have none.

Duplicate emails inside one file are skipped (counted); duplicate employee
IDs are a row error because employee_id is the primary key.

This module is parsing only — it never touches the database; deciding what to
write against stored employees is roster_diff's concern.
"""

import csv
import datetime
import re
from collections.abc import Iterator
from dataclasses import dataclass

from app.core.errors import AppError
from app.schemas.employee import (
    RosterEmployeeOut,
    RosterRowError,
    RosterRowErrors,
)

#: The template's own column order — the error message follows it, and
#: roster_read's export renders it, so one file round-trips the upload.
ROSTER_HEADER_COLUMNS = [
    "employee id",
    "employee name",
    "email",
    "designation",
    "date of joining",
    "location",
    "org",
    "business unit",
    "current account",
    "project",
    "reporting manager",
    "reporting manager email",
    "delivery manager",
    "delivery manager email",
    "delivery head",
    "delivery head email",
    "business partner",
    "business partner email",
    "status",
]

#: Values a row must carry to be importable at all — the employee-evaluation
#: columns only, since the 2026-12 rule change: the team's master data does
#: not yet carry leader assignments, so the eight leader cells are optional
#: (and the DB columns are nullable to match). Status is excluded too: a
#: blank cell imports as Active, leaving only a present value to validate.
REQUIRED_COLUMNS = (
    "employee id",
    "employee name",
    "email",
    "designation",
    "date of joining",
    "location",
    "current account",
    "project",
)

#: A row whose Status cell is blank imports with this value.
BLANK_STATUS_DEFAULT = "active"

#: Columns whose cell may hold several comma-separated values. The email
#: columns below are lists too, but they validate through the pairing rule
#: instead of this one.
MULTI_VALUE_COLUMNS = (
    "current account",
    "project",
    "reporting manager",
    "delivery manager",
    "delivery head",
    "business partner",
)

#: Each leader role's email column — the pairing rule's pairs, in the
#: template's order.
PAIRED_EMAIL_COLUMNS = {
    "reporting manager": "reporting manager email",
    "delivery manager": "delivery manager email",
    "delivery head": "delivery head email",
    "business partner": "business partner email",
}

EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")

#: Accepted joining-date spellings. The separators class lives once and
#: includes the dot so the real roster's period-style cells parse without
#: rewriting anyone's CSV first.
_ISO_JOINING = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
_NUMERIC_JOINING = re.compile(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})")
_SPELLED_JOINING = re.compile(r"(\d{1,2})[ \-/]([A-Za-z]{3,9})[ \-/](\d{4})")

#: Month by its leading trio ("feb" → 2). "Feb", "FebR", "sept" and
#: "September" all resolve off their same first three letters — one
#: table, no second one to forget when a full month name shows up.
_MONTH_TRIO = {
    trio: number
    for number, trio in enumerate(
        ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"),
        start=1,
    )
}

_JOINING_RULE = (
    "date of joining must be YYYY-MM-DD, day-first D/M/YYYY (also "
    "D-M-YYYY, D.M.YYYY, leading zeros optional), or spelled "
    "'D Month YYYY', got '{cell}'."
)


def _joining_from_parts(day: int, month: int, year: int, raw: str) -> datetime.date:
    try:
        return datetime.date(year, month, day)
    except ValueError as impossible:
        raise ValueError(f"'{raw}' is not a real calendar date.") from impossible


def parse_joining_date(text: str) -> datetime.date:
    """One Date-of-Joining cell → a date, any accepted spelling (day-first).

    Day-first is the WHOLE rule for numeric ambiguity: when a cell says
    01/02 it means the first of February — the roster's human authors
    write the day they mean, and the eligibility gate compares this same
    date object, so a silent day/month flip would silently mis-gate
    joiners. Deterministic by hand: no strptime, no locale dependence,
    no new dependency.
    """
    raw = text.strip()
    iso = _ISO_JOINING.fullmatch(raw)
    if iso:
        return _joining_from_parts(
            day=int(iso.group(3)), month=int(iso.group(2)), year=int(iso.group(1)), raw=raw
        )
    numeric = _NUMERIC_JOINING.fullmatch(raw)
    if numeric:
        day, month, year = (int(part) for part in numeric.groups())
        return _joining_from_parts(day, month, year, raw)
    spelled = _SPELLED_JOINING.fullmatch(raw)
    if spelled:
        day_word, month_word, year_word = spelled.groups()
        month = _MONTH_TRIO.get(month_word[:3].lower())
        if month is None:
            raise ValueError(f"'{raw}' is not a recognized month name.")
        return _joining_from_parts(int(day_word), month, int(year_word), raw)
    raise ValueError(f"'{raw}' is not a joining date in an accepted format.")


VALID_STATUSES = ("active", "inactive")


class RosterHeaderInvalid(AppError):
    def __init__(self) -> None:
        super().__init__(
            "The header row must list: " + ", ".join(ROSTER_HEADER_COLUMNS) + ".",
            code="roster_header_invalid",
        )


class RosterFileUnreadable(AppError):
    def __init__(self) -> None:
        super().__init__(
            "The file could not be read as CSV text.",
            code="roster_file_unreadable",
        )


class RosterRowsInvalid(AppError):
    def __init__(self, errors: list[RosterRowError]) -> None:
        displayed = ", ".join(f"line {error.line}" for error in errors[:5])
        super().__init__(
            f"{len(errors)} row(s) failed validation "
            f"({displayed}{'…' if len(errors) > 5 else ''}).",
            code="roster_rows_invalid",
            payload=RosterRowErrors(errors=errors),
        )


class _CountingLineFeed:
    """Feeds physical lines to csv.reader while tracking the last one fed.

    csv.reader pulls one line at a time (more only when a quoted field spans
    lines), so after every yielded row `end_line` is the source line the row
    ends on — the number error messages name.
    """

    def __init__(self, lines: list[str]) -> None:
        self._lines = lines
        self._next_index = 0
        self.end_line = 0

    def __iter__(self) -> Iterator[str]:
        return self

    def __next__(self) -> str:
        if self._next_index >= len(self._lines):
            raise StopIteration
        line = self._lines[self._next_index]
        self._next_index += 1
        self.end_line = self._next_index
        return line


def _header_indexes(cells: list[str]) -> dict[str, int]:
    normalized = [cell.strip().lower() for cell in cells]
    if sorted(normalized) != sorted(ROSTER_HEADER_COLUMNS):
        raise RosterHeaderInvalid()
    return dict(zip(normalized, range(len(normalized)), strict=True))


def _cell(row_index: dict[str, int], cells: list[str], column: str) -> str:
    position = row_index[column]
    return cells[position].strip() if position < len(cells) else ""


def _split_list(raw: str) -> list[str] | None:
    """One comma-separated cell → its trimmed items, or None when an item is
    blank (",," or a dangling comma) — the caller turns None into the row's
    error naming its own column."""
    parts = [item.strip() for item in raw.split(",")]
    return None if "" in parts else parts


def _row_values(
    row_index: dict[str, int],
    cells: list[str],
    line_number: int,
    notes: list[RosterRowError],
) -> dict[str, object] | str:
    """Parse and validate one row; the wire row's every cell.

    Returns the values dict — each header column mapped to its trimmed
    (list columns: ", "-joined) normalized text, plus `joining`, the parsed
    date — or one error message naming the first broken rule with its full
    missing/broken detail. The required-columns check runs first, then the
    list and pairing rules for every cell that carries a value, then the
    scalar checks; one row errors once and names its worst problem.
    """
    raw = {column: _cell(row_index, cells, column) for column in ROSTER_HEADER_COLUMNS}

    missing = [column for column in REQUIRED_COLUMNS if raw[column] == ""]
    if missing:
        return f"missing required value(s): {', '.join(missing)}."

    values: dict[str, object] = dict(raw)
    lists: dict[str, list[str]] = {}
    for column in MULTI_VALUE_COLUMNS:
        if raw[column] == "":
            # An optional (or required-and-never-empty) list cell may be
            # blank unless its column is in REQUIRED_COLUMNS — the required
            # check above already caught the required ones.
            lists[column] = []
            continue
        parts = _split_list(raw[column])
        if parts is None:
            return f"'{column}' is a comma-separated list and one of its values is blank."
        lists[column] = parts
        values[column] = ", ".join(parts)

    for role, email_column in PAIRED_EMAIL_COLUMNS.items():
        if raw[email_column] == "":
            # Emails optional since the 2026-12-10 ask: names alone pass,
            # whatever their count, and no address is checked or changed.
            continue
        emails = _split_list(raw[email_column])
        names = lists[role]
        if emails is None:
            return f"'{email_column}' is a comma-separated list and one of its values is blank."
        if len(emails) != len(names):
            # 2026-12-10 ask: a count mismatch stops blocking the row — both
            # cells store exactly as sent, and a note rides the report asking
            # the admin to add the missing addresses in a later upload.
            notes.append(
                RosterRowError(
                    line=line_number,
                    message=(
                        f"{role} has {len(names)} name(s) but {email_column} "
                        f"carries {len(emails)} — stored as arrived; add the "
                        f"missing emails in a later upload."
                    ),
                )
            )
        invalid = next(
            (one for one in emails if not EMAIL_PATTERN.fullmatch(one.lower())),
            None,
        )
        if invalid is not None:
            return (
                f"{email_column} must be one or more comma-separated emails; "
                f"'{invalid}' is not a valid email address."
            )
        values[email_column] = ", ".join(emails)

    if not EMAIL_PATTERN.fullmatch(raw["email"].lower()):
        return "email is missing or invalid."
    status = raw["status"] or BLANK_STATUS_DEFAULT
    values["status"] = status
    if status.lower() not in VALID_STATUSES:
        return f"status must be Active or Inactive, got '{status}'."
    try:
        values["joining"] = parse_joining_date(raw["date of joining"])
    except ValueError:
        return _JOINING_RULE.format(cell=raw["date of joining"])
    return values


@dataclass(frozen=True)
class ParsedRoster:
    """Every valid row of one uploaded file plus the duplicate-email count.

    A file with any invalid row raises instead — the import is all-or-nothing
    by file, so a partial ParsedRoster never exists.
    """

    rows: list[RosterEmployeeOut]
    duplicates_skipped: int
    #: Lines whose leader-email count differs from the names count — stored
    #: as arrived; the report's notifications ask for the missing emails.
    pairing_notes: list[RosterRowError]


def parse_roster_csv(data: bytes) -> ParsedRoster:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as decode_error:
        raise RosterFileUnreadable() from decode_error

    feed = _CountingLineFeed(text.splitlines())
    rows = csv.reader(feed)

    try:
        header = next(rows)
    except StopIteration as empty_error:
        raise RosterHeaderInvalid() from empty_error
    row_index = _header_indexes(header)

    employees: list[RosterEmployeeOut] = []
    row_errors: list[RosterRowError] = []
    seen_emails: set[str] = set()
    duplicates_skipped = 0
    pairing_notes: list[RosterRowError] = []

    for cells in rows:
        line_number = feed.end_line
        if cells and all(cell.strip() == "" for cell in cells):
            continue

        values = _row_values(row_index, cells, line_number, pairing_notes)
        if isinstance(values, str):
            row_errors.append(RosterRowError(line=line_number, message=values))
            continue

        employee_id = str(values["employee id"])
        email = str(values["email"]).lower()
        if email in seen_emails:
            duplicates_skipped += 1
            continue
        if employee_id in {existing.employee_id for existing in employees}:
            row_errors.append(
                RosterRowError(
                    line=line_number,
                    message=f"employee ID '{employee_id}' appears more than once.",
                )
            )
            continue

        seen_emails.add(email)
        employees.append(
            RosterEmployeeOut(
                employee_id=employee_id,
                name=str(values["employee name"]),
                email=email,
                designation=str(values["designation"]),
                # Validation parsed this cell, so the parse is deterministic.
                joining_date=values["joining"],  # type: ignore[arg-type]
                location=str(values["location"]),
                org=str(values["org"]),
                business_unit=str(values["business unit"]),
                current_account=str(values["current account"]),
                project=str(values["project"]),
                reporting_manager=str(values["reporting manager"]),
                reporting_manager_email=str(values["reporting manager email"]),
                delivery_manager=str(values["delivery manager"]),
                delivery_manager_email=str(values["delivery manager email"]),
                delivery_head=str(values["delivery head"]),
                delivery_head_email=str(values["delivery head email"]),
                business_partner=str(values["business partner"]),
                business_partner_email=str(values["business partner email"]),
                status=str(values["status"]).capitalize(),
            )
        )

    if row_errors:
        raise RosterRowsInvalid(row_errors)
    return ParsedRoster(
        rows=employees,
        duplicates_skipped=duplicates_skipped,
        pairing_notes=pairing_notes,
    )
