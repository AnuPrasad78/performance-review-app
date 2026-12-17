"""Session/auth contracts for the stub-identity phase.

The login surface is deliberately minimal: one email in, one identity out.
When SSO joins, the same SessionOut remains the wire contract and only the
way `role`/verification are produced changes (IdP claims, not the roster).
`role` mirrors the frontend's AuthRole spelling so its switch statement and
this contract stay letter-identical. Since pr_0020 the console has two
personas — the env master admins and the admin_accounts-managed admins —
and `master_admin` is the wire spelling of the former.

`access_level` (pr_0022) rides along for the console personas only — the
Users-surface ladder the master admin set on their row ("view_only" /
"edit" / "full") — so the browser can hide what the backend would refuse.
The scope words (pr_0023/pr_0024) ride the same way — business_unit,
business_partner and delivery_head, the data scope the master set on the
admin's row. Employees carry them all as null; the keys say nothing about
them. An unscoped admin's words are null too — over the wire, absent
means "no constraint on that dimension".
"""

from typing import Literal

from app.schemas.base import ApiModel


class SessionRequest(ApiModel):
    email: str
    # Checked only where a provision password is configured; the dev
    # email-only regime ignores it (app/services/sign_in.py).
    password: str = ""


class SessionOut(ApiModel):
    employee_id: str
    name: str
    email: str
    role: Literal["master_admin", "admin", "employee"]
    #: Only meaningful for the console personas; null for employees.
    access_level: Literal["view_only", "edit", "full"] | None = None
    #: pr_0023/pr_0024 — only meaningful for the console personas; null
    #: for employees AND for unscoped admins (absent on the wire = no
    #: constraint on that dimension).
    business_unit: str | None = None
    business_partner: str | None = None
    delivery_head: str | None = None
    #: pr_0030 — whether the persona may download employees' evaluation
    #: forms (the review status page's bulk ZIP and the profile card's
    #: PDF); only meaningful for the console personas, null for employees.
    can_download_reviews: bool | None = None
