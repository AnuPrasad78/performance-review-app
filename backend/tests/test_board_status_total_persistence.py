"""The status-filtered board total against the real database.

test_review_status_board.py pins the intended narrowing rules against a
stub roster repository that mirrors them in Python — so a regression in
the real SQL path never reaches those expectations. That is exactly how
roster_year_page's total drifted: the grouped status query's sum was
handed back as the page total, correct while the board sat unfiltered,
wrong the moment the status word narrowed the rows ("19 of 19" over a
9-row filtered table).

This module runs the real EmployeeRepository.roster_year_page against the
developer's configured database (needs_local_dotenv, the same pattern as
test_roster_persistence), writing only test-prefixed rows under a
dedicated far-future review year and removing them again.

Because the database is SHARED (the developer's own live data lives in
the same tables), every count assertion is a DELTA against a pre-insert
baseline read — never an absolute. Absolute counts on a shared table
would break on the first unrelated row someone else adds.
"""

import datetime
import uuid
from collections.abc import AsyncIterator

import pytest
from dotenv import dotenv_values
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models.employee import Employee
from app.models.evaluation import Evaluation
from app.models.review_cycle import ReviewCycle
from app.repositories.employee_repository import EmployeeRepository
from app.schemas.table_query import TableQuery
from tests.evaluation_fixtures import roster_employee

# Deliberate opt-out of the hermetic-Settings fixture: this module reads
# the developer's real database URL from the local .env.
pytestmark = pytest.mark.needs_local_dotenv

_TEST_PREFIX = "PRTEST-"
#: A dedicated year nobody cycles on; the review_cycles table is unique
#: per review_year, so the test creates (and removes) its own row.
_TEST_YEAR = 2226


def _configured_database_url() -> str | None:
    # The probe is the developer's own live database, by design. Reading only
    # the local `.env` file (never the process env) keeps it that way: CI has
    # no .env, and its exported PR_DATABASE_URL points at a throwaway container
    # whose schema the pytest step may not have built yet — running there
    # would crash on the first table touch, so these tests skip.
    values = dotenv_values(".env")
    return (values.get("PR_DATABASE_URL") or None) if values else None


requires_database = pytest.mark.skipif(
    _configured_database_url() is None, reason="no database configured"
)


@pytest.fixture()
async def session_repository() -> AsyncIterator[tuple[object, EmployeeRepository]]:
    engine = create_async_engine(_configured_database_url())
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory() as session:
        try:
            # Pre-clean before AND after: a prior run killed mid-test may
            # have left prefixed rows behind (a unique-review_year cycle
            # row would block this run's insert at flush time).
            await _clean_up(session)
            yield session, EmployeeRepository(session)
            await session.commit()
        finally:
            await session.rollback()
            await _clean_up(session)
            await session.commit()
    await engine.dispose()


async def _clean_up(session: object) -> None:
    # Evaluations first (they RESTRICT-depend on both other tables),
    # then the roster rows, then the dedicated cycle.
    await session.execute(
        delete(Evaluation).where(Evaluation.employee_id.startswith(_TEST_PREFIX))
    )
    await session.execute(
        delete(Employee).where(Employee.employee_id.startswith(_TEST_PREFIX))
    )
    await session.execute(
        delete(ReviewCycle).where(ReviewCycle.review_year == _TEST_YEAR)
    )


def _test_employees(count: int) -> list[Employee]:
    members = [
        roster_employee(_TEST_PREFIX + str(uuid.uuid4())[:8], f"Total Probe {index + 1}")
        for index in range(count)
    ]
    for member in members:
        member.email = f"{member.employee_id.lower()}@example.test"
    return members


def _cycle_row() -> ReviewCycle:
    # Late deadline so every window CHECK holds trivially.
    return ReviewCycle(
        review_year=_TEST_YEAR,
        submission_deadline=datetime.datetime(
            2226, 3, 1, 23, 59, tzinfo=datetime.UTC
        ),
        goal_submission_deadline=datetime.date(2226, 4, 1),
        manager_review_start=datetime.date(2226, 3, 2),
        manager_review_end=datetime.date(2226, 4, 1),
        hr_approval_release_by=datetime.date(2226, 5, 1),
    )


@requires_database
async def test_status_filter_narrows_the_total_not_the_counts(
    session_repository: tuple[object, EmployeeRepository],
) -> None:
    session, repository = session_repository  # type: ignore[misc]

    # Baseline first: the shared table's word distribution before the
    # test inserts anything under the dedicated year (which, thanks to
    # the pre-clean, is nothing).
    before = await repository.roster_year_page(
        _TEST_YEAR, TableQuery(), statuses=None, page=1, page_size=10_000
    )
    baseline_not_started = before.status_counts.get("not_started", 0)
    baseline_completed = before.status_counts.get("self_evaluation_completed", 0)

    members = _test_employees(4)
    cycle = _cycle_row()
    session.add(cycle)
    await session.flush()
    session.add_all(members)
    await session.flush()

    for member, status in [
        (members[0], "SELF_EVALUATION_COMPLETED"),
        (members[1], "NOT_STARTED"),
    ]:
        session.add(
            Evaluation(
                employee_id=member.employee_id,
                review_year=_TEST_YEAR,
                email=member.email,
                status=status,
                cycle_id=cycle.cycle_id,
                forward_commitments=[],
            )
        )
    await session.flush()

    filtered = await repository.roster_year_page(
        _TEST_YEAR, TableQuery(), statuses=["self_evaluation_completed"], page=1, page_size=10
    )

    # The regression: the total answers the FULL table query — the status
    # word included. The buggy read handed back the statusCounts' SUM here
    # (whole-roster, every word), which dwarfs the completed bucket on any
    # real database. The filtered delta must equal the word's own count.
    assert len(filtered.rows) == 1
    assert filtered.total == baseline_completed + 1
    # The distribution stays the whole-roster breakdown under the composed
    # search/dropdown narrowing only — never the status word (the pie's
    # scope). Our four probes shift exactly: one completed word, and three
    # not_started (one stored row plus two never-opened members).
    assert filtered.status_counts["self_evaluation_completed"] == baseline_completed + 1
    assert filtered.status_counts["not_started"] == baseline_not_started + 3

    whole = await repository.roster_year_page(
        _TEST_YEAR, TableQuery(), statuses=None, page=1, page_size=10_000
    )

    # Unfiltered, the sum optimization stays honest: the distribution sum
    # IS the total — the path the read takes without a status word.
    assert whole.total == sum(whole.status_counts.values())
    assert whole.status_counts["self_evaluation_completed"] == baseline_completed + 1
    assert whole.status_counts["not_started"] == baseline_not_started + 3
    assert len(whole.rows) == before.total + 4
