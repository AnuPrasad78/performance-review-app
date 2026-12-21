"""The self-evaluation's supporting attachments: validation, upload, read,
download, delete.

Ownership model: a document belongs to an evaluation row, and the
evaluation row is resolved the self-evaluation use cases resolve it — the
requesting roster employee's own (employee, current cycle) pair. Downloads
add one admin bypass (the profile-card read seam) but no roster cross-read:
an employee fetching someone else's document id gets the same 404 as one
that does not exist.

The admin bypass is a per-employee read, so it carries the per-employee
scope guard (pr_0023/pr_0024): the document's evaluation names the employee
it belongs to, and a scoped admin passes only when that employee answers
their scope's token rules — the same 403 word every other per-employee
surface answers.

Immutability borrows the self-evaluation's exact envelopes: once the row
leaves _SELF_EVAL_ACTIVE the upload and delete uses are gated by the same
review_frozen 409; while the row is open past the submission deadline the
submission_deadline_passed 403 applies — the frontend already maps both.

document_out and download_headers are the shared wire mappers other
readers (the manager view's reportee attachment endpoints) import, so one
schema and one download header shape serve every reader of a document.
"""

import posixpath

from sqlalchemy.exc import IntegrityError

from app.core.auth import AuthUser, EmployeeScope, employee_in_scope
from app.core.config import Settings
from app.core.errors import AppError
from app.models.document import SupportingDocument
from app.models.evaluation import Evaluation
from app.models.review_cycle import ReviewCycle
from app.repositories.document_repository import DocumentRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.evaluation_repository import EvaluationRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.documents import SupportingDocumentList, SupportingDocumentOut
from app.services.self_evaluation import (
    _SELF_EVAL_ACTIVE,
    _open_or_create,
    _roster_employee,
    _scoped,
    deadline_passed,
    enforce_eligible,
)

#: The content-type group each allow-listed extension belongs to. An
#: upload whose extension names one group and whose content type names the
#: other (a `.pdf` arriving as `image/jpeg`) is a lie at the wire seam even
#: though each half is allow-listed on its own.
_EXTENSION_GROUPS: dict[str, str] = {
    ".pdf": "application/",
    ".doc": "application/",
    ".docx": "application/",
    ".jpg": "image/",
    ".jpeg": "image/",
    ".png": "image/",
    ".eml": "message/",
    ".msg": "application/",
}

#: The email family may also arrive as the generic octet stream — files
#: saved out of Outlook often carry no specific type — while every other
#: extension must name its real type.
_OCTET_STREAM_EXTENSIONS: frozenset[str] = frozenset({".eml", ".msg"})


def validate_upload(
    file_name: str,
    content_type: str,
    data: bytes,
    settings: Settings,
    attached_total_bytes: int = 0,
) -> None:
    """The upload seam's whole rule set: empty, the attachment ceiling, a
    plain file name, the extension and content-type vocabularies, and the
    two agreeing. The ceiling counts the whole attachment set — this file
    plus everything already attached — so a stack of individually small
    files cannot outgrow the limit. Called by the upload use case after the
    freeze/deadline guards — a closed form answers with its guard's
    envelope, not with a format lesson."""
    if len(data) == 0:
        raise AppError("The file is empty.", code="document_empty", status_code=400)
    if len(data) + attached_total_bytes > settings.documents_max_upload_bytes:
        limit_megabytes = settings.documents_max_upload_bytes // (1024 * 1024)
        raise AppError(
            f"The attachments together exceed the {limit_megabytes} MB limit.",
            code="document_too_large",
            status_code=413,
        )
    if "/" in file_name or "\\" in file_name or "\x00" in file_name:
        raise AppError(
            "Only plain file names are accepted.",
            code="document_name_invalid",
            status_code=400,
        )
    extension = _extension_of(file_name)
    if extension not in [entry.lower() for entry in settings.documents_allowed_extensions]:
        raise AppError(
            "This file type is not accepted.",
            code="document_extension_not_allowed",
            status_code=400,
        )
    if content_type == "application/octet-stream":
        if extension not in _OCTET_STREAM_EXTENSIONS:
            raise AppError(
                "The file's type does not match its name.",
                code="document_content_type_not_allowed",
                status_code=400,
            )
        return
    if extension not in _EXTENSION_GROUPS or content_type not in settings.documents_allowed_content_types:
        raise AppError(
            "This file type is not accepted.",
            code="document_content_type_not_allowed",
            status_code=400,
        )
    if _EXTENSION_GROUPS[extension] != content_type.split("/", 1)[0] + "/":
        raise AppError(
            "The file's type does not match its name.",
            code="document_content_type_not_allowed",
            status_code=400,
        )


def _extension_of(file_name: str) -> str:
    return posixpath.splitext(file_name)[1].lower()


def _guard_open(evaluation: Evaluation, cycle: ReviewCycle) -> None:
    """The write gates documents share with the answers: past the active
    pair the form is locked, while it is open the deadline still rules."""
    if evaluation.status not in _SELF_EVAL_ACTIVE:
        raise AppError(
            "Your self-evaluation was submitted and is locked.",
            code="review_frozen",
            status_code=409,
        )
    if deadline_passed(cycle):
        raise AppError(
            "The submission deadline has passed.",
            code="submission_deadline_passed",
            status_code=403,
        )


def document_out(document: SupportingDocument) -> SupportingDocumentOut:
    return SupportingDocumentOut(
        document_id=document.document_id,
        file_name=document.file_name,
        content_type=document.content_type,
        size_bytes=document.size_bytes,
        uploaded_at=document.created_at,
    )


async def _own_document(
    evaluation: Evaluation | None,
    document_id: int,
    document_repository: DocumentRepository,
) -> SupportingDocument:
    """The roster path's object-level check: the document id must hang off
    the actor's own evaluation row. A different id is the missing 404, not
    a 403 — nothing is leaked across ownership lines."""
    missing = AppError(
        "That document is not on this self-evaluation.",
        code="document_missing",
        status_code=404,
    )
    if evaluation is None:
        raise missing
    document = await document_repository.get_for_evaluation(
        evaluation.evaluation_id, document_id
    )
    if document is None:
        raise missing
    return document


async def upload_supporting_document(
    user: AuthUser,
    file_name: str,
    content_type: str,
    data: bytes,
    settings: Settings,
    *,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
) -> SupportingDocumentOut:
    cycle, evaluation = await _scoped(user, evaluation_repository, cycle_repository)
    employee = await _roster_employee(user, employee_repository)
    enforce_eligible(employee, cycle)
    evaluation = await _open_or_create(employee, cycle, evaluation, evaluation_repository)
    _guard_open(evaluation, cycle)
    attached = await document_repository.list_for_evaluation(evaluation.evaluation_id)
    validate_upload(
        file_name,
        content_type,
        data,
        settings,
        attached_total_bytes=sum(row.size_bytes for row in attached),
    )
    document = SupportingDocument(
        evaluation_id=evaluation.evaluation_id,
        file_name=file_name,
        content_type=content_type,
        size_bytes=len(data),
        file_data=data,
    )
    try:
        await document_repository.add(document)
    except IntegrityError as error:
        if getattr(error.orig, "pgcode", None) != "23505":
            raise
        raise AppError(
            "A document with this name is already attached — rename the file and try again.",
            code="document_name_conflict",
            status_code=409,
        ) from error
    return document_out(document)


async def list_supporting_documents(
    user: AuthUser,
    *,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
) -> SupportingDocumentList:
    cycle, evaluation = await _scoped(user, evaluation_repository, cycle_repository)
    rows = (
        await document_repository.list_for_evaluation(evaluation.evaluation_id)
        if evaluation is not None
        else []
    )
    return SupportingDocumentList(documents=[document_out(row) for row in rows])


async def _admin_document(
    document_id: int, document_repository: DocumentRepository
) -> SupportingDocument:
    """The admin bypass path: the profile-card download seam may read any
    evaluation's attachments. Same not-found envelope, no existence
    distinction the actor could exploit."""
    missing = AppError(
        "That document is not on this self-evaluation.",
        code="document_missing",
        status_code=404,
    )
    document = await document_repository.get_by_id(document_id)
    if document is None:
        raise missing
    return document


async def _assert_admin_document_in_scope(
    document: SupportingDocument,
    scope: EmployeeScope | None,
    *,
    evaluation_repository: EvaluationRepository,
    employee_repository: EmployeeRepository,
) -> None:
    """The bypass path's scope guard: the document's evaluation names the
    employee it belongs to, and a scoped admin passes only when that
    employee answers the scope's token rules — the one 403 word every other
    per-employee read answers. An employee row the roster no longer holds
    matches nothing, so it refuses too."""
    if scope is None or scope.is_unscoped:
        return
    evaluation = await evaluation_repository.get(document.evaluation_id)
    employee = (
        await employee_repository.get(evaluation.employee_id)
        if evaluation is not None
        else None
    )
    if employee is None or not employee_in_scope(employee, scope):
        raise AppError(
            "This employee is outside your data scope.",
            code="employee_out_of_scope",
            status_code=403,
        )


async def read_supporting_content(
    document_id: int,
    user: AuthUser,
    *,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
    admin_bypass: bool,
    scope: EmployeeScope | None = None,
) -> tuple[str, str, bytes]:
    _cycle, evaluation = await _scoped(user, evaluation_repository, cycle_repository)
    document = None
    if evaluation is not None:
        document = await document_repository.get_for_evaluation(
            evaluation.evaluation_id, document_id
        )
    if document is None and not admin_bypass:
        raise AppError(
            "That document is not on this self-evaluation.",
            code="document_missing",
            status_code=404,
        )
    if document is None:
        document = await _admin_document(document_id, document_repository)
        await _assert_admin_document_in_scope(
            document,
            scope,
            evaluation_repository=evaluation_repository,
            employee_repository=employee_repository,
        )
    data = await document_repository.load_data(document)
    return download_headers(document, data)


def download_headers(
    document: SupportingDocument, data: bytes
) -> tuple[str, str, bytes]:
    """The headers the binary route serves: the stored content type and an
    attachment disposition with header-injection characters flattened."""
    safe_name = document.file_name.replace("\\", "_").replace("/", "_").replace('"', "_")
    return document.content_type, f'attachment; filename="{safe_name}"', data


async def delete_supporting_document(
    document_id: int,
    user: AuthUser,
    *,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    document_repository: DocumentRepository,
) -> None:
    cycle, evaluation = await _scoped(user, evaluation_repository, cycle_repository)
    document = await _own_document(evaluation, document_id, document_repository)
    _guard_open(evaluation, cycle)
    await document_repository.delete(document)
