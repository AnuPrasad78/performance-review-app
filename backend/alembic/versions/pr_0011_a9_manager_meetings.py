"""A9: meetings — the Manager View's review-discussion schedule.

One table, one silent assumption retired: nothing previously persisted a
scheduled discussion, so this creates the table out of whole cloth. Both
parties are employee-row FKs (RESTRICT — a meeting is not deleted because a
roster row disappears) and each carries a display-name snapshot so the
schedule view renders the names captured at scheduling time. The mode
column reuses the evaluations meeting_preference vocabulary; status starts
every row SCHEDULED and only ever moves to CANCELLED (rescheduling is
cancel + create). Instant pairs of starts_at/ends_at carry their timezone,
so the conflict comparison in services/meeting_service is UTC arithmetic
whenever it runs.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0011_a9_manager_meetings"
down_revision = "fe4418f2117c"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "meetings",
        sa.Column("meeting_id", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column("manager_id", sa.String(50), sa.ForeignKey(
            "employees.employee_id",
            name="meetings_manager_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ), nullable=False),
        sa.Column("employee_id", sa.String(50), sa.ForeignKey(
            "employees.employee_id",
            name="meetings_employee_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ), nullable=False),
        sa.Column("manager_name", sa.String(150), nullable=False),
        sa.Column("employee_name", sa.String(150), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("mode", sa.String(20), nullable=False, server_default="ONLINE"),
        sa.Column("title", sa.String(150), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("status", sa.String(40), nullable=False, server_default="SCHEDULED"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("starts_at < ends_at", name="meetings_window_order_check"),
        sa.CheckConstraint("mode IN ('ONLINE', 'IN_PERSON')", name="meetings_mode_check"),
        sa.CheckConstraint("status IN ('SCHEDULED', 'CANCELLED')", name="meetings_status_check"),
    )
    op.create_index(
        "idx_meetings_manager_starts", "meetings", ["manager_id", "starts_at"]
    )
    op.create_index(
        "idx_meetings_employee_starts", "meetings", ["employee_id", "starts_at"]
    )


def downgrade() -> None:
    op.drop_index("idx_meetings_employee_starts", table_name="meetings")
    op.drop_index("idx_meetings_manager_starts", table_name="meetings")
    op.drop_table("meetings")
