"""The manager's Submit: one POST closes the manager's evaluation of a
submitted reportee — the lifecycle word becomes MANAGER_EVALUATION_COMPLETED,
both sides' goal-sheet editing locks behind it, and nothing reopens. The
required slots (manager rating + overall comment + the promotion verdict,
justified on a YES) and every refusal shape ride the same stubbed client
the commitment tests build."""

import datetime

from tests.evaluation_fixtures import MANAGER_OPEN_CYCLE, PASSED_CYCLE
from tests.test_commitment_comments import (
    EMPLOYEE,
    MANAGER_IDENTITY,
    make_client,
    submitted_row,
)


def ready_row(overrides: dict[str, object] | None = None) -> object:
    values: dict[str, object] = {
        "manager_rating": 4,
        "manager_overall_comments": "A strong year.",
        "promotion_recommendation": "NO",
        "promotion_justification": "",
        "q1_manager_comments": "Drove the intake rewrite.",
        "q2_manager_comments": "Dependable on the core paths.",
        "q3_manager_comments": "Grows into design reviews.",
        "q4_manager_comments": "Mentors the juniors well.",
    }
    values.update(overrides or {})
    return submitted_row(values)


def submit_review(client) -> object:
    return client.post(
        f"/api/manager/reportees/{EMPLOYEE.employee_id}/submit-review",
        headers=MANAGER_IDENTITY,
    )


def test_submit_marks_the_review_done() -> None:
    row = ready_row()
    client, repo = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 200
    assert response.json()["status"] == "manager_evaluation_completed"
    assert repo.row.status == "MANAGER_EVALUATION_COMPLETED"


def test_submit_refused_without_the_rating() -> None:
    row = ready_row({"manager_rating": None})
    client, _ = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 409
    assert response.json()["code"] == "review_incomplete"


def test_submit_refused_without_the_overall_words() -> None:
    row = ready_row({"manager_overall_comments": "   "})
    client, _ = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 409
    assert response.json()["code"] == "review_incomplete"


def test_resubmit_works_while_the_window_is_open() -> None:
    client, repo = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=ready_row())
    assert submit_review(client).status_code == 200

    response = submit_review(client)

    assert response.status_code == 200
    assert repo.row.status == "MANAGER_EVALUATION_COMPLETED"


def test_resubmit_refused_once_the_window_closes() -> None:
    client, repo = make_client(cycle=PASSED_CYCLE, evaluation_row=ready_row())
    assert submit_review(client).status_code == 200

    response = submit_review(client)

    assert response.status_code == 409
    assert response.json()["code"] == "review_done_locked"
    assert repo.row.status == "MANAGER_EVALUATION_COMPLETED"


def test_submit_refused_while_the_employee_still_owns_the_sheet() -> None:
    row = submitted_row(
        {
            "status": "SELF_EVALUATION_IN_PROGRESS",
            "employee_signed_at": None,
            "manager_rating": 4,
            "manager_overall_comments": "A strong year.",
        }
    )
    client, _ = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 409
    assert response.json()["code"] == "review_not_completed"


def test_first_save_opens_the_manager_stage() -> None:
    row = submitted_row()
    assert row.status == "SELF_EVALUATION_COMPLETED"
    client, repo = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = client.patch(
        f"/api/manager/reportees/{EMPLOYEE.employee_id}/manager-comments",
        json={
            "managerComments": {
                "contribution": "Led well.",
                "strengths": "",
                "development": "",
                "support": "",
            }
        },
        headers=MANAGER_IDENTITY,
    )

    assert response.status_code == 200
    assert response.json()["status"] == "manager_evaluation_in_progress"
    assert repo.row.status == "MANAGER_EVALUATION_IN_PROGRESS"
    assert repo.row.manager_started_at is not None


def test_submit_refused_without_the_promotion_answer() -> None:
    row = ready_row({"promotion_recommendation": None})
    client, _ = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 409
    assert response.json()["code"] == "review_incomplete"
    assert "promotion" in response.json()["detail"]


def test_submit_refused_on_a_yes_without_the_justification() -> None:
    row = ready_row({"promotion_recommendation": "YES", "promotion_justification": "   "})
    client, _ = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 409
    assert response.json()["code"] == "review_incomplete"
    assert "justification" in response.json()["detail"]


def test_submit_accepts_a_justified_yes() -> None:
    row = ready_row(
        {
            "promotion_recommendation": "YES",
            "promotion_justification": "Consistently delivered beyond scope this cycle.",
        }
    )
    client, repo = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 200
    assert repo.row.status == "MANAGER_EVALUATION_COMPLETED"
    assert repo.row.promotion_recommendation == "YES"


def test_submit_refused_without_the_question_comments() -> None:
    row = ready_row({"q1_manager_comments": None, "q3_manager_comments": "   "})
    client, _ = make_client(cycle=MANAGER_OPEN_CYCLE, evaluation_row=row)

    response = submit_review(client)

    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "review_incomplete"
    assert "contribution" in body["detail"]
    assert "development" in body["detail"]
