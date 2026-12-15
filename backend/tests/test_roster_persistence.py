"""Persistence round-trip against the real database.

Runs only when the developer's local `.env` carries PR_DATABASE_URL — its
own live database, read strictly from the file so CI (no .env, a throwaway
container whose schema the pytest step may not have built yet) skips these
instead of crashing on the first table touch. Each test writes rows with a
dedicated test-prefix employee_id and removes them again, so the shared
table is left untouched regardless of outcome.
"""

import uuid
from collections.abc import AsyncIterator

import pytest
from dotenv import dotenv_values
from sqlalchemy import delete, event, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.models.review_cycle import ReviewCycle
from app.repositories.employee_repository import EmployeeRepository
from app.schemas.table_query import TableQuery
from app.services.roster_diff import diff_roster
from app.services.roster_import import ParsedRoster
from app.services.roster_mapping import to_employee
from tests.test_roster_apply import fixture_rows

# The one test module that reads the developer's local .env on purpose —
# the real database URL comes from it — so it opts out of the
# hermetic-Settings fixture in tests/conftest.py.
pytestmark = pytest.mark.needs_local_dotenv

_TEST_PREFIX = "PRTEST-"


def _configured_database_url() -> str | None:
    values = dotenv_values(".env")
    return (values.get("PR_DATABASE_URL") or None) if values else None


requires_database = pytest.mark.skipif(
    _configured_database_url() is None, reason="no database configured"
)


#: SQL text of every statement the repository fixture's engine sends, so a
#: test can assert how many round trips one repository read costs.
StatementLog = list[str]


@pytest.fixture()
async def statements() -> StatementLog:
    return []


@pytest.fixture()
async def repository(statements: StatementLog) -> AsyncIterator[EmployeeRepository]:
    configured = _configured_database_url()
    assert configured is not None
    engine = create_async_engine(configured)

    def record(_conn: object, _cursor: object, statement: str, *_rest: object) -> None:
        statements.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", record)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory() as session:
        try:
            yield EmployeeRepository(session)
            await session.commit()
        finally:
            await session.rollback()
            await session.execute(
                delete(Evaluation).where(Evaluation.employee_id.startswith(_TEST_PREFIX))
            )
            await session.execute(
                delete(Employee).where(Employee.employee_id.startswith(_TEST_PREFIX))
            )
            await session.commit()
    await engine.dispose()


def _test_employee(name: str) -> Employee:
    employee = to_employee(fixture_rows()[0])
    employee.employee_id = _TEST_PREFIX + str(uuid.uuid4())[:8]
    employee.email = f"{_TEST_PREFIX}{name.lower()}@example.test"
    employee.employee_name = name
    return employee


@requires_database
async def test_insert_get_update_list_round_trip(
    repository: EmployeeRepository,
) -> None:
    spawned = _test_employee("Round Trip")
    await repository.insert_many([spawned])
    fetched = await repository.get_many([spawned.employee_id])
    assert fetched[spawned.employee_id].employee_name == "Round Trip"

    renamed_name = f"Renamed {spawned.employee_id}"
    spawned.employee_name = renamed_name
    updated = await repository.update_many([(spawned.employee_id, spawned)])
    assert updated == {spawned.employee_id}

    # The shared table's real rows can outnumber a page, so the read goes
    # through the row's own unique words — the search the Users page types —
    # rather than assuming the row lands on page one of the plain listing.
    listing, listing_total = await repository.paged(
        TableQuery(search=spawned.employee_id), 1, 50
    )
    assert listing_total >= 1
    renamed = next(one for one in listing if one.employee_id == spawned.employee_id)
    assert renamed.employee_name == renamed_name


@requires_database
async def test_update_moves_employee_id(repository: EmployeeRepository) -> None:
    spawned = _test_employee("Id Mover")
    await repository.insert_many([spawned])

    moved = _test_employee("Id Mover")
    moved.email = spawned.email
    updated = await repository.update_many([(spawned.employee_id, moved)])
    assert updated == {moved.employee_id}
    # The identity map re-keys at commit, so the move is asserted against the
    # table itself: only the row under the new key remains.
    rows = await repository.get_many([spawned.employee_id, moved.employee_id])
    assert rows.keys() == {moved.employee_id}
    assert rows[moved.employee_id].employee_name == "Id Mover"


@requires_database
async def test_composed_search_filter_sort(repository: EmployeeRepository) -> None:
    # Values carry the test prefix so the shared table's real rows can never
    # satisfy the same search or filter.
    engineer = _test_employee("Zoe Alpha")
    engineer.designation = "PRVessel Specialist"
    engineer.org = "PRDelivery"
    engineer.current_account = "PRClaims"
    manager = _test_employee("Yan Bravo")
    manager.designation = "PRPursuit Manager"
    manager.org = "PRQuality"
    manager.delivery_head = "PRHead One"
    manager.delivery_manager = "PRManager One"
    await repository.insert_many([engineer, manager])

    # Search reaches the name and the designation independently.
    by_name, _ = await repository.paged(TableQuery(search="zoe alpha"), 1, 10)
    assert [one.employee_id for one in by_name] == [engineer.employee_id]
    by_designation, _ = await repository.paged(
        TableQuery(search="pursuit manager"), 1, 10
    )
    assert [one.employee_id for one in by_designation] == [manager.employee_id]

    # Dropdown filters compose exactly, and search + filter compose together.
    filtered, _ = await repository.paged(TableQuery(org="PRQuality"), 1, 10)
    assert [one.employee_id for one in filtered] == [manager.employee_id]
    composed, _ = await repository.paged(
        TableQuery(search="pursuit manager", org="PRQuality"), 1, 10
    )
    assert [one.employee_id for one in composed] == [manager.employee_id]

    # The delivery-team and account/project columns narrow the paged read.
    filtered, _ = await repository.paged(
        TableQuery(current_account="PRClaims"), 1, 10
    )
    assert [one.employee_id for one in filtered] == [engineer.employee_id]
    filtered, _ = await repository.paged(TableQuery(delivery_head="PRHead One"), 1, 10)
    assert [one.employee_id for one in filtered] == [manager.employee_id]
    filtered, _ = await repository.paged(
        TableQuery(delivery_manager="PRManager One"), 1, 10
    )
    assert [one.employee_id for one in filtered] == [manager.employee_id]

    # Sort overrides the default name order (the shared table holds real rows
    # too, so the assertion is on the test rows' relative order): descending
    # designation puts "PRVessel Specialist" before "PRPursuit Manager".
    sorted_rows, _ = await repository.paged(
        TableQuery(sort_by="designation", sort_order="desc"), 1, 50
    )
    positions = {one.employee_name: index for index, one in enumerate(sorted_rows)}
    assert positions["Zoe Alpha"] < positions["Yan Bravo"]

    # Whole-roster facets include the test rows' values among the field lists.
    facets = await repository.facet_values()
    assert "PRPursuit Manager" in facets.designations
    assert "PRQuality" in facets.orgs
    assert "PRClaims" in facets.current_accounts
    assert "PRHead One" in facets.delivery_heads
    assert "PRManager One" in facets.delivery_managers


@requires_database
async def test_diff_reports_existing_emails_as_conflicts(
    repository: EmployeeRepository,
) -> None:
    stored = _test_employee("Diff Source")
    await repository.insert_many([stored])

    incoming = fixture_rows()[0].model_copy(
        update={"employee_id": "PRFIX-1", "email": stored.email}
    )
    report = await diff_roster(
        ParsedRoster(rows=[incoming], duplicates_skipped=0, pairing_notes=[]), repository
    )
    assert report.imported_count == 0
    assert [conflict.email for conflict in report.conflicts] == [stored.email]
    # The conflict renders by email identity, so the email itself is never a
    # reported change; a moved ID is a value change (see changed_wire_fields),
    # and this fixture does move one.
    assert set(report.conflicts[0].changed_fields) == {"employeeId", "name"}


@requires_database
async def test_email_identity_lookup_is_served_by_the_lower_email_index(
    repository: EmployeeRepository,
) -> None:
    # Regression: get_by_email runs on every authenticated request and matched
    # lower(email) with no index for it — a roster-wide scan per API call.
    session = repository._session  # the plan, not the repository API, is under test
    await session.execute(text("SET LOCAL enable_seqscan = off"))
    plan = await session.scalars(
        text("EXPLAIN SELECT * FROM employees WHERE lower(email) = :address"),
        {"address": "asha_menon@emids.com"},
    )
    assert "idx_employees_email_lower" in "\n".join(plan)


@requires_database
async def test_roster_year_read_is_one_statement_without_relationship_loads(
    repository: EmployeeRepository, statements: StatementLog
) -> None:
    # Regression: Evaluation.employee / .cycle were lazy="selectin", so every
    # board read and export re-selected employees and review_cycles for
    # relationships no caller traverses.
    session = repository._session  # seeding shares the read's unit of work
    cycle = await session.scalar(select(ReviewCycle).order_by(ReviewCycle.review_year.desc()))
    assert cycle is not None, "migrations seed the current cycle"
    spawned = _test_employee("Single Read")
    await repository.insert_many([spawned])
    session.add(
        Evaluation(
            employee_id=spawned.employee_id,
            email=spawned.email.lower(),
            review_year=cycle.review_year,
            cycle_id=cycle.cycle_id,
            status="SELF_EVALUATION_IN_PROGRESS",
            forward_commitments=[],
        )
    )
    await session.flush()
    session.expunge_all()
    statements.clear()

    rows = await repository.roster_year_matching(
        cycle.review_year, TableQuery(search=spawned.employee_name)
    )

    assert [(employee.employee_id, evaluation is not None) for employee, evaluation in rows] == [
        (spawned.employee_id, True)
    ]
    assert len(statements) == 1
