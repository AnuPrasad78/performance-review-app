"""admin_accounts.can_download_reviews — the review-document download
permission (pr_0030).

One boolean per admin: whether the admin may download employees'
evaluation forms — the review status page's "Download submitted reviews"
bulk ZIP and the profile card's per-employee PDF. The master admin sets
it in the create-admin dialog's dropdown (and can flip it later through
the same surface's access dialog), and the export routes refuse the
admin whose row answers false.

True is the server default, so every pre-existing admin keeps the
capability the day the column lands — a permission added must not
silently take a working admin's downloads away — and a bare create
behaves exactly as before. Masters are never constrained by it: the env
allow-list outranks the table, the same rule the scope words follow.
"""

import sqlalchemy as sa

from alembic import op

revision = "pr_0030_download_permission"
down_revision = "pr_0029_edit_history"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "admin_accounts",
        sa.Column(
            "can_download_reviews",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )


def downgrade() -> None:
    op.drop_column("admin_accounts", "can_download_reviews")
