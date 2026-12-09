"""Manager delegations — coverage a reporting manager hands to a peer.

One row is one grant (whole team when employee_ids is NULL, named
employees otherwise); a re-assignment supersedes the manager's ACTIVE
rows, so the newest grant is the configuration. Window columns are the
temporal gate the resolver reads; ENDED rows remain as the audit trail.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0017_manager_delegations"
down_revision = "pr_0016_prior_manager_review"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "manager_delegations",
        sa.Column(
            "delegation_id",
            sa.BigInteger(),
            sa.Identity(always=True),
            primary_key=True,
        ),
        sa.Column("delegating_manager_id", sa.String(50), nullable=False),
        sa.Column("delegate_id", sa.String(50), nullable=False),
        sa.Column("employee_ids", sa.ARRAY(sa.String(50)), nullable=True),
        sa.Column("cycle_id", sa.BigInteger(), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=True),
        sa.Column("ends_on", sa.Date(), nullable=True),
        sa.Column("assigned_by", sa.String(10), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=True,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "delegate_id <> delegating_manager_id",
            name="delegations_distinct_pair_check",
        ),
        sa.CheckConstraint(
            "assigned_by IN ('MANAGER', 'HR', 'ADMIN')",
            name="delegations_assigned_by_check",
        ),
        sa.CheckConstraint(
            "status IN ('ACTIVE', 'ENDED')",
            name="delegations_status_check",
        ),
        sa.ForeignKeyConstraint(
            ["delegating_manager_id"],
            ["employees.employee_id"],
            name="delegations_delegating_manager_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["delegate_id"],
            ["employees.employee_id"],
            name="delegations_delegate_id_fkey",
            ondelete="RESTRICT",
            onupdate="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["cycle_id"],
            ["review_cycles.cycle_id"],
            name="delegations_cycle_id_fkey",
            ondelete="RESTRICT",
        ),
    )
    op.create_index(
        "idx_delegations_delegate", "manager_delegations", ["delegate_id"]
    )
    op.create_index(
        "idx_delegations_delegating",
        "manager_delegations",
        ["delegating_manager_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "idx_delegations_delegating", table_name="manager_delegations"
    )
    op.drop_index("idx_delegations_delegate", table_name="manager_delegations")
    op.drop_table("manager_delegations")
