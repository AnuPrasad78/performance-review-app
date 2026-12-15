"""The roster read's list-carrier columns filter per token (pr_0017).

The SQLite-free pin: `_roster_conditions` compiled to SQL text. A token
filter must match any comma-separated token of the cell, every token
trimmed (`regexp_split_to_array(trim(cell), '\\s*,\\s*')`) — a row holding
"Patient Portal, Claims X" answers the Project filter "Patient Portal",
and a sloppily written "A,B" cell reads the same to the filter as to the
facets read that offered the option — while single-value columns keep
their plain equality. The trimmed whole cell is itself one token, so
pre-template rows match without a separate OR branch.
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
    assert "regexp_split_to_array" in sql
    # PostgreSQL renders ARRAY containment as the @> operator, not ANY().
    assert "@>" in sql
    assert "ARRAY['Patient Portal']" in sql


def test_a_list_filter_splits_the_trimmed_cell_so_both_sides_agree() -> None:
    # The whole (trimmed) cell counts as one token: legacy rows written
    # before the importer's ", " normalization keep matching, the trim
    # keeps a sloppily spaced cell's tokens clean, and there is no
    # separate OR branch to fall out of — one rule serves both sides.
    sql = _where_sql(project="Patient Portal")
    assert "trim(employees.project)" in sql


def test_a_single_value_column_filter_stays_plain_equality() -> None:
    sql = _where_sql(designation="Software Engineer")
    assert "string_to_array" not in sql
    assert "ANY" not in sql


def test_a_blank_filter_contributes_no_condition() -> None:
    sql = _where_sql(project="", designation="")
    assert " WHERE " not in sql
