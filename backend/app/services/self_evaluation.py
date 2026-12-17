"""Read and write models for the employee view — the workflow state machine.

Mapping decisions pinned here once, shared by the read GET and both writes and
the admin board:

- q1..q4 positions vs. topic ids: the storage columns are positional; the
  domain is the topic (contribution/strengths/development/support). The
  2026 form fixes the order, so one positional table is the single source
  of the correspondence — never encode it again elsewhere.
- submitted_at: the status vocabulary has no submit timestamp; the
  derivation is "status advanced past the self-eval's active pair". Exactly
  when the submit happened is what the A6 evaluation_audit_logs migration
  will stamp; until then updated_at over-approximates it (later commitment
  edits move it).
- get-or-empty (read) / get-or-create (first save): an employee without an
  evaluation row is not an error — the form starts empty and the first
  partial save opens the row in SELF_EVALUATION_IN_PROGRESS. NOT_STARTED is a
  stored state only as the remap's word for "opened but nothing saved" (and,
  later, for rows seeded when a cycle opens); no endpoint writes it. No
  review_cycles row at all IS an error for every use case.
- Freeze rules (the workflow): once the evaluation leaves the active pair
  (NOT_STARTED / SELF_EVALUATION_IN_PROGRESS) the employee's answers, rating, and
  overall comments are locked; forward commitments alone stay editable until
  the cycle's goal_submission_deadline — they are the 2027 goal-setting input
  and are amended after the discussion by design. Overall comments never
  unlock again.
"""

import datetime
from typing import cast

from pydantic import ValidationError

from app.core.auth import AuthUser, EmployeeScope, assert_employee_in_scope
from app.core.config import Settings
from app.core.errors import AppError
from app.models.employee import Employee
from app.models.evaluation import (
    RESPONSE_TOPICS,
    STATUS_IN_MANAGER_REVIEW,
    STATUS_MANAGER_EVALUATION_COMPLETED,
    STATUS_MANAGER_EVALUATION_IN_PROGRESS,
    STATUS_NOT_STARTED,
    STATUS_SELF_EVALUATION_COMPLETED,
    STATUS_SELF_EVALUATION_IN_PROGRESS,
    Evaluation,
)
from app.models.review_cycle import ReviewCycle
from app.repositories.document_repository import DocumentRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.evaluation_repository import EvaluationRepository
from app.repositories.review_cycle_repository import ReviewCycleRepository
from app.schemas.paging import Paging
from app.schemas.self_evaluation import (
    BoardStatus,
    EditHistoryEntry,
    FormStatusOut,
    ForwardCommitmentOut,
    QuestionResponses,
    ReviewStatusEntry,
    ReviewStatusList,
    SelfEvaluationOut,
    SelfEvaluationPatch,
)
from app.schemas.table_query import TableQuery
from app.services.mail import send_submission_receipt
from app.services.roster_mapping import to_row

#: The two words under which the employee still owns the form. Every
#: employee-side guard (freeze, deadline, submit) reads this one pair — the
#: manager phase's three words are by construction past it.
_SELF_EVAL_ACTIVE: tuple[str, str] = (STATUS_NOT_STARTED, STATUS_SELF_EVALUATION_IN_PROGRESS)

#: The welcome the SSO-verified person HR's roster does not carry reads on
#: the dashboard: not an error page, but a note that this cycle's form is
#: not theirs to enroll in, with their HRBP as the point of contact. The
#: recent joiner (past the eligibility date) keeps its own distinct welcome
#: under not_eligible.
NOT_ENROLLED_MESSAGE = (
    "You are not enrolled in this self-evaluation cycle. "
    "Please contact your HRBP if you need assistance."
)


def _not_enrolled() -> AppError:
    return AppError(
        NOT_ENROLLED_MESSAGE,
        code="not_enrolled",
        status_code=403,
    )


def manager_window_open(cycle: ReviewCycle) -> bool:
    """The single definition of "a manager can still rework a submitted
    review": today has not passed the cycle's manager_review_end (the day
    the manager review cycle closes — Jan 18 2027 on the live calendar, for
    example). save, submit, and the wire's window flag all read this one
    function — never copy the comparison elsewhere."""
    return datetime.datetime.now(datetime.UTC).date() <= cycle.manager_review_end


def deadline_passed(cycle: ReviewCycle) -> bool:
    """The single definition of "the form is closed" for the whole view:
    render (the closed screen's flag), save, and submit all read this one
    function — never copy the comparison elsewhere. A naive value surfacing
    from the driver is normalized as UTC so the comparison can never raise."""
    now = datetime.datetime.now(datetime.UTC)
    moment = cycle.submission_deadline
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=datetime.UTC)
    return now > moment

#: Mirrors the DB's valid_forward_commitments check (array ≤ 10), raised
#: together with the words column by pr_0018_manager_commitment_comments —
#: the check and this constant exist once each and move together.
COMMITMENT_CAP = 10


def enforce_eligible(employee: Employee, cycle: ReviewCycle) -> None:
    """The single definition of "this employee may touch this cycle's form":
    a configured eligibility date locks out everyone whose Date of Joining
    comes after it — the recent joiner will have the next cycle. A missing
    joining_date or eligibility date never blocks (None = no restriction).
    The GET the employee view calls right after sign-in raises this exact
    envelope, so its message is where the welcome text lives; save and submit
    read the same rule rather than re-copying the comparison."""
    if (
        cycle.employee_eligibility_date is not None
        and employee.joining_date is not None
        and employee.joining_date > cycle.employee_eligibility_date
    ):
        raise AppError(
            "You've recently joined the team! We look forward to having you participate in the next performance review cycle.",
            code="not_eligible",
            status_code=403,
        )


def _topic_values(
    evaluation: Evaluation | None, column_index: int
) -> dict[str, str]:
    """Values of every topic's RESPONSE_TOPICS[column_index] column; an unset
    row reads as empty strings because the form starts blank, it never lies."""
    if evaluation is None:
        return {entry[0]: "" for entry in RESPONSE_TOPICS}
    return {
        entry[0]: (getattr(evaluation, entry[column_index]) or "")
        for entry in RESPONSE_TOPICS
    }


def _commitments(evaluation: Evaluation | None) -> list[ForwardCommitmentOut]:
    entries = evaluation.forward_commitments if evaluation is not None else []
    words = (
        (evaluation.manager_commitment_comments or [])
        if evaluation is not None
        else []
    )
    return [
        # Stored rows own exactly the two keys the screen renders; anything a
        # stale or malformed row might carry is dropped at this boundary. The
        # manager's words join BY POSITION from their own column — index i
        # speaks for row i — and a row without a word reads as None.
        ForwardCommitmentOut(
            commitment=str(entry.get("commitment", "")) if isinstance(entry, dict) else "",
            support=str(entry.get("support", "")) if isinstance(entry, dict) else "",
            manager_comment=(
                words[index] if index < len(words) and words[index] is not None else None
            ),
        )
        for index, entry in enumerate(entries)
    ]


def _submitted_at(evaluation: Evaluation | None) -> datetime.date | None:
    if evaluation is None or evaluation.status in _SELF_EVAL_ACTIVE:
        return None
    return evaluation.updated_at.date() if evaluation.updated_at is not None else None


def _signed_at(evaluation: Evaluation | None) -> datetime.date | None:
    if evaluation is None or evaluation.employee_signed_at is None:
        return None
    return evaluation.employee_signed_at.date()


def _last_saved_at(evaluation: Evaluation | None) -> datetime.datetime | None:
    """The draft stamp the login screen displays; nothing exists until the
    first save opened the row. The server clock is the only honest source —
    the client never reconstructs this from its own state."""
    if evaluation is None:
        return None
    return evaluation.updated_at


def _edit_history(evaluation: Evaluation | None) -> list[EditHistoryEntry] | None:
    """The manager phase's edit trail, wire form. None until a save has
    touched the row (pre-pr_0029 rows carry no history); the stored
    entries parse into the wire model — a malformed entry is dropped
    rather than breaking the read."""
    if evaluation is None or not evaluation.edit_history:
        return None
    entries: list[EditHistoryEntry] = []
    for raw in evaluation.edit_history:
        try:
            entries.append(EditHistoryEntry.model_validate(raw))
        except ValidationError:
            continue
    return entries


def _commitments_editable(evaluation: Evaluation | None, cycle: ReviewCycle) -> bool:
    if evaluation is None or evaluation.status in _SELF_EVAL_ACTIVE:
        # The open review's commitments live inside the submission window:
        # once the deadline passes, the PATCH guard refuses them all, so the
        # flag must say the same thing.
        return not deadline_passed(cycle)
    # Once submitted, the sheet answers the manager's words and the employee
    # answers back: the rows stay editable until the manager's review
    # closes — the goal submission deadline no longer closes them.
    return evaluation.status != STATUS_MANAGER_EVALUATION_COMPLETED


def enforce_commitment_comments(evaluation: Evaluation, comments: list[str]) -> None:
    """Rule 1 of the goal sheet's words: the manager may speak on a row once
    the employee no longer owns the sheet — the caller's _submitted_evaluation
    gate proves that — and the manager's words stand only while the review
    is open; once it is submitted (review_done_locked) nothing may move. The
    organisation accepts the rows moving under positional words while the
    employee keeps editing them: that edit-back is the point of the flow."""
    if evaluation.status == STATUS_MANAGER_EVALUATION_COMPLETED:
        raise AppError(
            "This review was submitted and is locked.",
            code="review_done_locked",
            status_code=409,
        )
    if len(comments) != len(evaluation.forward_commitments):
        raise AppError(
            "The commitment comments must cover every row of the goal sheet.",
            code="commitment_comments_length",
            status_code=400,
        )


def render_document(
    employee: Employee, cycle: ReviewCycle, evaluation: Evaluation | None
) -> SelfEvaluationOut:
    """One read/write response from its stored three rows: the wire render the
    self-eval's save/submit/GET paths and the admin download use cases share."""
    return SelfEvaluationOut(
        employee=to_row(employee),
        review_year=cycle.review_year,
        submission_deadline=cycle.submission_deadline,
        deadline_passed=deadline_passed(cycle),
        submitted_at=_submitted_at(evaluation),
        employee_signed_at=_signed_at(evaluation),
        responses=QuestionResponses(**_topic_values(evaluation, column_index=1)),
        manager_comments=QuestionResponses(**_topic_values(evaluation, column_index=2)),
        manager_rating=evaluation.manager_rating if evaluation is not None else None,
        manager_overall_comments=(
            evaluation.manager_overall_comments if evaluation is not None else ""
        )
        or "",
        promotion_recommendation=(
            evaluation.promotion_recommendation if evaluation is not None else None
        ),
        promotion_justification=(
            evaluation.promotion_justification if evaluation is not None else ""
        )
        or "",
        overall_rating=evaluation.self_rating if evaluation is not None else None,
        overall_summary=(
            evaluation.employee_overall_comments if evaluation is not None else ""
        )
        or "",
        prior_manager_review=evaluation.prior_manager_review if evaluation is not None else None,
        forward_commitments=_commitments(evaluation),
        commitments_editable=_commitments_editable(evaluation, cycle),
        manager_window_open=manager_window_open(cycle),
        status=_board_status(evaluation),
        goal_submission_deadline=cycle.goal_submission_deadline,
        last_saved_at=_last_saved_at(evaluation),
        edit_history=_edit_history(evaluation),
        manager_edited_at=(
            evaluation.manager_edited_at if evaluation is not None else None
        ),
    )


async def current_cycle(cycle_repository: ReviewCycleRepository) -> ReviewCycle:
    """The cycle every review read/write operates on, or the 404 envelope the
    client treats as "nothing configured yet" — the single raise the employee
    view and the admin board/users listings all consume."""
    cycle = await cycle_repository.current()
    if cycle is None:
        raise AppError(
            "No review cycle is configured yet.", code="cycle_missing", status_code=404
        )
    return cycle


async def _scoped(
    user: AuthUser,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
) -> tuple[ReviewCycle, Evaluation | None]:
    cycle = await current_cycle(cycle_repository)
    evaluation = await evaluation_repository.get_for_employee(
        user.employee_id, cycle.review_year
    )
    return cycle, evaluation


async def _roster_employee(
    user: AuthUser, employee_repository: EmployeeRepository
) -> Employee:
    if user.employee_id == "":
        # An SSO-verified identity with no roster row: the person is in the
        # app, this cycle's form is simply not theirs — a welcome of its own,
        # never a server error.
        raise _not_enrolled()
    employee = await employee_repository.get(user.employee_id)
    if employee is None:
        # Identity resolved moments earlier; a vanished roster row is an
        # environment failure, not a client error.
        raise AppError(
            "Your roster entry could not be loaded.", code="employee_missing", status_code=500
        )
    return employee


async def current_self_evaluation(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
) -> SelfEvaluationOut:
    # The person first: an off-roster identity answers the welcome before
    # any cycle or evaluation row is touched.
    employee = await _roster_employee(user, employee_repository)
    cycle, evaluation = await _scoped(user, evaluation_repository, cycle_repository)
    enforce_eligible(employee, cycle)
    return render_document(employee, cycle, evaluation)


def _commitment_rows(values: list[ForwardCommitmentOut]) -> list[dict[str, str]]:
    # Persistence keeps raw dictionaries with only the two rendered keys. The
    # cap mirrors the DB's valid_forward_commitments check — the two numbers
    # move together, never this alone.
    rows = [{"commitment": entry.commitment, "support": entry.support} for entry in values]
    if len(rows) > COMMITMENT_CAP:
        raise AppError(
            f"Save at most {COMMITMENT_CAP} forward commitments.",
            code="commitment_cap_exceeded",
            status_code=400,
        )
    return rows


async def _open_or_create(
    employee: Employee,
    cycle: ReviewCycle,
    evaluation: Evaluation | None,
    evaluation_repository: EvaluationRepository,
) -> Evaluation:
    if evaluation is None:
        evaluation = Evaluation(
            employee_id=employee.employee_id,
            email=employee.email.lower(),
            review_year=cycle.review_year,
            cycle_id=cycle.cycle_id,
            status=STATUS_SELF_EVALUATION_IN_PROGRESS,
            forward_commitments=[],
        )
        await evaluation_repository.add(evaluation)
    return evaluation


async def save_self_evaluation(
    user: AuthUser,
    patch: SelfEvaluationPatch,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
) -> SelfEvaluationOut:
    # One partial update: provided members move, omitted members stand. The
    # patch schema cannot even mention manager columns, so manager protection
    # is structural, not a runtime check to forget.
    if (
        patch.responses is None
        and patch.self_rating is None
        and patch.overall_summary is None
        and patch.prior_manager_review is None
        and patch.forward_commitments is None
    ):
        raise AppError("Nothing to save.", code="empty_update", status_code=400)
    if patch.self_rating is not None and not (1 <= patch.self_rating <= 5):
        raise AppError(
            "The overall self-rating must be between 1 and 5.",
            code="self_rating_range",
            status_code=400,
        )

    cycle, evaluation = await _scoped(user, evaluation_repository, cycle_repository)
    employee = await _roster_employee(user, employee_repository)
    enforce_eligible(employee, cycle)
    evaluation = await _open_or_create(employee, cycle, evaluation, evaluation_repository)

    if evaluation.status not in _SELF_EVAL_ACTIVE:
        frozen_member = (
            patch.responses is not None
            or patch.self_rating is not None
            or patch.overall_summary is not None
            or patch.prior_manager_review is not None
        )
        if frozen_member:
            raise AppError(
                "Your self-evaluation was submitted and is locked.",
                code="review_frozen",
                status_code=409,
            )
    if evaluation.status in _SELF_EVAL_ACTIVE and deadline_passed(cycle):
        raise AppError(
            "The submission deadline has passed.",
            code="submission_deadline_passed",
            status_code=403,
        )
    if patch.forward_commitments is not None and not _commitments_editable(
        evaluation, cycle
    ):
        raise AppError(
            "Forward commitments closed once the manager completed their review.",
            code="commitments_locked",
            status_code=409,
        )

    if evaluation.status == STATUS_NOT_STARTED:
        # The remap's word for "opened but nothing saved": the first content
        # that lands starts the lifecycle, as a fresh row's creation does.
        evaluation.status = STATUS_SELF_EVALUATION_IN_PROGRESS

    if patch.responses is not None:
        by_id = patch.responses.model_dump()
        for _topic, employee_column, _manager_column in RESPONSE_TOPICS:
            setattr(evaluation, employee_column, by_id[_topic])
    if patch.self_rating is not None:
        evaluation.self_rating = patch.self_rating
    if patch.overall_summary is not None:
        evaluation.employee_overall_comments = patch.overall_summary
    if patch.prior_manager_review is not None:
        evaluation.prior_manager_review = patch.prior_manager_review
    if patch.forward_commitments is not None:
        evaluation.forward_commitments = _commitment_rows(patch.forward_commitments)

    return render_document(employee, cycle, evaluation)


def _submission_missing_parts(evaluation: Evaluation) -> list[str]:
    parts: list[str] = []
    topics = _topic_values(evaluation, column_index=1)
    for topic, value in topics.items():
        if value == "":
            parts.append(topic)
    if evaluation.self_rating is None:
        parts.append("self rating")
    if (evaluation.employee_overall_comments or "") == "":
        parts.append("overall comments")
    # The Rate & Attach gate is a mandatory question like any other: the
    # frontend's validateSelfEvaluation mirrors this same refusal.
    if evaluation.prior_manager_review is None:
        parts.append("prior manager review")
    # The commitments sheet asks nothing at submission time: N/A is its
    # admitted no-report — the rows' placeholder and what the render-level
    # fallback shows for unset rows — so blank cells and blank rows never
    # block submission. The frontend's validateSelfEvaluation mirrors this
    # reading.
    return parts


#: The required slots the progress number counts: the four topic responses,
#: the self rating, the overall comments, and the prior-manager-review
#: gate — the biggest number above _submission_missing_parts' members, so
#: "0 missing parts" always reads 100%.
_SELF_EVAL_SLOT_COUNT = len(RESPONSE_TOPICS) + 3


def self_eval_progress(evaluation: Evaluation | None) -> int:
    """Percent of the self-evaluation's required slots filled — the one
    number the admin reminder states; computed here because the columns are
    this module's domain and _submission_missing_parts reads the same truth.
    No row at all = 0: the form starts blank, it never lies. Whitespace-only
    answers do not count (the submit's emptiness check never let one
    through, so a saved draft with real text does)."""
    if evaluation is None:
        return 0
    filled = sum(
        value.strip() != ""
        for value in _topic_values(evaluation, column_index=1).values()
    )
    if evaluation.self_rating is not None:
        filled += 1
    if (evaluation.employee_overall_comments or "").strip() != "":
        filled += 1
    if evaluation.prior_manager_review is not None:
        filled += 1
    return round(100 * filled / _SELF_EVAL_SLOT_COUNT)


def submission_deadline_facts(cycle: ReviewCycle) -> tuple[int, bool]:
    """(whole UTC days left, deadline_passed) for the reminder's deadline
    copy — the calendar delta the email states, negative once the deadline
    is behind us. Same normalization-as-UTC rule as deadline_passed, which
    supplies the passed half of the pair."""
    moment = cycle.submission_deadline
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=datetime.UTC)
    now = datetime.datetime.now(datetime.UTC)
    return (moment.date() - now.date()).days, deadline_passed(cycle)


async def submit_self_evaluation(
    user: AuthUser,
    employee_repository: EmployeeRepository,
    evaluation_repository: EvaluationRepository,
    cycle_repository: ReviewCycleRepository,
    settings: Settings,
    document_repository: DocumentRepository,
    client_timezone: str | None = None,
) -> SelfEvaluationOut:
    cycle, evaluation = await _scoped(user, evaluation_repository, cycle_repository)
    employee = await _roster_employee(user, employee_repository)
    enforce_eligible(employee, cycle)

    if evaluation is None or (
        evaluation.status in _SELF_EVAL_ACTIVE
        and not any(
            (getattr(evaluation, employee_column) or "")
            for _topic, employee_column, _manager_column in RESPONSE_TOPICS
        )
    ):
        raise AppError(
            "You have not started this self-evaluation yet.",
            code="evaluation_not_started",
            status_code=409,
        )
    if evaluation.status not in _SELF_EVAL_ACTIVE:
        raise AppError(
            "This self-evaluation was already submitted.",
            code="already_submitted",
            status_code=409,
        )
    if deadline_passed(cycle):
        raise AppError(
            "The submission deadline has passed.",
            code="submission_deadline_passed",
            status_code=403,
        )

    missing = _submission_missing_parts(evaluation)
    if missing:
        raise AppError(
            "Complete your review before submitting: " + ", ".join(missing) + ".",
            code="submission_incomplete",
            status_code=400,
        )
    if evaluation.prior_manager_review is True:
        attached = await document_repository.list_for_evaluation(evaluation.evaluation_id)
        if len(attached) == 0:
            raise AppError(
                "Attach the prior manager review document before submitting.",
                code="prior_manager_document_missing",
                status_code=400,
            )

    evaluation.status = STATUS_SELF_EVALUATION_COMPLETED
    submitted_at = datetime.datetime.now(datetime.UTC)
    evaluation.employee_signed_at = submitted_at
    # The moment of record — the row is complete and the transaction commits
    # at request end — is exactly when the receipt fires. Sent-status mail is
    # best-effort: an outage logs, it never fails the submission.
    await send_submission_receipt(
        employee, cycle, submitted_at, settings, display_timezone=client_timezone
    )
    return render_document(employee, cycle, evaluation)


def _board_status(evaluation: Evaluation | None) -> BoardStatus:
    """The board's word for one roster row. The six-state column made the
    stored status the whole rule: each word maps to itself in wire form.
    Only the "no row at all" case needs a word of its own — a roster member
    the cycle hasn't reached yet is not-started by definition."""
    if evaluation is None:
        return "not_started"
    return cast(BoardStatus, evaluation.status.lower())


#: The stored lifecycle words (models/evaluation.py, wire case) — the single
#: vocabulary the status column stores and the board's filter and export
#: buckets are derived from. The frontend's ordered list lives in
#: lib/reviewStatusStore (REVIEW_STATUS_WORDS); keep the two in step.
_ALL_LIFECYCLE_WORDS: tuple[str, ...] = (
    STATUS_NOT_STARTED,
    STATUS_SELF_EVALUATION_IN_PROGRESS,
    STATUS_SELF_EVALUATION_COMPLETED,
    STATUS_IN_MANAGER_REVIEW,
    STATUS_MANAGER_EVALUATION_IN_PROGRESS,
    STATUS_MANAGER_EVALUATION_COMPLETED,
)

#: The past-submission side of the flow — the export engine ("hand me every
#: finished review", services/evaluation_export) and the profile-card
#: form-status probe read this bucket regardless of the query's own status
#: word; a filter narrows what the admin sees, this declares what a finished
#: review means.
PAST_SUBMISSION_WORDS: frozenset[str] = frozenset(
    word.lower() for word in _ALL_LIFECYCLE_WORDS[2:]
)

#: The admin form-status filter words resolve per lifecycle word: a filter
#: option names exactly its own stored word (wire case), `all` means no
#: narrowing. One exception, the board's employee-facing collapse: a row
#: whose employee submitted displays as Self-evaluation completed, so its
#: filter option speaks for the whole submitted bucket and the funnel can
#: never disagree with the pills it filters. The other words stay exact.
FILTER_STATUS_WORDS: dict[str, frozenset[str]] = {
    "all": frozenset(),
    **{word.lower(): frozenset({word.lower()}) for word in _ALL_LIFECYCLE_WORDS},
    "self_evaluation_completed": PAST_SUBMISSION_WORDS,
    # The one bucket noun that is not a lifecycle word: the admin Notify tab's
    # "not submitted" — the rows the employee still owns, the same pair every
    # employee-side guard reads (_SELF_EVAL_ACTIVE above).
    "self_evaluation_open": frozenset(
        word.lower() for word in _SELF_EVAL_ACTIVE
    ),
}


def _employee_progress(evaluation: Evaluation | None) -> int | None:
    """The board row's progress percent — a number only while the employee
    still owns the form; a submitted row has no unfinished work to measure,
    so it carries None and its pill stands alone."""
    if evaluation is not None and evaluation.status not in _SELF_EVAL_ACTIVE:
        return None
    return self_eval_progress(evaluation)


async def list_review_statuses(
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    paging: Paging,
    query: TableQuery,
) -> ReviewStatusList:
    cycle = await current_cycle(cycle_repository)
    words = FILTER_STATUS_WORDS[query.status]
    page_slice = await employee_repository.roster_year_page(
        cycle.review_year,
        query=query,
        statuses=words if words else None,
        page=paging.page,
        page_size=paging.page_size,
    )
    return ReviewStatusList(
        reviews=[
            ReviewStatusEntry(
                employee=to_row(employee),
                status=_board_status(evaluation),
                submitted_at=_signed_at(evaluation),
                progress_percent=_employee_progress(evaluation),
            )
            for employee, evaluation in page_slice.rows
        ],
        total=page_slice.total,
        page=paging.page,
        page_size=paging.page_size,
        status_counts=page_slice.status_counts,
    )


async def employee_form_status(
    employee_id: str,
    *,
    scope: EmployeeScope | None = None,
    employee_repository: EmployeeRepository,
    cycle_repository: ReviewCycleRepository,
    evaluation_repository: EvaluationRepository,
) -> FormStatusOut:
    """One employee's form status for the admin profile card — always 200: an
    open review answers `pending`, not an error (the document read's 409 is
    the download seam's business, never this probe's). "Completed" is the
    past-submission bucket (PAST_SUBMISSION_WORDS): the probe states whether
    the review left the employee's hands, not which stage reached it.

    A scoped admin's probe refuses an out-of-scope target with the one 403
    word (employee_out_of_scope) before any status is resolved (pr_0023)."""
    employee = await employee_repository.get(employee_id)
    if employee is None:
        raise AppError(
            "Employee not found in the roster.", code="employee_missing", status_code=404
        )
    assert_employee_in_scope(employee, scope)
    cycle = await current_cycle(cycle_repository)
    evaluation = await evaluation_repository.get_for_employee(employee_id, cycle.review_year)
    completed = evaluation is not None and evaluation.status.lower() in PAST_SUBMISSION_WORDS
    return FormStatusOut(
        employee_id=employee_id, form_status="completed" if completed else "pending"
    )
