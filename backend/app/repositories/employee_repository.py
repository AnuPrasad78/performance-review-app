"""Reads and writes for the employees table.

Owed by the DAL contract: every query the app runs against employees lives
here; services describe *what* should happen, not how rows are fetched. The
session commits at request end (core/db.py), so flushes — not commits — keep
query results and constraint checks visible within the unit of work.
Pagination and the admin board's roster × evaluation join are reads served
here so no list endpoint ever materializes the full table.

Since pr_0017 the leader-role columns and Current Account / Project may hold
comma-separated lists; the dropdown filters and facet reads treat those
columns per token, on the importer's ", " normalization.
"""

from collections.abc import AsyncIterator, Mapping, Sequence
from typing import Annotated, NamedTuple

from fastapi import Depends
from sqlalchemy import (
    ColumnElement,
    String,
    and_,
    asc,
    case,
    cast,
    desc,
    distinct,
    func,
    literal,
    or_,
    select,
    union,
)
from sqlalchemy.dialects.postgresql import ARRAY, aggregate_order_by, array
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.db import get_session
from app.core.scope import EmployeeScope
from app.models.employee import Employee
from app.models.evaluation import EVALUATION_STATUSES, Evaluation
from app.schemas.employee import ROSTER_ATTRIBUTES
from app.schemas.table_query import RosterSortKey, TableQuery


class RosterYearPage(NamedTuple):
    """One page of the admin roster read: employee rows beside their year's
    evaluation (None where the roster row stands alone), the page slice's
    total under the applied filter (search, dropdowns, AND the status word),
    and the status distribution under the composed search and dropdown
    filters — deliberately never the status word."""

    rows: list[tuple[Employee, Evaluation | None]]
    total: int
    status_counts: dict[str, int]


class RosterFacetColumns(NamedTuple):
    """Distinct, non-blank dropdown values per filterable roster column."""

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


def _board_status() -> ColumnElement[str]:
    """The board's status word for one roster × evaluation join row.

    The stored status *is* the word (six-state column, pr_0006): the wire
    form is the lower-cased stored value, and roster rows without an
    evaluation read "not_started" — the word the no-row case owns. Python
    mirror: services.self_evaluation._board_status. Keep the pair in step.
    """
    return case(
        (Evaluation.employee_id.is_(None), "not_started"),
        else_=func.lower(Evaluation.status),
    )


_SEARCH_COLUMNS = (Employee.employee_name, Employee.designation)

#: Exact-equality filters: columns whose stored cell is one value.
_SINGLE_FILTER_COLUMNS = (
    ("designation", Employee.designation),
    ("location", Employee.location),
    ("org", Employee.org),
    ("employment_status", Employee.employment_status),
)

#: Token filters (pr_0017): the same dropdown semantics as the single
#: columns, but the stored cell is a ", "-joined list and the filter term
#: answers when it equals ANY list token — "Project = Patient Portal" matches
#: the row whose cell is "Patient Portal, Claims X". Whole-cell equality
#: stays alongside, so legacy rows written before the template (single
#: values, sometimes without the normalization) never stop matching.
_LIST_FILTER_COLUMNS = (
    ("business_unit", Employee.business_unit),
    ("business_partner", Employee.business_partner),
    ("reporting_manager", Employee.reporting_manager),
    ("current_account", Employee.current_account),
    ("project", Employee.project),
    ("delivery_head", Employee.delivery_head),
    ("delivery_manager", Employee.delivery_manager),
)

_ROSTER_SORTS: dict[RosterSortKey, ColumnElement] = {
    "employeeName": Employee.employee_name,
    "employeeId": Employee.employee_id,
    "email": Employee.email,
    "designation": Employee.designation,
    "location": Employee.location,
    "org": Employee.org,
    "businessUnit": Employee.business_unit,
    "reportingManager": Employee.reporting_manager,
    "employmentStatus": Employee.employment_status,
    "currentAccount": Employee.current_account,
    "project": Employee.project,
    "deliveryHead": Employee.delivery_head,
    "deliveryManager": Employee.delivery_manager,
    "businessPartner": Employee.business_partner,
    "joiningDate": Employee.joining_date,
}

#: Sorts whose column may be empty for a row: blanks trail in either
#: direction instead of leading every descending sort.
_NULLS_LAST_SORTS = frozenset({"joiningDate"})


def _search_conditions(search: str) -> list[ColumnElement[bool]]:
    needle = f"%{search}%"
    return [or_(*(column.ilike(needle) for column in _SEARCH_COLUMNS))]


def _token_condition(column: ColumnElement, term: str) -> ColumnElement[bool]:
    """One list column's filter: the term equals any comma-separated token
    of the stored cell, every token trimmed — the exact tokens the facets
    read offers (which splits on the comma and trims), so a dropdown option
    always matches the rows that offered it: "A,B" and "A, B" read the same
    to both. The trimmed whole cell counts as one token, which keeps rows
    written before the importer's ", " normalization matching."""
    tokens = cast(
        func.regexp_split_to_array(func.trim(column), r"\s*,\s*"),
        ARRAY(String()),
    )
    return tokens.contains(array([term]))


def _scope_conditions(scope: EmployeeScope | None) -> list[ColumnElement[bool]]:
    """The acting admin's data scope as WHERE conditions
    (pr_0023/pr_0024): the same token rule _token_condition applies, once
    per dimension the scope sets (cells are ", "-joined lists). The
    dimensions AND together; a None scope — an unscoped admin — contributes
    nothing."""
    if scope is None:
        return []
    return [
        _token_condition(column, word)
        for column, word in (
            (Employee.business_unit, scope.business_unit),
            (Employee.business_partner, scope.business_partner),
            (Employee.delivery_head, scope.delivery_head),
        )
        if word is not None
    ]


def _roster_conditions(query: TableQuery) -> list[ColumnElement[bool]]:
    """The joint WHERE for a roster read: one touchpoint so the page's count
    and slice always agree. Blank terms mean "any" and contribute nothing.
    The acting admin's data scope (pr_0023) rides IN the composed query
    itself — routers write it into query.business_unit with
    dataclasses.replace — so a scoped read is exactly this WHERE with their
    BU pre-filtered, and count and slice cannot disagree about it."""
    conditions: list[ColumnElement[bool]] = []
    if query.search:
        conditions.extend(_search_conditions(query.search))
    conditions.extend(
        column == getattr(query, field)
        for field, column in _SINGLE_FILTER_COLUMNS
        if getattr(query, field)
    )
    conditions.extend(
        _token_condition(column, getattr(query, field))
        for field, column in _LIST_FILTER_COLUMNS
        if getattr(query, field)
    )
    return conditions


def _roster_order(
    query: TableQuery, status_word: ColumnElement[str] | None
) -> list[ColumnElement]:
    """Ordering with the workflow tiebreakers after the admin's choice; the
    board's status sorts by the lifecycle rank (not started → self-eval in
    progress → … → manager evaluation completed), never alphabetically. The
    rank mirrors the same single vocabulary the column stores (pr_0006).
    The status and submittedAt sorts need the year's evaluation join, so
    only the board reads (which pass status_word) offer them."""
    direction = asc if query.sort_order == "asc" else desc
    if status_word is not None and query.sort_by == "status":
        rank = case(
            (status_word == "not_started", 0),
            (status_word == "self_evaluation_in_progress", 1),
            (status_word == "self_evaluation_completed", 2),
            (status_word == "in_manager_review", 3),
            (status_word == "manager_evaluation_in_progress", 4),
            else_=5,
        )
        lead: ColumnElement = direction(rank)
    elif status_word is not None and query.sort_by == "submittedAt":
        # The board's Submitted date is the employee's sign-off instant;
        # unsigned rows have no date and sit last in either direction.
        lead = direction(Evaluation.employee_signed_at).nulls_last()
    elif query.sort_by in _NULLS_LAST_SORTS:
        lead = direction(_ROSTER_SORTS[query.sort_by]).nulls_last()
    else:
        lead = direction(_ROSTER_SORTS[query.sort_by])
    return [
        lead,
        asc(Employee.employee_name),
        asc(Employee.employee_id),
    ]


def _reportee_conditions(manager_name: str, exclude_employee_id: str) -> list[ColumnElement[bool]]:
    """The direct-report WHERE: roster rows whose reporting_manager names this
    manager — case-insensitive, trimmed on both sides (roster name strings
    are not normalized upstream) — with the manager's own row excluded so a
    self-reference never makes someone their own reportee."""
    return [
        func.lower(func.trim(Employee.reporting_manager))
        == func.lower(func.trim(manager_name)),
        Employee.employee_id != exclude_employee_id,
    ]


def _year_join(review_year: int) -> ColumnElement[bool]:
    """employees ⋈ evaluations for one cycle year — the join the admin board
    and the users table's status filter share."""
    return and_(
        Evaluation.employee_id == Employee.employee_id,
        Evaluation.review_year == review_year,
    )


class EmployeeRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get(self, employee_id: str) -> Employee | None:
        return await self._session.get(Employee, employee_id)

    async def get_by_email(self, email: str) -> Employee | None:
        # Case-insensitive on purpose: roster emails are not normalized
        # upstream, and sign-in must match the stored address as typed or not
        # at all — both layers agree on the lower-cased form here.
        statement = select(Employee).where(
            func.lower(Employee.email) == email.strip().lower()
        )
        return await self._session.scalar(statement)

    async def update_employee(
        self,
        employee: Employee,
        values: Mapping[str, str],
        *,
        employee_id_to: str | None = None,
    ) -> Employee:
        """Writes the patch's (employees column -> value) pairs onto the
        stored row; `employee_id_to` re-keys it when the patch moves the
        primary key (evaluation rows follow via ON UPDATE CASCADE). Flush
        keeps the write visible in the same request (core/db.py commits at
        its end) and surfaces constraint clashes inside the envelope."""
        for column, value in values.items():
            setattr(employee, column, value)
        if employee_id_to is not None:
            employee.employee_id = employee_id_to
        await self._session.flush()
        return employee

    async def get_many_by_email(self, emails: Sequence[str]) -> dict[str, Employee]:
        """Stored rows keyed by their lower-cased email — roster imports match
        employees by email identity (case-insensitive), not employee_id."""
        normalized = sorted({email.strip().lower() for email in emails})
        rows = await self._session.execute(
            select(func.lower(Employee.email), Employee).where(
                func.lower(Employee.email).in_(normalized)
            )
        )
        return {key: employee for key, employee in rows}

    async def get_many(self, employee_ids: Sequence[str]) -> dict[str, Employee]:
        statement = select(Employee).where(Employee.employee_id.in_(employee_ids))
        rows = await self._session.scalars(statement)
        return {row.employee_id: row for row in rows}

    async def paged(
        self,
        query: TableQuery,
        page: int,
        page_size: int,
        *,
        review_year: int | None = None,
        statuses: Sequence[str] | None = None,
    ) -> tuple[list[Employee], int]:
        """One roster page under the composed `query` with the filtered total
        — list endpoints never load the whole roster. `statuses` (the wire
        status words the service maps from query.status; None = any) narrows
        the page and its total through the year's evaluation join, exactly as
        roster_year_page does."""
        conditions = _roster_conditions(query)
        if statuses is None:
            total = await self._session.scalar(
                select(func.count()).select_from(Employee).where(*conditions)
            )
            result = await self._session.scalars(
                select(Employee)
                .where(*conditions)
                .order_by(*_roster_order(query, None))
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
            return list(result), total or 0

        status_word = _board_status()
        assert review_year is not None, "statuses filtering requires the cycle's review year"
        join_on = _year_join(review_year)
        total = await self._session.scalar(
            select(func.count())
            .select_from(Employee)
            .outerjoin(Evaluation, join_on)
            .where(*conditions, status_word.in_(statuses))
        )
        result = await self._session.scalars(
            select(Employee)
            .outerjoin(Evaluation, join_on)
            .where(*conditions, status_word.in_(statuses))
            .order_by(*_roster_order(query, status_word))
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return list(result), total or 0

    async def matching(
        self,
        query: TableQuery,
        *,
        review_year: int | None = None,
        statuses: Sequence[str] | None = None,
    ) -> list[Employee]:
        """Every roster row under the composed `query`, ordered as the list
        endpoints order them — the CSV export's read; `statuses` narrows
        through the year's evaluation join as paged() does."""
        conditions = _roster_conditions(query)
        if statuses is None:
            result = await self._session.scalars(
                select(Employee).where(*conditions).order_by(*_roster_order(query, None))
            )
        else:
            status_word = _board_status()
            assert review_year is not None, "statuses filtering requires the cycle's review year"
            result = await self._session.scalars(
                select(Employee)
                .outerjoin(Evaluation, _year_join(review_year))
                .where(*conditions, status_word.in_(statuses))
                .order_by(*_roster_order(query, status_word))
            )
        return list(result)

    async def count_matching(
        self,
        query: TableQuery,
        *,
        review_year: int | None = None,
        statuses: Sequence[str] | None = None,
    ) -> int:
        """How many roster rows the composed `query` matches under the same
        narrowing rules `matching()` applies — the bulk-review count's read,
        no rows fetched."""
        conditions = _roster_conditions(query)
        if statuses is None:
            total = await self._session.scalar(
                select(func.count()).select_from(Employee).where(*conditions)
            )
            return total or 0
        status_word = _board_status()
        assert review_year is not None, "statuses filtering requires the cycle's review year"
        total = await self._session.scalar(
            select(func.count())
            .select_from(Employee)
            .outerjoin(Evaluation, _year_join(review_year))
            .where(*conditions, status_word.in_(statuses))
        )
        return total or 0

    async def roster_year_matching(
        self,
        review_year: int,
        query: TableQuery,
        statuses: Sequence[str] | None = None,
    ) -> list[tuple[Employee, Evaluation | None]]:
        """Every roster row beside its year's evaluation under the composed
        `query`, ordered as the list endpoints order them — the review
        document export's read (the paged board's twin without the slice)."""
        status_word = _board_status()
        conditions = _roster_conditions(query)
        rows_statement = (
            select(Employee, Evaluation)
            .outerjoin(Evaluation, _year_join(review_year))
            .where(*conditions)
        )
        if statuses is not None:
            rows_statement = rows_statement.where(status_word.in_(statuses))
        result = await self._session.execute(
            rows_statement.order_by(*_roster_order(query, status_word=status_word))
        )
        return [(employee, evaluation) for employee, evaluation in result]

    async def roster_year_page(
        self,
        review_year: int,
        query: TableQuery,
        statuses: Sequence[str] | None,
        page: int,
        page_size: int,
    ) -> RosterYearPage:
        """The admin board read: `statuses` (the wire words the service maps
        from query.status; None = all) may narrow both the page and the total,
        while the employee columns of `query` filter alongside. The status
        counts narrow by the composed search and dropdown columns — the
        board's pie and tiles describe exactly what the Search & Filter
        narrows — yet never by the status word itself: the pie *is* the
        status breakdown, and counting under the status word would collapse
        it to one color. The stored status is the whole rule for the word
        (six-state column, pr_0006); roster rows without an evaluation read
        "not_started" by definition."""
        status_word = _board_status()
        conditions = _roster_conditions(query)
        join_on = _year_join(review_year)
        grouped = (
            # The counts' narrowing: the search and dropdown verbs only —
            # never the status word, by design (see the docstring above).
            select(status_word, func.count())
            .select_from(Employee)
            .outerjoin(Evaluation, join_on)
            .where(*conditions)
            .group_by(status_word)
        )
        status_counts = {
            row[0]: row[1] for row in await self._session.execute(grouped)
        }
        # One query less per board read — unfiltered. The grouped statuses
        # stay status-blind by design (they are the pie's scope, see the
        # docstring), so the moment a status word filters the page their
        # sum stops being the total: it counts every word regardless.
        # A filtered read counts its own narrowing instead — the same join
        # and conditions the page slice applies, as paged() already does.
        total = sum(status_counts.values())
        if statuses is not None:
            total = await self._session.scalar(
                select(func.count())
                .select_from(Employee)
                .outerjoin(Evaluation, join_on)
                .where(*conditions, status_word.in_(statuses))
            ) or 0

        rows_statement = (
            select(Employee, Evaluation)
            .outerjoin(Evaluation, join_on)
            .where(*conditions)
        )
        if statuses is not None:
            rows_statement = rows_statement.where(status_word.in_(statuses))
        result = await self._session.execute(
            rows_statement
            .order_by(*_roster_order(query, status_word=status_word))
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        return RosterYearPage(
            rows=[(employee, evaluation) for employee, evaluation in result],
            total=total,
            status_counts=status_counts,
        )

    async def facet_values(self, scope: EmployeeScope | None = None) -> RosterFacetColumns:
        """Distinct non-blank values per filterable column, sorted — the
        filter dropdowns' option lists. Whole-roster, independent of any
        current filter. All columns ride one statement (parallel sessions are
        unsafe, and each list is otherwise its own round trip to the hosted
        database, which hosts the tables continents away). List-carrier
        columns (pr_0017) contribute per token: the dropdown never offers an
        "A, B" blob, only the same ideals the token filter matches. A scope
        (pr_0023/pr_0024) narrows every pool to the acting admin's own
        slice — their dropdowns describe only the employees they may see."""
        columns = (
            (Employee.designation, False),
            (Employee.location, False),
            (Employee.org, False),
            (Employee.business_unit, True),
            (Employee.business_partner, True),
            (Employee.reporting_manager, True),
            (Employee.employment_status, False),
            (Employee.current_account, True),
            (Employee.project, True),
            (Employee.delivery_head, True),
            (Employee.delivery_manager, True),
        )

        def facet_list(column: ColumnElement, split: bool) -> ColumnElement:
            if split:
                tokens_sub = (
                    select(func.unnest(func.string_to_array(column, ",")).label("raw"))
                    .where(
                        column.is_not(None),
                        func.trim(column) != "",
                        *_scope_conditions(scope),
                    )
                ).subquery()
                values_sub = (
                    select(distinct(func.trim(tokens_sub.c.raw)).label("v"))
                ).subquery()
            else:
                values_sub = (
                    select(distinct(column).label("v"))
                    .where(
                        column.is_not(None),
                        func.trim(column) != "",
                        *_scope_conditions(scope),
                    )
                ).subquery()
            return select(
                func.array_agg(aggregate_order_by(values_sub.c.v, values_sub.c.v))
            ).scalar_subquery()

        statement = select(*(facet_list(column, split) for column, split in columns))
        row = (await self._session.execute(statement)).one()
        return RosterFacetColumns(*(row[i] or [] for i in range(len(columns))))

    async def has_direct_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        statement = (
            select(Employee.employee_id)
            .where(*_reportee_conditions(manager_name, exclude_employee_id))
            .limit(1)
        )
        return await self._session.scalar(statement) is not None

    async def has_manager_reportees(
        self, manager_name: str, *, exclude_employee_id: str
    ) -> bool:
        """Whether any of the manager's direct reports is itself a reporting
        manager — the Manager Progress tab's role flag (the SPA shows the
        tab only when a manager's reports manage people too).

        The same name-match and self-row exclusion the manager gate runs,
        one level up: the direct report R qualifies when some OTHER roster
        row names R in its reporting_manager cell, and R's own row is
        excluded from that inner match so a report who lists themselves as
        their own manager never qualifies (the mirror of manager_access's
        self-reference rule). The inner join doubles as the EXISTS: an
        IC report joins no member row and drops out."""
        reportee = aliased(Employee)
        member = aliased(Employee)
        statement = (
            select(reportee.employee_id)
            .join(
                member,
                and_(
                    func.lower(func.trim(member.reporting_manager))
                    == func.lower(func.trim(reportee.employee_name)),
                    member.employee_id != reportee.employee_id,
                ),
            )
            .where(
                func.lower(func.trim(reportee.reporting_manager))
                == func.lower(func.trim(manager_name)),
                reportee.employee_id != exclude_employee_id,
            )
            .limit(1)
        )
        return await self._session.scalar(statement) is not None

    async def direct_reportees(
        self,
        manager_name: str,
        exclude_employee_id: str,
        review_year: int,
    ) -> list[tuple[Employee, Evaluation | None]]:
        """The manager's direct reports beside their cycle's evaluation — the
        Manager View's board read, ordered by name then id like every roster
        listing. Rows without an evaluation for the year pass None through."""
        result = await self._session.execute(
            select(Employee, Evaluation)
            .outerjoin(Evaluation, _year_join(review_year))
            .where(*_reportee_conditions(manager_name, exclude_employee_id))
            .order_by(asc(Employee.employee_name), asc(Employee.employee_id))
        )
        return [(employee, evaluation) for employee, evaluation in result]

    async def manager_reportees(
        self,
        manager_name: str,
        exclude_employee_id: str,
        review_year: int,
    ) -> list[tuple[Employee, dict[str, int]]]:
        """The direct reports who are themselves reporting managers, beside
        each one's team status counts — the Manager Progress read.

        Two links of the same name-match chain in one statement: the
        reportees whose reporting_manager cell names the manager (the same
        rule direct_reportees applies, the whole-cell form the manager gate
        runs) and, joined below each of them, the members whose cell names
        the reportee — the inner join itself answers "is a manager", an IC
        report joins no member and drops out. Each member's evaluation for
        the cycle's year carries the count, lower-cased to the wire word,
        with roster rows without an evaluation reading "not_started" — the
        exact rule the board's _board_status CASE owns, so the SPA's status
        tally reads both tables the same way. The whole-cell form here is
        deliberate (it matches the manager gate's rule); pr_0017's
        comma-separated reporting_manager cells are a known gap this read
        inherits, not fixes.

        Counts key by the reportee's employee_id, not the name — two rows
        may share a name, and the tallies must not. Ordering follows the
        listing convention (name, then id); the per-word keys ride the
        lifecycle rank so the wire dict reads in workflow order."""
        reportee = aliased(Employee)
        member = aliased(Employee)
        status_word = case(
            (Evaluation.employee_id.is_(None), "not_started"),
            else_=func.lower(Evaluation.status),
        )
        grouped_statement = (
            select(
                reportee.employee_id,
                status_word,
                func.count(),
            )
            .select_from(reportee)
            .join(
                member,
                and_(
                    func.lower(func.trim(member.reporting_manager))
                    == func.lower(func.trim(reportee.employee_name)),
                    member.employee_id != reportee.employee_id,
                ),
            )
            .outerjoin(
                Evaluation,
                and_(
                    Evaluation.employee_id == member.employee_id,
                    Evaluation.review_year == review_year,
                ),
            )
            .where(
                func.lower(func.trim(reportee.reporting_manager))
                == func.lower(func.trim(manager_name)),
                reportee.employee_id != exclude_employee_id,
            )
            .group_by(reportee.employee_id, status_word)
        )
        tallies: dict[str, dict[str, int]] = {}
        for manager_id, word, count in await self._session.execute(grouped_statement):
            tallies.setdefault(manager_id, {})[word] = count
        if not tallies:
            return []
        manager_rows = await self.get_many(list(tallies))
        rank = {word.lower(): place for place, word in enumerate(EVALUATION_STATUSES)}
        results = []
        for manager_id, counts in tallies.items():
            employee = manager_rows.get(manager_id)
            if employee is None:  # a stale roster row vanished mid-request
                continue
            ordered = dict(
                sorted(counts.items(), key=lambda item: rank.get(item[0], len(rank)))
            )
            results.append((employee, ordered))
        results.sort(key=lambda pair: (pair[0].employee_name, pair[0].employee_id))
        return results


    async def distinct_covering_managers(
        self,
    ) -> list[tuple[Employee, list[str]]]:
        """The roster's reporting managers, delivery heads and delivery
        managers — the names other rows carry in their reporting_manager,
        delivery_head and delivery_manager columns, resolved to employee
        rows with the roles each one holds: the coverage-assignment modal's
        delegate list. Name-joins in this schema are case-insensitive by the
        service's own matching rule, so the matching lowercases both sides;
        blank cells never name anyone. Order follows the listing convention
        (name, then id)."""
        rows = await self._session.execute(
            union(
                select(
                    func.lower(func.btrim(Employee.reporting_manager)),
                    literal("Reporting Manager"),
                ).where(func.btrim(Employee.reporting_manager) != ""),
                select(
                    func.lower(func.btrim(Employee.delivery_head)),
                    literal("Delivery Head"),
                ).where(func.btrim(Employee.delivery_head) != ""),
                select(
                    func.lower(func.btrim(Employee.delivery_manager)),
                    literal("Delivery Manager"),
                ).where(func.btrim(Employee.delivery_manager) != ""),
            )
        )
        roles: dict[str, list[str]] = {}
        for name, role in rows:
            roles.setdefault(name.strip(), []).append(role)
        statement = (
            select(Employee)
            .where(
                func.lower(func.btrim(Employee.employee_name)).in_(roles.keys()),
                func.btrim(Employee.employee_name) != "",
            )
            .order_by(asc(Employee.employee_name), asc(Employee.employee_id))
        )
        employees = await self._session.scalars(statement)
        return [
            (employee, sorted(roles[employee.employee_name.strip().lower()]))
            for employee in employees
        ]

    async def insert_many(self, employees: list[Employee]) -> None:
        # Flush so key/e-mail collisions surface inside the request instead of
        # at commit time, where they would bypass the error envelope.
        self._session.add_all(employees)
        await self._session.flush()

    async def update_many(
        self, updates: list[tuple[str, Employee]]
    ) -> set[str]:
        """Overwrite each stored row with the values its paired instance
        carries: the pair keys the row by its stored PK, while the instance's
        employee_id becomes the row's PK — identical where the CSV did not
        move the ID, new (evaluations following via ON UPDATE CASCADE) where
        it did. Returns the PKs the rows carry after the write."""
        updated: set[str] = set()
        for stored_pk, employee in updates:
            stored = await self._session.get(Employee, stored_pk)
            if stored is None:
                continue
            for _schema_field, column in ROSTER_ATTRIBUTES:
                setattr(stored, column, getattr(employee, column))
            stored.employee_id = employee.employee_id
            updated.add(employee.employee_id)
        await self._session.flush()
        return updated


def get_employee_repository(
    session: Annotated[AsyncSession, Depends(get_session)],
) -> AsyncIterator[EmployeeRepository]:
    yield EmployeeRepository(session)
