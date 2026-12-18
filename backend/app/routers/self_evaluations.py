"""Employee-facing self-evaluation endpoints plus the admin status board.

Employee routes authenticate through get_roster_user; the board route stacks
get_admin_user on top (role gate in core/auth.py). Routers stay thin by rule:
the use cases — read, partial save, submit, board — live in the service.

Data scope (pr_0023/pr_0024): the composed board reads (the list and its
three exports) carry the acting admin's EmployeeScope inside the composed
query — get_employee_scope resolves the record and the routes write its
set dimensions into the matching query fields with dataclasses.replace, so
the joint WHERE narrows exactly as if the admin had filtered by their own
scope. The per-employee
reads (the profile card's form status and document) carry the scope
explicitly and answer the one 403 word (employee_out_of_scope) when the
target employee answers no token of it.

The review-document download permission (pr_0030): the bulk export reads
(the count and the document list) and the per-employee document read stack
get_download_reviews_access — the admin whose row carries the permission
off answers the one 403 word (download_reviews_forbidden); masters pass
untouched. The board reads and the status CSV export stay ungated — the
permission covers the evaluation forms, not the board's own views.
"""

from dataclasses import replace
from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.core.auth import (
    AuthUser,
    EmployeeScope,
    get_download_reviews_access,
    get_employee_scope,
    get_roster_user,
)
from app.core.config import Settings, get_settings
from app.repositories.document_repository import (
    DocumentRepository,
    get_document_repository,
)
from app.repositories.employee_repository import EmployeeRepository, get_employee_repository
from app.repositories.evaluation_repository import (
    EvaluationRepository,
    get_evaluation_repository,
)
from app.repositories.review_cycle_repository import (
    ReviewCycleRepository,
    get_review_cycle_repository,
)
from app.schemas.paging import Paging, paging
from app.schemas.self_evaluation import (
    CompletedReviewCount,
    FormStatusOut,
    ReviewDocumentList,
    ReviewStatusList,
    SelfEvaluationOut,
    SelfEvaluationPatch,
    SelfEvaluationSubmit,
)
from app.schemas.notifications import ReminderRecipientIds
from app.schemas.table_query import TableQuery, board_query, roster_query
from app.services.evaluation_export import completed_count, completed_documents, employee_document
from app.services.notify import reminder_recipient_ids
from app.services.review_status_export import review_status_csv
from app.services.self_evaluation import (
    current_self_evaluation,
    employee_form_status,
    list_review_statuses,
    save_self_evaluation,
    submit_self_evaluation,
)

router = APIRouter(tags=["self-evaluations"])


def _scoped_query(query: TableQuery, scope: EmployeeScope) -> TableQuery:
    """The composed query with the acting admin's data scope written in:
    each set dimension replaces the same-named filter field — the scope
    wins over a conflicting same-dimension filter, never the reverse. An
    unscoped record leaves the query untouched — letter-identical to every
    pre-pr_0023 request. Kept in step with the employees router's copy."""
    if scope.is_unscoped:
        return query
    return replace(
        query,
        business_unit=(
            scope.business_unit
            if scope.business_unit is not None
            else query.business_unit
        ),
        business_partner=(
            scope.business_partner
            if scope.business_partner is not None
            else query.business_partner
        ),
        delivery_head=(
            scope.delivery_head
            if scope.delivery_head is not None
            else query.delivery_head
        ),
    )


@router.get("/evaluations", response_model=ReviewStatusList)
async def list_review_form_statuses(
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    bounds: Annotated[Paging, Depends(paging)],
    query: Annotated[TableQuery, Depends(board_query)],
) -> ReviewStatusList:
    return await list_review_statuses(
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        paging=bounds,
        query=_scoped_query(query, scope),
    )


@router.get("/evaluations/reminder-recipients", response_model=ReminderRecipientIds)
async def list_reminder_recipient_ids(
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    query: Annotated[TableQuery, Depends(board_query)],
) -> ReminderRecipientIds:
    """The Notify page's "select all matching": the ids of every employee the
    board's filters match who would get a reminder (open form, active),
    within the acting admin's scope — no paging."""
    return await reminder_recipient_ids(
        _scoped_query(query, scope),
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
    )


@router.get("/evaluations/export/status")
async def export_review_status_csv(
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    query: Annotated[TableQuery, Depends(board_query)],
) -> Response:
    """The board's Download CSV: every employee row the composed board query
    matches (no paging) — roster columns plus form status and submitted
    date, in the board's order."""
    content = await review_status_csv(
        employee_repository, cycle_repository, _scoped_query(query, scope)
    )
    return Response(
        content=content,
        media_type="application/csv;charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="review-status.csv"'},
    )


@router.get("/evaluations/export/count", response_model=CompletedReviewCount)
async def count_completed_reviews(
    _download: Annotated[AuthUser, Depends(get_download_reviews_access)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    query: Annotated[TableQuery, Depends(roster_query)],
) -> CompletedReviewCount:
    """The completed-reviews bell the bulk download button announces: how
    many reviews the composed roster query would download — completed
    bucket only, the query's own status word plays no part."""
    return await completed_count(
        employee_repository, cycle_repository, _scoped_query(query, scope)
    )


@router.get("/evaluations/export", response_model=ReviewDocumentList)
async def export_completed_reviews(
    _download: Annotated[AuthUser, Depends(get_download_reviews_access)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    query: Annotated[TableQuery, Depends(board_query)],
) -> ReviewDocumentList:
    """Every completed self-evaluation document the composed roster query
    matches (no paging) — the bulk ZIP's payload, rendered as the same wire
    the /evaluations/me read serves so one client parser covers all."""
    return await completed_documents(
        employee_repository, cycle_repository, _scoped_query(query, scope)
    )


@router.get("/evaluations/me", response_model=SelfEvaluationOut)
async def read_my_evaluation(
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
) -> SelfEvaluationOut:
    return await current_self_evaluation(
        user,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
    )


@router.patch("/evaluations/me", response_model=SelfEvaluationOut)
async def save_my_evaluation(
    patch: SelfEvaluationPatch,
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
) -> SelfEvaluationOut:
    return await save_self_evaluation(
        user,
        patch,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
    )


@router.post("/evaluations/me/submit", response_model=SelfEvaluationOut)
async def submit_my_evaluation(
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    settings: Annotated[Settings, Depends(get_settings)],
    document_repository: Annotated["DocumentRepository", Depends(get_document_repository)],
    payload: SelfEvaluationSubmit | None = None,
) -> SelfEvaluationOut:
    return await submit_self_evaluation(
        user,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        settings=settings,
        document_repository=document_repository,
        client_timezone=payload.client_timezone if payload else None,
    )


@router.get("/evaluations/{employee_id}/status", response_model=FormStatusOut)
async def read_employee_form_status(
    employee_id: str,
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
) -> FormStatusOut:
    """The profile card's form-status probe — completed or pending, served
    with 200 in both cases so the card's check never reads an HTTP error."""
    return await employee_form_status(
        employee_id,
        scope=scope,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        evaluation_repository=evaluation_repository,
    )


@router.get("/evaluations/{employee_id}", response_model=SelfEvaluationOut)
async def read_employee_evaluation(
    employee_id: str,
    _download: Annotated[AuthUser, Depends(get_download_reviews_access)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
) -> SelfEvaluationOut:
    """One employee's review document for the admin profile card's download;
    a review still in the employee's hands is a 409 — the exact word the
    profile card hides its download button on."""
    return await employee_document(
        employee_id,
        scope=scope,
        employee_repository=employee_repository,
        cycle_repository=cycle_repository,
        evaluation_repository=evaluation_repository,
    )
