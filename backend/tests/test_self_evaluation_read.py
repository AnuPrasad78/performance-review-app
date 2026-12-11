"""GET /api/evaluations/me contract: wire shape, q1..q4 → topic mapping, the
submitted/signed date derivations, and get-or-empty behavior. Repositories
are stubbed, so no database is involved."""

import datetime

from app.models.review_cycle import ReviewCycle
from tests.evaluation_fixtures import (
    CYCLE,
    IDENTITY,
    evaluation,
    make_client,
    read,
)

UTC = datetime.UTC


def test_no_evaluation_row_reads_as_an_empty_open_form() -> None:
    client, _ = make_client()
    response = read(client)

    assert response.status_code == 200
    payload = response.json()
    assert payload["reviewYear"] == 2026
    assert payload["submissionDeadline"].startswith("2027-01-15")
    assert payload["deadlinePassed"] is False
    assert payload["submittedAt"] is None
    assert payload["employeeSignedAt"] is None
    assert payload["responses"] == {
        "contribution": "",
        "strengths": "",
        "development": "",
        "support": "",
    }
    assert payload["managerComments"] == {
        "contribution": "",
        "strengths": "",
        "development": "",
        "support": "",
    }
    assert payload["overallRating"] is None
    assert payload["overallSummary"] == ""
    assert payload["forwardCommitments"] == []
    # An open review is its own commitment window: editable until submitted.
    assert payload["commitmentsEditable"] is True
    # The submitted view's note quotes this as the lock date.
    assert payload["goalSubmissionDeadline"] == "2027-02-15"
    # The profile card renders straight from this sub-object.
    assert payload["employee"]["employeeId"] == "EMP-V001"
    assert payload["employee"]["designation"] == "Software Engineer"
    assert payload["employee"]["status"] == "Active"


def test_open_evaluation_marries_q_columns_to_topics() -> None:
    row = evaluation(
        "SELF_EVALUATION_IN_PROGRESS",
        q1_employee_response="Delivered the intake rewrite.",
        q2_employee_response="Data modeling holds up.",
        q3_employee_response="Deep Kafka work.",
        q4_employee_response="Design reviews.",
        q1_manager_comments=None,
        self_rating=4,
        employee_overall_comments="Strong year.",
        forward_commitments=[
            {"commitment": "Own the intake rewrite", "support": "Lead mentoring"},
            {"committed": "not-a-contract-key"},
        ],
    )
    client, _ = make_client(evaluation_row=row)
    payload = read(client).json()

    assert payload["responses"] == {
        "contribution": "Delivered the intake rewrite.",
        "strengths": "Data modeling holds up.",
        "development": "Deep Kafka work.",
        "support": "Design reviews.",
    }
    assert payload["managerComments"] == {
        "contribution": "",
        "strengths": "",
        "development": "",
        "support": "",
    }
    assert payload["overallRating"] == 4
    assert payload["overallSummary"] == "Strong year."
    assert payload["forwardCommitments"] == [
        {
            "commitment": "Own the intake rewrite",
            "support": "Lead mentoring",
            "managerComment": None,
        },
        {"commitment": "", "support": "", "managerComment": None},
    ]
    assert payload["submittedAt"] is None
    assert payload["employeeSignedAt"] is None


def test_cycle_without_goal_deadline_reads_null_and_the_open_window() -> None:
    # A legacy cycle can date no lock day: the wire answers null instead of a
    # made-up date, and the lock flag grants what nothing refutes.
    cycle = ReviewCycle(
        review_year=CYCLE.review_year,
        submission_deadline=CYCLE.submission_deadline,
        goal_submission_deadline=None,
        manager_review_start=CYCLE.manager_review_start,
        manager_review_end=CYCLE.manager_review_end,
        hr_approval_release_by=CYCLE.hr_approval_release_by,
    )
    row = evaluation(
        "SELF_EVALUATION_COMPLETED",
        updated_at=datetime.datetime(2026, 11, 20, 9, 30, tzinfo=UTC),
    )
    client, _ = make_client(evaluation_row=row, cycle=cycle)
    payload = read(client).json()

    assert payload["goalSubmissionDeadline"] is None
    assert payload["commitmentsEditable"] is True


def test_submitted_status_derives_the_wire_dates() -> None:
    row = evaluation(
        "SELF_EVALUATION_COMPLETED",
        updated_at=datetime.datetime(2026, 11, 20, 9, 30, tzinfo=UTC),
        employee_signed_at=datetime.datetime(2026, 11, 21, 10, 0, tzinfo=UTC),
    )
    client, _ = make_client(evaluation_row=row)
    payload = read(client).json()

    assert payload["submittedAt"] == "2026-11-20"
    assert payload["employeeSignedAt"] == "2026-11-21"


def test_manager_phase_still_reads_as_submitted() -> None:
    # Past the active pair, submitted_at holds: the manager window's words
    # describe the manager's side, not a reopened employee form.
    row = evaluation(
        "IN_MANAGER_REVIEW",
        updated_at=datetime.datetime(2026, 11, 20, 9, 30, tzinfo=UTC),
    )
    client, _ = make_client(evaluation_row=row)
    payload = read(client).json()

    assert payload["submittedAt"] == "2026-11-20"
    assert payload["employeeSignedAt"] is None


def test_draft_save_stamp_rides_the_read_for_the_login_screen() -> None:
    # The client shows "Draft saved at ..." from this server stamp — the one
    # honest source, since a fresh login carries no client-side save history.
    row = evaluation(
        "SELF_EVALUATION_IN_PROGRESS",
        q1_employee_response="Delivered the intake rewrite.",
        updated_at=datetime.datetime(2026, 11, 24, 16, 5, tzinfo=UTC),
    )
    client, _ = make_client(evaluation_row=row)
    payload = read(client).json()

    assert payload["lastSavedAt"] == "2026-11-24T16:05:00Z"


def test_no_row_means_no_draft_stamp() -> None:
    client, _ = make_client()
    payload = read(client).json()

    assert payload["lastSavedAt"] is None


def test_missing_cycle_is_a_404_envelope() -> None:
    client, _ = make_client(cycle=None)
    response = client.get("/api/evaluations/me", headers=IDENTITY)

    assert response.status_code == 404
    assert response.json()["code"] == "cycle_missing"