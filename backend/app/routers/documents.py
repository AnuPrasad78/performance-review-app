"""Employee-facing supporting-document endpoints plus the admin download.

Employee routes authenticate through get_roster_user, the admin route
through the admin gate (which get_employee_scope stacks on top). Routers
stay thin by rule: the bytes are transport only — every rule (size, type,
immutability, ownership) lives in the service.

The admin download is a per-employee read, so it carries the acting admin's
data scope (pr_0023): the service guard answers employee_out_of_scope when
the document's employee answers no token of the admin's business-unit
scope.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, File, Response, UploadFile, status

from app.core.auth import (
    AuthUser,
    EmployeeScope,
    get_admin_user,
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
from app.schemas.documents import SupportingDocumentList, SupportingDocumentOut
from app.services.supporting_documents import (
    delete_supporting_document,
    list_supporting_documents,
    read_supporting_content,
    upload_supporting_document,
)

router = APIRouter(tags=["supporting-documents"])


@router.get("/evaluations/me/documents", response_model=SupportingDocumentList)
async def list_my_documents(
    user: Annotated[AuthUser, Depends(get_roster_user)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    document_repository: Annotated[DocumentRepository, Depends(get_document_repository)],
) -> SupportingDocumentList:
    return await list_supporting_documents(
        user,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )


@router.post(
    "/evaluations/me/documents",
    response_model=SupportingDocumentOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_my_document(
    file: Annotated[UploadFile, File()],
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    document_repository: Annotated[DocumentRepository, Depends(get_document_repository)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SupportingDocumentOut:
    data = await file.read()
    return await upload_supporting_document(
        user,
        file.filename or "",
        file.content_type or "application/octet-stream",
        data,
        settings,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )


@router.delete("/evaluations/me/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_my_document(
    document_id: int,
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    document_repository: Annotated[DocumentRepository, Depends(get_document_repository)],
) -> None:
    await delete_supporting_document(
        document_id,
        user,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
    )


@router.get("/evaluations/me/documents/{document_id}/content")
async def download_my_document(
    document_id: int,
    user: Annotated[AuthUser, Depends(get_roster_user)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    document_repository: Annotated[DocumentRepository, Depends(get_document_repository)],
) -> Response:
    media_type, disposition, data = await read_supporting_content(
        document_id,
        user,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
        admin_bypass=False,
    )
    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": disposition},
    )


@router.get("/evaluations/{employee_id}/documents/{document_id}/content")
async def download_employee_document(
    employee_id: str,
    document_id: int,
    admin: Annotated[AuthUser, Depends(get_admin_user)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    employee_repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[EvaluationRepository, Depends(get_evaluation_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    document_repository: Annotated[DocumentRepository, Depends(get_document_repository)],
) -> Response:
    """The admin profile card's attachment download — role-gated core/auth;
    the bypass flag is the reason this route exists beside the me-route. The
    scope guard rides along: a scoped admin may only bypass into their own
    scope's employees."""
    media_type, disposition, data = await read_supporting_content(
        document_id,
        admin,
        employee_repository=employee_repository,
        evaluation_repository=evaluation_repository,
        cycle_repository=cycle_repository,
        document_repository=document_repository,
        admin_bypass=True,
        scope=scope,
    )
    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": disposition},
    )
