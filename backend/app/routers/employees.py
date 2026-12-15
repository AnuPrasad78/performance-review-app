"""Employee roster endpoints.

/import parses and validates a CSV, then reports what would change against the
stored table; /import/apply commits the admin-reviewed decision. The list
endpoint serves the admin Users table with the shared table query (search,
filters, sort, and the board's form-status noun), /employees/export streams
the matched rows as the roster CSV, and /employees/facets serves the filter
dropdowns' option lists. Every route here reads or rewrites the whole
roster, so all of them sit behind the admin role gate.

Capability gates (pr_0022): the writes are not free for every admin. The
single-row PATCH demands more than view_only (get_edit_users_access); the
CSV import's analyze and apply demand the ladder's top level
(get_upload_users_access — a bulk write is worth more than any single
edit). The reads — list, export, facets — stay open to every admin.

Data scope (pr_0023/pr_0024): the acting admin's EmployeeScope rides the
composed query itself — get_employee_scope resolves the record, and the
read routes write its set dimensions into the matching TableQuery fields
with dataclasses.replace, so the joint WHERE (count and slice alike)
narrows exactly as if the admin had filtered by their own scope. The
facets read and the per-employee PATCH carry the scope explicitly; the
CSV's analyze and apply set aside rows outside the scope and report how
many.

The upload and the apply also write the master admin's activity ledger
(services/admin_activity) — the analyzed row carries the exact uploaded
bytes for the master's download, the applied row the change counts. The
record shares this request's transaction, so a failed apply leaves no
ledger row behind.
"""

from dataclasses import replace
from typing import Annotated

from fastapi import APIRouter, Depends, File, Response, UploadFile

from app.core.auth import (
    AuthUser,
    EmployeeScope,
    get_edit_users_access,
    get_employee_scope,
    get_upload_users_access,
)
from app.core.config import Settings, get_settings
from app.models.admin_activity import (
    ACTION_ROSTER_CSV_ANALYZED,
    ACTION_ROSTER_IMPORT_APPLIED,
    ACTION_USER_EDITED,
)
from app.repositories.admin_activity_repository import (
    AdminActivityRepository,
    get_admin_activity_repository,
)
from app.repositories.employee_repository import (
    EmployeeRepository,
    get_employee_repository,
)
from app.repositories.evaluation_repository import (
    EvaluationRepository,
    get_evaluation_repository,
)
from app.repositories.review_cycle_repository import (
    ReviewCycleRepository,
    get_review_cycle_repository,
)
from app.schemas.employee import (
    EmployeeList,
    EmployeePatch,
    RosterApplyPayload,
    RosterApplyReport,
    RosterEmployeeOut,
    RosterFacets,
    RosterImportReport,
)
from app.schemas.paging import Paging, paging
from app.schemas.table_query import TableQuery, roster_query
from app.services.admin_activity import csv_attachment, record
from app.services.roster_apply import apply_roster
from app.services.roster_diff import diff_roster
from app.services.roster_import import parse_roster_csv
from app.services.roster_mapping import to_row
from app.services.roster_read import employees_page, employees_to_export
from app.services.roster_status import patch_employee

router = APIRouter(tags=["employees"])


def _scoped_query(query: TableQuery, scope: EmployeeScope) -> TableQuery:
    """The composed query with the acting admin's data scope written in:
    each set dimension replaces the same-named filter field, so the joint
    WHERE narrows exactly as if the admin had filtered by their own scope.
    An unscoped scope (all dimensions None) leaves the query untouched —
    the unscoped read is letter-identical to every pre-pr_0023 request.

    The scope wins over a same-dimension filter the admin chose themselves:
    a scoped admin's conflicting filter is ignored, never widened past
    their boundary — their view can only ever be the intersection the
    master assigned, and a filter inside it behaves like before."""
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


@router.post("/employees/import", response_model=RosterImportReport)
async def analyze_roster_import(
    file: Annotated[UploadFile, File()],
    uploader: Annotated[AuthUser, Depends(get_upload_users_access)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
    settings: Annotated[Settings, Depends(get_settings)],
) -> RosterImportReport:
    # Transport bytes only — decoding, validation and shaping live in the service.
    data = await file.read()
    report = await diff_roster(parse_roster_csv(data), repository, scope=scope)

    csv = csv_attachment(file.filename, data, settings=settings)
    detail: dict = {
        "filename": file.filename,
        "imported": report.imported_count,
        "duplicatesSkipped": report.duplicates_skipped,
        "conflicts": len(report.conflicts),
        "outOfScope": report.out_of_scope_count,
        "boundaryChanged": report.boundary_changed_count,
    }
    if csv is None:
        # Over the storage cap: the name stays on the row, the bytes do not —
        # the download button must never be offered for this row.
        detail["csvContentOmittedOverCap"] = True
    await record(
        activity_repository,
        uploader,
        ACTION_ROSTER_CSV_ANALYZED,
        detail=detail,
        csv=csv,
    )
    return report


@router.post("/employees/import/apply", response_model=RosterApplyReport)
async def confirm_roster_import(
    payload: RosterApplyPayload,
    uploader: Annotated[AuthUser, Depends(get_upload_users_access)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    evaluation_repository: Annotated[
        EvaluationRepository, Depends(get_evaluation_repository)
    ],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> RosterApplyReport:
    report = await apply_roster(
        payload, repository, evaluation_repository, scope=scope
    )
    await record(
        activity_repository,
        uploader,
        ACTION_ROSTER_IMPORT_APPLIED,
        detail={
            "inserted": report.imported_count,
            "updated": report.updated_count,
            "outOfScope": report.out_of_scope_count,
            "boundaryChanged": report.boundary_changed_count,
        },
    )
    return report


@router.get("/employees", response_model=EmployeeList)
async def list_employees(
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    bounds: Annotated[Paging, Depends(paging)],
    query: Annotated[TableQuery, Depends(roster_query)],
) -> EmployeeList:
    stored, total = await employees_page(
        repository,
        cycle_repository,
        _scoped_query(query, scope),
        bounds.page,
        bounds.page_size,
    )
    return EmployeeList(
        employees=[to_row(one) for one in stored],
        total=total,
        page=bounds.page,
        page_size=bounds.page_size,
    )


@router.get("/employees/export")
async def export_employees(
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    cycle_repository: Annotated[ReviewCycleRepository, Depends(get_review_cycle_repository)],
    query: Annotated[TableQuery, Depends(roster_query)],
) -> Response:
    content = await employees_to_export(
        repository, cycle_repository, _scoped_query(query, scope)
    )
    return Response(
        content=content,
        media_type="application/csv;charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="employee-roster.csv"'},
    )


@router.patch("/employees/{employee_id}", response_model=RosterEmployeeOut)
async def patch_employee_record(
    employee_id: str,
    patch: EmployeePatch,
    editor: Annotated[AuthUser, Depends(get_edit_users_access)],
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
    activity_repository: Annotated[
        AdminActivityRepository, Depends(get_admin_activity_repository)
    ],
) -> RosterEmployeeOut:
    """One employee's roster write — the Users table's Active/Inactive flip
    and the profile card's field form send subsets of the same patch; the
    service validates, and the stored row's roster render comes back. The
    edit rides the master admin's ledger too: who edited whom, and which
    members the patch carried (the presence-shaped set, wire-cased)."""
    employee = await patch_employee(employee_id, patch, repository, scope=scope)
    await record(
        activity_repository,
        editor,
        ACTION_USER_EDITED,
        detail={
            "employeeId": employee_id,
            "changes": patch.model_dump(mode="json", by_alias=True, exclude_unset=True),
        },
    )
    return to_row(employee)


@router.get("/employees/facets", response_model=RosterFacets)
async def list_employee_facets(
    scope: Annotated[EmployeeScope, Depends(get_employee_scope)],
    repository: Annotated[EmployeeRepository, Depends(get_employee_repository)],
) -> RosterFacets:
    facets = await repository.facet_values(scope=scope)
    return RosterFacets(
        designations=facets.designations,
        locations=facets.locations,
        orgs=facets.orgs,
        business_units=facets.business_units,
        business_partners=facets.business_partners,
        reporting_managers=facets.reporting_managers,
        employment_statuses=facets.employment_statuses,
        current_accounts=facets.current_accounts,
        projects=facets.projects,
        delivery_heads=facets.delivery_heads,
        delivery_managers=facets.delivery_managers,
    )
