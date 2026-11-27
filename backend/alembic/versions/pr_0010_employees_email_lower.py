"""Index employees by lower(email): the sign-in and per-request identity read.

EmployeeRepository.get_by_email matches func.lower(Employee.email) on every
authenticated request (core/auth.get_current_user). The existing unique
constraint indexes the column as stored, so that predicate was a sequential
scan of the roster on every API call; under load it was the one query every
endpoint shared. Non-unique on purpose: this is expand-only and must not fail
on a roster that already holds two addresses differing only by case.

A plain (transactional) build: the roster is thousands of rows, so the
SHARE lock lasts milliseconds and env.py's lock_timeout still bounds the wait.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0010_employees_email_lower"
down_revision = "pr_0009_a7_joining_eligibility"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "idx_employees_email_lower", "employees", [sa.text("lower(email::text)")]
    )


def downgrade() -> None:
    op.drop_index("idx_employees_email_lower", table_name="employees")
