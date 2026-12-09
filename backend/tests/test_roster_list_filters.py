"""The roster read's list-carrier columns filter per token (pr_0017).

The SQLite-free pin: `_roster_conditions` compiled to SQL text. A token
filter must search `= ANY(string_to_array(...))` — a row holding
"Patient Portal, Claims X" answers the Project filter "Patient Portal" —
while single-value columns keep their plain equality, and the whole-cell
equality stays beside every token array so pre-template rows match too.
"""

from sqlalchemy import select
from sqlalchemy.dialects import postgresql

from app.models.employee import Employee
from app.repositories.employee_repository import _roster_conditions
from app.schemas.table_query import TableQuery


def _where_sql(**filters: str) -> str:
    query = TableQuery(**filters)
    statement = select(Employee).where(*_roster_conditions(query))
    return str(
        statement.compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )


def test_a_list_column_filter_matches_any_comma_token() -> None:
    sql = _where_sql(project="Patient Portal")
    assert "string_to_array" in sql
    # PostgreSQL renders ARRAY containment as the @> operator, not ANY().
    assert "@>" in sql
    assert "ARRAY['Patient Portal']" in sql


def test_a_list_filter_keeps_the_whole_cell_equality_beside_the_tokens() -> None:
    # `employees.project = 'Patient Portal' OR ...` — legacy rows (a single
    # value as stored, no ", "-normalization) keep matching without the
    # array round trip.
    sql = _where_sql(project="Patient Portal")
    assert "=" in sql and "OR" in sql


def test_a_single_value_column_filter_stays_plain_equality() -> None:
    sql = _where_sql(designation="Software Engineer")
    assert "string_to_array" not in sql
    assert "ANY" not in sql


def test_a_blank_filter_contributes_no_condition() -> None:
    sql = _where_sql(project="", designation="")
    assert " WHERE " not in sql
