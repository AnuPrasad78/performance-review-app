"""Read and write contracts for the employee view: profile + self-evaluation
in one payload, and the presence-shaped partial-update patch.

The four question topics are identified by the frontend's stable ids
(contribution/strengths/development/support), not by q1..q4 positions — those
positions are this release's storage layout, not its domain vocabulary
(services/self_evaluation maps them). Manager columns ride along read-only so
the same response serves the manager phase later without a field migration.

forward_commitments arrive as stored JSONB, re-listed in order; ids in the
frontend's ForwardCommitment type are positional (1..n) and are assigned
client-side from the list order.
"""

import datetime
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import field_validator

from app.schemas.base import ApiModel
from app.schemas.employee import RosterEmployeeOut

#: The board's status words — the frontend's ReviewStatus union, verbatim:
#: the stored status vocabulary (models/evaluation.py) in wire (lower-cased)
#: form. The admin board renders these words as written (no display collapse
#: remains); the form-status filter's per-word options name them too.
BoardStatus = Literal[
    "not_started",
    "self_evaluation_in_progress",
    "self_evaluation_completed",
    "in_manager_review",
    "manager_evaluation_in_progress",
    "manager_evaluation_completed",
]


class QuestionResponses(ApiModel):
    contribution: str
    strengths: str
    development: str
    support: str


class ForwardCommitmentOut(ApiModel):
    commitment: str
    support: str
    #: The manager's word on the row — joined by the read boundary from
    #: evaluations.manager_commitment_comments (index i speaks for row i).
    #: Write-safe: the service's persistence drops this key when the EMPLOYEE
    #: PATCH stores the rows, and the manager's saves write the column.
    manager_comment: str | None = None
    #: The manager's word on the row — joined by the read boundary from
    #: evaluations.manager_commitment_comments (index i speaks for row i).
    #: Write-safe: the service's persistence drops this key when the EMPLOYEE
    #: PATCH stores the rows, and the manager's saves write the column.
    #: The manager's word on the row — joined by the read boundary from
    #: evaluations.manager_commitment_comments (index i speaks for row i).
    #: Write-safe: the service's persistence drops this key when the EMPLOYEE
    #: PATCH stores the rows, and the manager's saves write the column.
    #: The manager's word on the row — joined by the read boundary from
    #: evaluations.manager_commitment_comments (index i speaks for row i).
    #: Write-safe: the service's persistence drops this key when the EMPLOYEE
    #: PATCH stores the rows, and the manager's saves write the column.
    #: The manager's word on the row — joined by the read boundary from
    #: evaluations.manager_commitment_comments (index i speaks for row i).
    #: Write-safe: the service's persistence drops this key when the EMPLOYEE
    #: PATCH stores the rows, and the manager's saves write the column.


class SelfEvaluationOut(ApiModel):
    employee: RosterEmployeeOut
    review_year: int
    submission_deadline: datetime.datetime
    #: The day the submitted review's forward commitments lock. The submitted
    #: view's note shows it as the "stay editable until" date, so the client
    #: quotes the server's calendar instead of guessing one. None when the
    #: cycle dates none (a legacy row) — the note then keeps its fallback
    #: phrasing without a date.
    goal_submission_deadline: datetime.date | None = None
    #: Server-computed: now(UTC) > submission_deadline. The client renders the
    #: closed state and the countdown from this pair and never re-derives the
    #: calendar math — same ownership rule as commitments_editable below.
    deadline_passed: bool
    submitted_at: datetime.date | None
    employee_signed_at: datetime.date | None
    responses: QuestionResponses
    manager_comments: QuestionResponses
    #: The manager's overall verdict — rides the same wire as manager_comments
    #: (added with the Manager View so one parser serves the employee form and
    #: the manager's read of the same document).
    manager_rating: int | None
    manager_overall_comments: str
    #: The promotion panel's stored answer ("YES"/"NO") and reasoning —
    #: None/"" are the same unset readings an empty rating and comment carry.
    promotion_recommendation: str | None = None
    promotion_justification: str = ""
    #: Server-computed: today has not passed the cycle's manager_review_end.
    #: The client renders a submitted review as editable (Submit shown again)
    #: from this flag and never re-derives the calendar math.
    manager_window_open: bool = False
    overall_rating: int | None
    overall_summary: str
    #: The attachments gate's stored answer: None until the employee answers
    #: the Rate & Attach yes/no question — the same unset reading an empty
    #: response string has.
    prior_manager_review: bool | None = None
    forward_commitments: list[ForwardCommitmentOut]
    #: The server owns the commit window: commitments are employee-editable
    #: while the review is open and, after submission, until the manager's
    #: review completes. The client renders lock/unlock from this flag
    #: instead of copying the calendar math.
    commitments_editable: bool
    #: The stored lifecycle word in wire form — the client reads the review's
    #: stage from it (the manager view's "Review done") and never re-derives
    #: one from the stamps.
    status: BoardStatus
    #: The stored row's updated_at — the "last draft saved" stamp the client
    #: shows as "Draft saved at / Auto saved at". None until a row exists;
    #: the server is the only honest source, the client clock is not.
    last_saved_at: datetime.datetime | None = None


class ReviewStatusEntry(ApiModel):
    employee: RosterEmployeeOut
    status: BoardStatus
    #: The submission stamp comes from the evaluations table's
    #: employee_signed_at, set at the submit endpoint — not updated_at.
    submitted_at: datetime.date | None
    #: Computed fill percentage of the self-evaluation's required slots,
    #: present only while the employee still owns the form (the active
    #: status pair, or no row yet); a submitted row carries None — its
    #: status pill says all there is to say.
    progress_percent: int | None = None


class ReviewStatusList(ApiModel):
    """One board page plus the roster-wide facts the tiles and pie render:
    `total` counts the rows under the applied status filter, `statusCounts`
    the whole roster (its words are the stored statuses' wire form)."""

    reviews: list[ReviewStatusEntry]
    total: int
    page: int
    page_size: int
    status_counts: dict[str, int]


class ReviewDocumentList(ApiModel):
    """Every completed review document the composed roster query matches —
    the bulk download's read; no paging, the admin asked for all of them."""

    evaluations: list[SelfEvaluationOut]
    total: int


class CompletedReviewCount(ApiModel):
    completed_count: int


#: The admin profile card's form-status pair, served by
#: GET /api/evaluations/{id}/status — `completed` covers every
#: past-submission word (PAST_SUBMISSION_WORDS in services/self_evaluation),
#: `pending` the employee-owned pair. Deliberately binary: the card cares
#: whether the download is available, not which stage reached it.
FormStatus = Literal["pending", "completed"]


class FormStatusOut(ApiModel):
    employee_id: str
    form_status: FormStatus


class SelfEvaluationSubmit(ApiModel):
    """Submit request body. The browser's IANA zone is the only honest source
    of the submitter's local time — the receipt mail renders its stamp in it.
    An absent, blank or unknown zone is an explicit None here; the service
    falls back to UTC, so old round-trips without a body behave as before."""

    client_timezone: str | None = None

    @field_validator("client_timezone")
    @classmethod
    def _must_be_a_known_zone(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("unknown IANA timezone") from None
        return value


class SelfEvaluationPatch(ApiModel):
    """Presence-shaped partial update: a provided member replaces that field,
    omitted members stay untouched. Employee-owned fields only, so manager
    columns are unwritable by construction; the service layer decides which
    members may actually move according to the evaluation's workflow state."""

    responses: QuestionResponses | None = None
    self_rating: int | None = None
    overall_summary: str | None = None
    prior_manager_review: bool | None = None
    forward_commitments: list[ForwardCommitmentOut] | None = None
