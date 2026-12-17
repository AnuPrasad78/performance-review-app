"""Wire contracts for the master admin's management of admin accounts.

The merged view carries a `source` so the page can render the two role
carriers honestly: "config" rows (the env master list) are shown read-only
— no id, no actions, configuration is untouchable from the app — while
"database" rows carry the id the deactivate/reactivate routes address.

`access_level` (pr_0022) is the Users-surface capability word the master
chooses: view_only < edit < full.

The scope words (pr_0023/pr_0024) — business_unit, business_partner,
delivery_head — are the admin's data scope the master chooses: the
dimensions every employee-data surface narrows to (AND-composed), or None
for "no constraint on that dimension" — the unscoped admin, the
create-time default and every config row's state.
"""

import datetime
from typing import Literal

from app.schemas.base import ApiModel

AccessLevel = Literal["view_only", "edit", "full"]


class AdminUserOut(ApiModel):
    email: str
    display_name: str | None = None
    source: Literal["database", "config"]
    status: Literal["ACTIVE", "INACTIVE"]
    access_level: AccessLevel
    #: pr_0023/pr_0024 — None = no constraint on that dimension (unscoped;
    #: every config row).
    business_unit: str | None = None
    business_partner: str | None = None
    delivery_head: str | None = None
    #: pr_0030 — whether the admin may download employees' evaluation forms
    #: (the review status page's bulk ZIP and the profile card's PDF).
    #: Masters are full by definition; every config row reads true.
    can_download_reviews: bool = True
    #: None for config rows — configuration has no creator the app knows.
    created_by: str | None = None
    created_at: datetime.datetime | None = None
    deactivated_at: datetime.datetime | None = None
    deactivated_by: str | None = None
    #: None for config rows — the action routes address table rows by id.
    admin_account_id: int | None = None


class AdminUserList(ApiModel):
    admins: list[AdminUserOut]


class AdminUserCreateRequest(ApiModel):
    email: str
    #: The Users-surface capability the new admin starts with; full is the
    #: create-time default, so a bare create behaves exactly as before.
    access_level: AccessLevel = "full"
    #: The new admin's data scope; absent (None) = no constraint on that
    #: dimension.
    business_unit: str | None = None
    business_partner: str | None = None
    delivery_head: str | None = None
    #: pr_0030 — whether the new admin may download employees' evaluation
    #: forms; true is the create-time default, so a bare create behaves
    #: exactly as before.
    can_download_reviews: bool = True


class AdminUserAccessRequest(ApiModel):
    access_level: AccessLevel
    #: pr_0030 — the download permission rides the same dialog: the master
    #: flips it alongside the ladder word, one request records both.
    can_download_reviews: bool = True


class AdminUserScopeRequest(ApiModel):
    #: The admin's whole scope, full-replace like the access ladder: the
    #: Change-scope dialog submits all three dimensions, and absent
    #: (None) = no constraint on that dimension. There is no "leave this
    #: one alone" field — the payload IS the scope, so the ledger always
    #: records the complete set the master chose.
    business_unit: str | None = None
    business_partner: str | None = None
    delivery_head: str | None = None
