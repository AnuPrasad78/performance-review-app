"""self_eval_progress and submission_deadline_facts — the reminder's numbers.

Pure composition over the seven required self-evaluation slots; the board's
per-row progressPercent and the reminder email's copy both read these."""

import datetime

from tests.evaluation_fixtures import CYCLE, PASSED_CYCLE, evaluation


def progress_for(**overrides: object) -> int:
    from app.services.self_evaluation import self_eval_progress

    return self_eval_progress(evaluation("SELF_EVALUATION_IN_PROGRESS", **overrides))


def test_no_row_reads_zero() -> None:
    from app.services.self_evaluation import self_eval_progress

    assert self_eval_progress(None) == 0


def test_cleared_row_is_0_and_full_row_is_100() -> None:
    assert progress_for() == 0
    assert (
        progress_for(
            q1_employee_response="Led the intake rewrite",
            q2_employee_response="Owned the API surface",
            q3_employee_response="Grew into design reviews",
            q4_employee_response="Mentored two juniors",
            self_rating=4,
            employee_overall_comments="Steady year",
            prior_manager_review=True,
        )
        == 100
    )


def test_partial_fills_land_on_the_rounded_scale() -> None:
    assert (
        progress_for(q1_employee_response="Led the intake rewrite") == 14
    )  # 1/7
    assert (
        progress_for(
            q1_employee_response="Led the intake rewrite",
            q2_employee_response="Owned the API surface",
            q3_employee_response="Grew into design reviews",
        )
        == 43
    )  # 3/7
    assert (
        progress_for(
            q1_employee_response="Led the intake rewrite",
            self_rating=4,
        )
        == 29
    )  # 2/7: one topic plus the rating
    assert (
        progress_for(
            self_rating=4, employee_overall_comments="Steady year"
        )
        == 29
    )
    assert (
        progress_for(
            self_rating=4,
            employee_overall_comments="Steady year",
            prior_manager_review=False,
        )
        == 43
    )  # 3/7: the gate counts, any answer counts it


def test_whitespace_only_answers_do_not_read_as_progress() -> None:
    assert (
        progress_for(
            q1_employee_response="   ",
            employee_overall_comments="\n\t",
        )
        == 0
    )


def test_deadline_facts_read_the_calendar() -> None:
    from app.services.self_evaluation import submission_deadline_facts

    today = datetime.datetime.now(datetime.UTC).date()
    days_left, passed = submission_deadline_facts(CYCLE)
    assert (days_left, passed) == ((CYCLE.submission_deadline.date() - today).days, False)

    days_gone, passed_gone = submission_deadline_facts(PASSED_CYCLE)
    assert days_gone < 0
    assert passed_gone is True
