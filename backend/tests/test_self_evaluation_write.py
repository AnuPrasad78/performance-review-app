"""PATCH /api/evaluations/me and POST /api/evaluations/me/submit contracts:
presence-shaped partial saves, the freeze rules, submission completeness, and
the deadline guard. Repositories are stubbed, so no database is involved."""

import datetime
import re

import pytest

from app.core.config import Settings
from app.services import mail
from tests.evaluation_fixtures import (
    CYCLE,
    GOAL_PASSED_CYCLE,
    IDENTITY,
    PASSED_CYCLE,
    evaluation,
    make_client,
    save,
    submit,
)


def full_answers() -> dict[str, str]:
    return {
        "contribution": "Delivered the intake rewrite.",
        "strengths": "Data modeling holds up.",
        "development": "Deep Kafka work.",
        "support": "Design reviews.",
    }


def complete_row() -> object:
    from tests.evaluation_fixtures import evaluation

    answers = full_answers()
    return evaluation(
        "SELF_EVALUATION_IN_PROGRESS",
        q1_employee_response=answers["contribution"],
        q2_employee_response=answers["strengths"],
        q3_employee_response=answers["development"],
        q4_employee_response=answers["support"],
        self_rating=4,
        employee_overall_comments="Strong year.",
        prior_manager_review=True,
        forward_commitments=[
            {"commitment": "Own the intake rewrite", "support": "Lead mentoring"},
            {"commitment": "N/A (Not Applicable)", "support": "N/A (Not Applicable)"},
            {"commitment": "N/A (Not Applicable)", "support": "N/A (Not Applicable)"},
        ],
    )


def test_first_partial_save_opens_the_row_in_progress() -> None:
    # responses is a field-level unit: the saving page always holds all four
    # topics, so the patch carries the complete map (boundary validates it).
    client, evaluations = make_client()
    response = save(client, {"responses": full_answers()})

    assert response.status_code == 200
    assert response.json()["responses"]["contribution"] == "Delivered the intake rewrite."
    assert evaluations.row is not None
    assert evaluations.row.status == "SELF_EVALUATION_IN_PROGRESS"
    assert evaluations.row.q1_employee_response == "Delivered the intake rewrite."


def test_first_save_writes_the_email_display_mirror() -> None:
    # The deployed schema (pr_0007_email_display_mirror) requires the
    # denormalized email on create; a row written without it 500s at the
    # storage layer — the regression that left freshly deleted accounts
    # unsaveable and unsendable.
    client, evaluations = make_client()

    response = save(client, {"responses": full_answers()})

    assert response.status_code == 200
    assert evaluations.row is not None
    assert evaluations.row.email == "asha_menon@emids.com"


def test_partial_saves_replace_only_the_members_they_carry() -> None:
    row = __import__("tests.evaluation_fixtures", fromlist=["evaluation"]).evaluation(
        "SELF_EVALUATION_IN_PROGRESS", q1_employee_response="Preexisting answer."
    )
    client, evaluations = make_client(evaluation_row=row)

    response = save(client, {"selfRating": 3})

    assert response.status_code == 200
    payload = response.json()
    assert payload["overallRating"] == 3
    # Presence semantics: an absent answer stands untouched.
    assert payload["responses"]["contribution"] == "Preexisting answer."
    assert payload["overallSummary"] == ""
    assert evaluations.row.q1_employee_response == "Preexisting answer."


def test_an_empty_patch_is_an_error() -> None:
    client, _ = make_client()
    response = save(client, {})
    assert response.status_code == 400
    assert response.json()["code"] == "empty_update"


def test_self_rating_outside_the_scale_is_rejected() -> None:
    client, _ = make_client()
    response = save(client, {"selfRating": 6})
    assert response.status_code == 400
    assert response.json()["code"] == "self_rating_range"


def test_commitments_up_to_the_cap_save() -> None:
    client, evaluations = make_client()
    body = {
        "forwardCommitments": [
            {"commitment": f"#{index}", "support": ""}
            for index in range(1, 11)
        ],
    }
    response = save(client, body)
    assert response.status_code == 200
    assert evaluations.row is not None
    assert len(evaluations.row.forward_commitments) == 10


def test_more_commitments_than_the_cap_is_rejected() -> None:
    client, _ = make_client()
    body = {
        "forwardCommitments": [
            {"commitment": f"#{index}", "support": ""}
            for index in range(1, 12)
        ],
    }
    response = save(client, body)
    assert response.status_code == 400
    assert response.json()["code"] == "commitment_cap_exceeded"


def test_submitted_answers_are_frozen() -> None:
    client, _ = make_client(evaluation_row=evaluation("SELF_EVALUATION_COMPLETED"))
    response = save(client, {"responses": full_answers()})
    assert response.status_code == 409
    assert response.json()["code"] == "review_frozen"


def test_the_gate_answer_is_a_frozen_member_after_submit() -> None:
    client, _ = make_client(evaluation_row=evaluation("SELF_EVALUATION_COMPLETED"))
    response = save(client, {"priorManagerReview": False})
    assert response.status_code == 409
    assert response.json()["code"] == "review_frozen"


def test_the_gate_answer_is_an_employee_member_of_the_patch() -> None:
    # The prior-manager-review choice is employee-owned content like any
    # other: the patch member exists, the row stores bools, and the read
    # echoes it so any browser renders the chips pressed or empty.
    client, evaluations = make_client()
    response = save(client, {"priorManagerReview": True})
    assert response.status_code == 200
    assert response.json()["priorManagerReview"] is True
    assert evaluations.row.prior_manager_review is True


def test_manager_phase_rows_stay_frozen_for_the_employee() -> None:
    # The manager window's words are all past the active pair: answers and
    # rating stay locked no matter how far the review advanced.
    for word in ("IN_MANAGER_REVIEW", "MANAGER_EVALUATION_IN_PROGRESS", "MANAGER_EVALUATION_COMPLETED"):
        client, _ = make_client(evaluation_row=evaluation(word))
        response = save(client, {"selfRating": 4})
        assert response.status_code == 409, word
        assert response.json()["code"] == "review_frozen", word


def test_commitments_stay_editable_until_the_goal_deadline() -> None:
    client, evaluations = make_client(
        evaluation_row=evaluation("SELF_EVALUATION_COMPLETED")
    )
    response = save(
        client,
        {
            "forwardCommitments": [
                {"commitment": "Own the 2027 intake rewrite", "support": "Lead mentoring"},
            ],
        },
    )
    assert response.status_code == 200
    assert response.json()["commitmentsEditable"] is True
    assert evaluations.row.forward_commitments == [
        {"commitment": "Own the 2027 intake rewrite", "support": "Lead mentoring"}
    ]


def test_commitments_lock_after_the_manager_window() -> None:
    client, _ = make_client(
        cycle=PASSED_CYCLE,
        evaluation_row=evaluation("MANAGER_EVALUATION_COMPLETED"),
    )
    response = save(
        client,
        {"forwardCommitments": [{"commitment": "Late change", "support": ""}]},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "commitments_locked"


def test_commitments_lock_on_the_goal_deadline_while_the_manager_window_stays_open() -> None:
    client, _ = make_client(
        cycle=GOAL_PASSED_CYCLE,
        evaluation_row=evaluation("MANAGER_EVALUATION_COMPLETED"),
    )
    response = save(
        client,
        {"forwardCommitments": [{"commitment": "Late change", "support": ""}]},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "commitments_locked"


def test_read_reports_the_lock_so_the_ui_never_rederives_the_window() -> None:
    client, _ = make_client(
        cycle=PASSED_CYCLE,
        evaluation_row=evaluation("MANAGER_EVALUATION_COMPLETED"),
    )

    response = client.get("/api/evaluations/me", headers=IDENTITY)

    assert response.status_code == 200
    assert response.json()["commitmentsEditable"] is False


def test_not_started_row_advances_on_first_save() -> None:
    # The remap's word for "opened but nothing saved": the first content that
    # lands starts the lifecycle, exactly like a fresh row's creation does.
    client, evaluations = make_client(evaluation_row=evaluation("NOT_STARTED"))
    response = save(client, {"selfRating": 4})

    assert response.status_code == 200
    assert evaluations.row.status == "SELF_EVALUATION_IN_PROGRESS"


def test_submit_needs_a_started_review() -> None:
    client, _ = make_client()
    response = submit(client)
    assert response.status_code == 409
    assert response.json()["code"] == "evaluation_not_started"


def test_never_saved_row_refuses_submit_the_same_word() -> None:
    # NOT_STARTED carries nothing to submit: the same not-started envelope a
    # missing row gets, because both are "the review has no content yet".
    client, _ = make_client(evaluation_row=evaluation("NOT_STARTED"))
    response = submit(client)
    assert response.status_code == 409
    assert response.json()["code"] == "evaluation_not_started"


def test_submit_requires_every_piece() -> None:
    client, _ = make_client(
        evaluation_row=evaluation(
            "SELF_EVALUATION_IN_PROGRESS", q1_employee_response="Only one answer exists."
        )
    )
    response = submit(client)
    assert response.status_code == 400
    payload = response.json()
    assert payload["code"] == "submission_incomplete"
    for missing in [
        "strengths",
        "development",
        "support",
        "self rating",
        "overall comments",
        "prior manager review",
    ]:
        assert missing in payload["detail"]
    assert "forward commitments" not in payload["detail"]


def test_submit_admits_blank_and_na_cells_as_the_no_report() -> None:
    # N/A is the sheet's admitted no-report — the rows' placeholder itself, and
    # what the row renders for a blank cell — so a baseline of filled, blank
    # and placeholder rows submits fine.
    client, _ = make_client(
        evaluation_row=complete_row(),
    )
    body = {
        "forwardCommitments": [
            {"commitment": "Own the intake rewrite", "support": "Lead mentoring"},
            {"commitment": "N/A (Not Applicable)", "support": ""},
            {"commitment": "", "support": ""},
        ],
        "selfRating": 4,
        "overallSummary": "Strong year.",
    }
    response = save(client, body)
    assert response.status_code == 200

    response = submit(client)
    assert response.status_code == 200


def test_submit_waits_for_the_declared_prior_manager_document() -> None:
    """A Yes on the gate makes its document part of "complete": without an
    attachment the submit refuses, and once one exists the same submit goes
    through — an answer with no evidence is not a finished review."""
    client, evaluations = make_client(
        evaluation_row=complete_row(),
        documents=[],
    )

    blocked = submit(client)
    assert blocked.status_code == 400
    assert blocked.json()["code"] == "prior_manager_document_missing"
    assert "Attach the prior manager review document" in blocked.json()["detail"]
    assert evaluations.row.status == "SELF_EVALUATION_IN_PROGRESS"


def test_submit_passes_once_the_prior_manager_document_exists() -> None:
    client, _ = make_client(evaluation_row=complete_row())

    response = submit(client)

    assert response.status_code == 200


def test_submit_completes_the_review() -> None:
    client, evaluations = make_client(evaluation_row=complete_row())
    response = submit(client)

    assert response.status_code == 200
    assert response.json()["employeeSignedAt"] is not None
    assert evaluations.row.status == "SELF_EVALUATION_COMPLETED"
    assert evaluations.row.employee_signed_at is not None


def test_submit_mails_the_receipt_to_the_roster_address(monkeypatch) -> None:
    captured: dict = {}

    async def fake_token(_settings: object) -> str:
        return "token-stub"

    def fake_send(url: str, headers: dict, payload: dict) -> None:
        captured["url"] = url
        captured["payload"] = payload

    monkeypatch.setattr("app.services.mail._acquire_token", fake_token)
    monkeypatch.setattr("app.services.mail._send_sync", fake_send)
    client, _ = make_client(
        evaluation_row=complete_row(),
        settings=Settings(
            database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
            mail_sender_address="noreply@emids.com",
        ),
    )

    response = submit(client)

    assert response.status_code == 200
    message = captured["payload"]["message"]
    assert captured["url"].startswith("https://graph.microsoft.com")
    assert message["toRecipients"][0]["emailAddress"]["address"] == "asha_menon@emids.com"
    assert "2026" in message["subject"]


def test_submit_stamps_the_receipt_in_the_browsers_zone(monkeypatch) -> None:
    captured: dict = {}

    async def fake_token(_settings: object) -> str:
        return "token-stub"

    def fake_send(url: str, headers: dict, payload: dict) -> None:
        captured["payload"] = payload

    monkeypatch.setattr("app.services.mail._acquire_token", fake_token)
    monkeypatch.setattr("app.services.mail._send_sync", fake_send)
    client, _ = make_client(
        evaluation_row=complete_row(),
        settings=Settings(
            database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
            mail_sender_address="noreply@emids.com",
        ),
    )

    response = submit(client, {"clientTimezone": "Asia/Kolkata"})

    assert response.status_code == 200
    content = captured["payload"]["message"]["body"]["content"]
    # The submitter's own wall clock, am/pm — never a "UTC" suffix.
    assert re.search(
        r"at \d{1,2}:\d{2} (am|pm)", content
    ), content
    assert "UTC" not in content


def test_submit_accepts_the_chrome_zone_alias(monkeypatch) -> None:
    # Chrome reports legacy IANA links ("Asia/Calcutta", not "Asia/Kolkata");
    # the shipped tzdata package carries them — a live submission must not
    # die in validation on a name the browser is right to send.
    captured: dict = {}

    async def fake_token(_settings: object) -> str:
        return "token-stub"

    def fake_send(url: str, headers: dict, payload: dict) -> None:
        captured["payload"] = payload

    monkeypatch.setattr("app.services.mail._acquire_token", fake_token)
    monkeypatch.setattr("app.services.mail._send_sync", fake_send)
    client, _ = make_client(
        evaluation_row=complete_row(),
        settings=Settings(
            database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
            mail_sender_address="noreply@emids.com",
        ),
    )

    response = submit(client, {"clientTimezone": "Asia/Calcutta"})

    assert response.status_code == 200
    assert "IST" not in captured["payload"]["message"]["body"]["content"]
    assert re.search(r"at \d{1,2}:\d{2} (am|pm)", captured["payload"]["message"]["body"]["content"])


def test_submit_rejects_an_unknown_timezone() -> None:
    # The zone never reaches the mail: it is validated at the boundary, so a
    # tampered client gets 422 instead of a silently wrong receipt stamp.
    client, evaluations = make_client(evaluation_row=complete_row())

    response = submit(client, {"clientTimezone": "Mars/Olympus"})

    assert response.status_code == 422
    assert evaluations.row.status == "SELF_EVALUATION_IN_PROGRESS"


def test_a_mail_outage_does_not_fail_the_submit(monkeypatch) -> None:
    async def fake_token(_settings: object) -> str:
        return "token-stub"

    def boom(url: str, headers: dict, payload: dict) -> None:
        raise mail.MailDeliveryError("down")

    monkeypatch.setattr("app.services.mail._acquire_token", fake_token)
    monkeypatch.setattr("app.services.mail._send_sync", boom)
    client, evaluations = make_client(
        evaluation_row=complete_row(),
        settings=Settings(
            database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
            mail_sender_address="noreply@emids.com",
        ),
    )

    response = submit(client)

    assert response.status_code == 200
    assert evaluations.row.status == "SELF_EVALUATION_COMPLETED"


def test_disabled_mail_config_runs_the_submit_silent(monkeypatch) -> None:
    # Blank sender (the default everywhere except a mail-wired deployment):
    # the Graph exchange must never start for the submit to stay unaffected.
    async def refuse(_settings: object) -> str:
        pytest.fail("a disabled mail config must not touch Graph")

    monkeypatch.setattr("app.services.mail._acquire_token", refuse)
    client, _ = make_client(evaluation_row=complete_row())

    response = submit(client)

    assert response.status_code == 200


def test_submit_lands_on_an_already_submitted_review() -> None:
    client, _ = make_client(evaluation_row=evaluation("SELF_EVALUATION_COMPLETED"))
    response = submit(client)
    assert response.status_code == 409
    assert response.json()["code"] == "already_submitted"


def test_submit_refuses_every_manager_phase_word() -> None:
    # A review under (or past) manager review is closed to the employee.
    for word in ("IN_MANAGER_REVIEW", "MANAGER_EVALUATION_IN_PROGRESS", "MANAGER_EVALUATION_COMPLETED"):
        client, _ = make_client(evaluation_row=evaluation(word))
        response = submit(client)
        assert response.status_code == 409, word
        assert response.json()["code"] == "already_submitted", word


def test_submit_after_the_deadline_is_refused() -> None:
    client, _ = make_client(cycle=PASSED_CYCLE, evaluation_row=complete_row())
    response = submit(client)
    assert response.status_code == 403
    assert response.json()["code"] == "submission_deadline_passed"


def test_patch_of_an_open_review_after_the_deadline_is_refused() -> None:
    client, evaluations = make_client(cycle=PASSED_CYCLE, evaluation_row=complete_row())
    response = save(client, {"responses": full_answers()})

    assert response.status_code == 403
    assert response.json()["code"] == "submission_deadline_passed"
    # The refusal precedes every write: the stub keeps the untouched row.
    assert evaluations.row.q1_employee_response == full_answers()["contribution"]
    assert evaluations.row.employee_overall_comments == "Strong year."


def test_get_after_the_deadline_stays_readable_for_the_closed_screen() -> None:
    from tests.evaluation_fixtures import read

    client, _ = make_client(cycle=PASSED_CYCLE, evaluation_row=complete_row())
    response = read(client)

    assert response.status_code == 200
    payload = response.json()
    assert payload["deadlinePassed"] is True
    assert payload["commitmentsEditable"] is False


def test_cycle_reference_stays_shared() -> None:
    # The window variants come from one source so the rule tests and read
    # tests cannot drift apart.
    assert PASSED_CYCLE.manager_review_end < CYCLE.manager_review_end
    # The goal-past variant isolates the goal date: its manager window is
    # still open while the goal deadline is already gone.
    assert GOAL_PASSED_CYCLE.goal_submission_deadline < datetime.date.today()
    assert datetime.date.today() < GOAL_PASSED_CYCLE.manager_review_end
    assert PASSED_CYCLE.goal_submission_deadline < CYCLE.goal_submission_deadline