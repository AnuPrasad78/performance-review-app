"""A9: goal_submission_deadline — the day forward commitments lock.

The employee's forward-commitments section (the 2027 goal-setting input)
stays editable even after their own submission, but only until the goal
submission deadline arrives — a date of its own, chosen by the admin
somewhere on or after the submission deadline's day and on or before the
manager review end. It deliberately does not derive from the manager window:
goal setting closes when the admin says so.

Existing rows carry the goal deadline forward at their manager review end,
which is exactly the behavior the previous release had (commitments locked
at the manager window's close), so no employee's edit window moves.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0011_a9_goal_deadline"
down_revision = "fe4418f2117c"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "review_cycles",
        sa.Column("goal_submission_deadline", sa.Date(), nullable=True),
    )
    # The carry: the old close (manager window end) is the new goal deadline.
    op.execute(
        "UPDATE review_cycles SET goal_submission_deadline = manager_review_end"
    )
    op.alter_column(
        "review_cycles",
        "goal_submission_deadline",
        existing_type=sa.Date(),
        nullable=False,
    )
    op.create_check_constraint(
        "review_cycles_goal_deadline_order_check",
        "review_cycles",
        "(submission_deadline AT TIME ZONE 'UTC')::date <= goal_submission_deadline",
    )
    op.create_check_constraint(
        "review_cycles_goal_setting_close_check",
        "review_cycles",
        "goal_submission_deadline <= manager_review_end",
    )


def downgrade() -> None:
    op.drop_constraint(
        "review_cycles_goal_setting_close_check", "review_cycles", type_="check"
    )
    op.drop_constraint(
        "review_cycles_goal_deadline_order_check", "review_cycles", type_="check"
    )
    op.drop_column("review_cycles", "goal_submission_deadline")
