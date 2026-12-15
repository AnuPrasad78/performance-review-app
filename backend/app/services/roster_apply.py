"""Committing an admin-reviewed roster upload.

The apply contract is exact: everything the admin saw in the preview and
confirmed arrives in one payload — inserts for the rows nobody had stored yet,
updates for the collisions the admin chose to overwrite (kept rows simply
stay out). Rows match stored employees by email identity, case-insensitive;
the upload may also move an updated row's employee_id — the CSV value becomes
the record's new PK, and evaluations follow through the FK's ON UPDATE
CASCADE. One call = one unit of work; a payload writing one more row than was
previewed is refused instead of applied half-and-half.

The scope filter (pr_0023) is the second gate over the same payload: a
scoped admin's confirm only writes rows whose cells answer their scope's
token rules — everything else is counted in the report's
out_of_scope_count, never written. The preview already filtered (the diff
sets aside out-of-scope rows), so in the honest flow nothing lands here;
this filter exists so the payload alone can never exceed the preview's
scope. A payload that is entirely out of scope writes nothing and reports
the set-aside count — no empty flush, no mirror resync.

Rewritten rows end with the evaluations' email mirror re-synced to the new
roster values (evaluation_repository.sync_emails) — the display column is
derived data, and every write path that moves its source re-derives before
the unit of work closes.
"""

from sqlalchemy.exc import IntegrityError

from app.core.auth import EmployeeScope, changes_scoped_dimensions, employee_in_scope
from app.core.errors import AppError
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.evaluation_repository import EvaluationRepository
from app.schemas.employee import (
    RosterApplyPayload,
    RosterApplyReport,
    RosterConflictEmails,
)
from app.services.roster_mapping import to_employee


class RosterInsertConflict(AppError):
    """A payload marks an email as new, but the table already holds it —
    a race between two admins importing the same file."""

    def __init__(self, emails: list[str]) -> None:
        displayed = ", ".join(repr(email) for email in emails[:5])
        super().__init__(
            f"cannot insert: these emails already exist ({displayed}"
            f"{'…' if len(emails) > 5 else ''}).",
            code="roster_insert_conflict",
            status_code=409,
            payload=RosterConflictEmails(emails=emails),
        )


class RosterUpdateMissing(AppError):
    """A payload marks an email as updatable, but no row carries it — deleted
    between the preview and the confirm."""

    def __init__(self, emails: list[str]) -> None:
        displayed = ", ".join(repr(email) for email in emails[:5])
        super().__init__(
            f"cannot update: these emails no longer exist ({displayed}"
            f"{'…' if len(emails) > 5 else ''}).",
            code="roster_update_missing",
            status_code=409,
            payload=RosterConflictEmails(emails=emails),
        )


async def apply_roster(
    payload: RosterApplyPayload,
    repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    scope: EmployeeScope | None = None,
) -> RosterApplyReport:
    inserts = payload.inserts
    updates = payload.updates
    out_of_scope = 0
    if scope is not None and not scope.is_unscoped:
        inserts = [row for row in payload.inserts if employee_in_scope(row, scope)]
        updates = [row for row in payload.updates if employee_in_scope(row, scope)]
        out_of_scope = (
            len(payload.inserts) - len(inserts) + len(payload.updates) - len(updates)
        )
    if not inserts and not updates:
        return RosterApplyReport(
            imported_count=0, updated_count=0, out_of_scope_count=out_of_scope
        )

    # The wire payload's emails arrive as typed, the stored side is keyed
    # lower-cased: every identity read below compares after lowering.
    stored = await repository.get_many_by_email(
        [row.email for row in inserts + updates if row.email]
    )
    # The fence-post lock, the apply-side mirror of the preview's rule: an
    # update row that would move a pinned dimension is set aside unapplied,
    # so a hand-built payload can never move the boundary either way —
    # neither pushing an in-scope row out nor pulling an out-of-scope row
    # in by re-writing its cell to the scope's own word.
    boundary_changed = 0
    if scope is not None and not scope.is_unscoped:
        keep_updates = []
        for row in updates:
            stored_row = stored.get(row.email.lower())
            if stored_row is not None and changes_scoped_dimensions(row, stored_row, scope):
                boundary_changed += 1
                continue
            keep_updates.append(row)
        updates = keep_updates
    if not inserts and not updates:
        return RosterApplyReport(
            imported_count=0,
            updated_count=0,
            out_of_scope_count=out_of_scope,
            boundary_changed_count=boundary_changed,
        )
    insert_emails = [row.email.lower() for row in inserts]
    update_emails = [row.email.lower() for row in updates]
    if colliding := [email for email in insert_emails if email in stored]:
        raise RosterInsertConflict(colliding)
    if vanished := [email for email in update_emails if email not in stored]:
        raise RosterUpdateMissing(vanished)

    try:
        await repository.insert_many([to_employee(row) for row in inserts])
    except IntegrityError as error:
        # The email backstop cannot see every collision: an insert row whose
        # employee_id is already the primary key of another row (a new email
        # reusing a taken ID) passes the identity checks and dies at the
        # flush. Translate it into the roster envelope — a duplicate
        # identity is a client mistake, never a 500.
        raise AppError(
            "One or more employee IDs in this file already exist — "
            "employee IDs must be unique across the roster.",
            code="roster_insert_id_conflict",
            status_code=409,
        ) from error
    # update_many flushes, so the PK cascade on evaluations has run: the
    # mirror resync keys on the written (possibly moved) IDs.
    try:
        updated = await repository.update_many(
            [
                (stored[row.email.lower()].employee_id, to_employee(row))
                for row in updates
            ]
        )
    except IntegrityError as error:
        # The update path can also die at the flush: a confirm payload that
        # moves an employee_id onto a taken primary key (another stored row,
        # a same-batch insert, or a duplicate among the updates) passes the
        # identity checks — rows are matched by the ID they currently
        # carry, not the one they are moving to. Same envelope family as
        # the insert path above; a duplicate identity is a client mistake,
        # never a 500.
        raise AppError(
            "Cannot apply this file: an employee ID it moves already "
            "belongs to another employee.",
            code="roster_update_id_conflict",
            status_code=409,
        ) from error
    await evaluation_repository.sync_emails(sorted(updated))
    return RosterApplyReport(
        imported_count=len(inserts),
        updated_count=len(updates),
        out_of_scope_count=out_of_scope,
        boundary_changed_count=boundary_changed,
    )
