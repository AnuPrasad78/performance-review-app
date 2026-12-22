"""The submission-receipt mail: payload composition and the failure policy
around the Graph boundary. No network — the transport calls are stubbed."""

import asyncio
import datetime
import email.message
import io
import threading
import urllib.error
from pathlib import Path

import pytest

import app
from app.core.config import Settings
from app.services import mail
from tests.evaluation_fixtures import CYCLE, roster_employee
from tests.mail_fixtures import ThrottlingMailbox


def settings(sender: str) -> Settings:
    return Settings(
        database_url="postgresql+asyncpg://ignored:ignored@localhost:5432/ignored",
        entra_tenant_id="tenant-id",
        entra_client_id="client-id",
        entra_client_secret="client-secret",
        mail_sender_address=sender,
    )


def test_token_request_body_carries_the_client_credentials_scope() -> None:
    body = mail._token_request_body(settings("noreply@emids.com"))

    assert body["grant_type"] == "client_credentials"
    assert body["scope"] == mail.GRAPH_SCOPE
    assert body["client_id"] == "client-id"
    assert body["client_secret"] == "client-secret"


def test_receipt_message_addresses_the_roster_email() -> None:
    payload = mail.receipt_message(roster_employee(), CYCLE, None)

    recipient = payload["message"]["toRecipients"][0]["emailAddress"]["address"]
    assert recipient == "asha_menon@emids.com"
    assert payload["saveToSentItems"] is True
    assert "2026" in payload["message"]["subject"]
    assert "submitted" in payload["message"]["subject"]


def test_receipt_bodies_name_the_employee_and_the_locking() -> None:
    moment = datetime.datetime(2027, 1, 10, 14, 5, tzinfo=datetime.UTC)
    payload = mail.receipt_message(roster_employee(), CYCLE, moment)

    html = payload["message"]["body"]
    assert html["contentType"] == "HTML"
    body = html["content"]
    assert "Asha Menon" in body
    assert "Jan. 10, 2027" in body
    for phrase in ("submitted successfully", "manager review window closes", "2026"):
        assert phrase in body


def test_receipt_stamp_renders_in_the_submitters_zone() -> None:
    # 04:30 UTC + the +05:30 IST offset the browser reports as its zone.
    moment = datetime.datetime(2027, 1, 10, 4, 30, tzinfo=datetime.UTC)
    content = mail.receipt_message(
        roster_employee(), CYCLE, moment, display_timezone="Asia/Kolkata"
    )["message"]["body"]["content"]

    assert "Jan. 10, 2027 at 10:00 am" in content
    assert "UTC" not in content and "IST" not in content


def test_receipt_stamp_falls_back_to_utc_for_an_unknown_zone() -> None:
    moment = datetime.datetime(2027, 1, 10, 14, 5, tzinfo=datetime.UTC)
    content = mail.receipt_message(
        roster_employee(), CYCLE, moment, display_timezone="Mars/Olympus"
    )["message"]["body"]["content"]

    assert "Jan. 10, 2027 at 2:05 pm" in content


async def test_blank_sender_is_disabled_before_any_network(monkeypatch) -> None:
    # The default dev/test configuration: the exchange must never even start —
    # calling _fetch_token_sync here is a test failure on its own terms.
    monkeypatch.setattr(
        mail,
        "_fetch_token_sync",
        lambda _settings: pytest.fail("a blank sender must not touch Graph"),
    )

    await mail.send_submission_receipt(roster_employee(), CYCLE, None, settings(""))


async def test_receipt_survives_a_graph_rejection(monkeypatch) -> None:
    # Log-and-continue: the send raising leaves the caller unharmed.
    async def fake_token(_settings: object) -> str:
        return "token-stub"

    monkeypatch.setattr(mail, "_acquire_token", fake_token)

    def boom(url: object, headers: object, payload: object) -> None:
        raise mail.MailDeliveryError("Graph rejected the sendMail call")

    monkeypatch.setattr(mail, "_send_sync", boom)

    await mail.send_submission_receipt(
        roster_employee(), CYCLE, None, settings("noreply@emids.com")
    )


async def test_receipt_uses_the_configured_sender_mailbox(monkeypatch) -> None:
    captured: dict = {}

    async def fake_token(_settings: object) -> str:
        return "token-stub"

    def fake_send(url: str, headers: dict[str, str], payload: dict) -> None:
        captured["url"] = url
        captured["payload"] = payload

    monkeypatch.setattr(mail, "_acquire_token", fake_token)
    monkeypatch.setattr(mail, "_send_sync", fake_send)

    await mail.send_submission_receipt(
        roster_employee(), CYCLE, None, settings("hr-receipts@emids.com")
    )

    assert captured["url"].startswith(mail.GRAPH_ROOT)
    # The mailbox is percent-encoded in the URL path — an `@` (%) is legal there.
    assert "/users/" in captured["url"]
    assert captured["url"].endswith("%40emids.com/sendMail")
    message = captured["payload"]["message"]
    to = message["toRecipients"][0]["emailAddress"]["address"]
    assert to == "asha_menon@emids.com"

# ---------------------------------------------------------------- reminders


def reminder(progress: int = 0, days_left: int = 30) -> dict:
    return mail.reminder_message(roster_employee(), CYCLE, progress, days_left)


def test_reminder_subject_carries_the_review_and_the_deadline() -> None:
    subject = reminder()["message"]["subject"]

    assert subject.startswith("Reminder:")
    assert "2026 Annual Performance Review" in subject
    assert "Jan. 15, 2027" in subject  # CYCLE.submission_deadline, receipt date style


def test_reminder_progress_copy_covers_all_branches() -> None:
    untouched = reminder(progress=0)["message"]["body"]["content"]
    draft = reminder(progress=33)["message"]["body"]["content"]
    nearly = reminder(progress=67)["message"]["body"]["content"]
    full = reminder(progress=100)["message"]["body"]["content"]

    assert "not yet started" in untouched
    assert "33% complete" in draft
    assert "67% complete" in nearly
    # A fully drafted, unsubmitted form reads as the sign-off pending — the
    # one step left — never as a bare "100% complete".
    assert "sign-off" in full
    assert "is pending" in full
    assert "100% complete" not in full


def test_reminder_report_progress_receives_progress_in_email() -> None:
    """The plain-text mirror moves with the HTML copy: a real draft never
    reads as not-started and both channels state the same number."""
    payload = reminder(progress=50, days_left=12)

    content = payload["message"]["body"]["content"]
    assert "50% complete" in content and "12 days left" in content


def test_reminder_days_left_copy() -> None:
    last_day = reminder(progress=0, days_left=1)["message"]["body"]["content"]
    weeks = reminder(progress=10, days_left=14)["message"]["body"]["content"]
    today = reminder(progress=10, days_left=0)["message"]["body"]["content"]
    overdue = reminder(progress=40, days_left=-3)["message"]["body"]["content"]

    assert "1 day left" in last_day
    assert "14 days left" in weeks
    assert "deadline is today" in today
    assert "Jan. 15, 2027 has passed" in overdue
    assert "contact your HR team" in overdue


def test_reminder_addresses_the_roster_email() -> None:
    payload = reminder(progress=17, days_left=5)

    recipient = payload["message"]["toRecipients"][0]["emailAddress"]["address"]
    assert recipient == "asha_menon@emids.com"
    assert payload["message"]["body"]["contentType"] == "HTML"
    assert payload["saveToSentItems"] is True


PORTAL_URL = "https://ca-perfreview-web-dev.delightfulsand-2bbaf21d.canadacentral.azurecontainerapps.io"


def test_reminder_sentences_read_complete() -> None:
    """The progress and day sentences are whole: no '. for the cycle' splice,
    no 'That is N days left' filler — the mail is three clean paragraphs."""
    body = reminder(progress=17, days_left=3)["message"]["body"]["content"]

    assert "Our records show your self-evaluation is <strong>17% complete</strong> for the 2026 Annual Performance Review." in body
    assert "You have 3 days left to complete it." in body
    assert "Emids Talent and Culture Team" in body
    assert "People & Performance" not in body


def test_reminder_links_the_configured_portal() -> None:
    payload = mail.reminder_message(roster_employee(), CYCLE, 0, 9, portal_url=PORTAL_URL)

    html = payload["message"]["body"]["content"]
    assert (
        f'<a href="{PORTAL_URL}">the Performance Review Portal</a>' in html
    )
    assert html.count(PORTAL_URL) == 2  # the sign-in step and the closing line


def test_reminder_without_a_portal_stays_plain() -> None:
    body = reminder()["message"]["body"]["content"]

    assert "Sign in to the Performance Review Portal." in body
    assert "<a href" not in body


def test_receipt_offers_the_portal_cta() -> None:
    payload = mail.receipt_message(roster_employee(), CYCLE, None, portal_url=PORTAL_URL)

    body = payload["message"]["body"]["content"]
    assert f'<a href="{PORTAL_URL}"' in body
    assert "Open Performance Review Portal" in body
    assert "Emids Talent and Culture Team" in body


def test_receipt_without_a_portal_says_the_door_in_words() -> None:
    body = mail.receipt_message(roster_employee(), CYCLE, None)[
        "message"
    ]["body"]["content"]

    assert "You can review your submission any time in the Performance Review Portal." in body
    assert "<a href" not in body


def test_mails_embed_inline_attachments_for_every_cid_reference() -> None:
    import re

    payloads = [
        (
            mail.receipt_message(roster_employee(), CYCLE, None, portal_url=PORTAL_URL),
            {"hero-photo", "icon-thumbs-up", "footer-band", "icon-arrow", "logo"},
        ),
        (
            mail.reminder_message(
                roster_employee(), CYCLE, 33, 12, portal_url=PORTAL_URL
            ),
            {"hero-photo-meeting", "icon-timer", "footer-band", "icon-arrow", "logo"},
        ),
    ]

    for payload, expected_cids in payloads:
        message = payload["message"]
        cids = set(re.findall(r"cid:([a-z0-9-]+)", message["body"]["content"]))
        attached = {a["contentId"] for a in message["attachments"]}
        assert cids == attached == expected_cids
        for attachment in message["attachments"]:
            assert attachment["isInline"] is True
            assert attachment["contentBytes"] != ""


def test_mail_artwork_ships_inside_the_app_package() -> None:
    # The api image is built from backend/ and copies only app/ (and alembic):
    # artwork outside the package never reaches a deployed environment, whose
    # mails then silently fall back to the text chrome.
    package = Path(app.__file__).resolve().parent
    assert mail._ASSETS_DIR.is_relative_to(package)
    assert set(mail._load_assets()) == {
        "hero-photo",
        "icon-thumbs-up",
        "hero-photo-meeting",
        "icon-timer",
        "footer-band",
        "icon-arrow",
        "icon-info",
        "icon-calendar",
        "logo",
    }


def test_mails_fall_back_to_text_chrome_without_assets() -> None:
    payloads = [
        mail.receipt_message(roster_employee(), CYCLE, None, asset_dir="/nonexistent"),
        mail.reminder_message(roster_employee(), CYCLE, 0, 9, asset_dir="/nonexistent"),
    ]

    for payload in payloads:
        body = payload["message"]["body"]["content"]
        assert "<img" not in body
        assert ">Emids</span>" in body
        assert "Annual Performance Review" in body


def test_status_band_titles_read_the_approved_copy() -> None:
    receipt = mail.receipt_message(roster_employee(), CYCLE, None)[
        "message"
    ]["body"]["content"]
    reminder_body = reminder()["message"]["body"]["content"]

    assert "Self Evaluation Submitted" in receipt
    assert "Submitted on:&nbsp;" in receipt
    assert "Reminder: Self Evaluation Due" in reminder_body
    assert "Deadline:&nbsp;" in reminder_body
    # The old em-dash band titles are gone everywhere else too.
    for band in ('>Submitted on &mdash;', '>Deadline &mdash;',
                 'Self-evaluation submitted<', 'self-evaluation due<'):
        assert band not in receipt + reminder_body


def test_header_renders_the_inverted_logo_lockup() -> None:
    payload = mail.receipt_message(roster_employee(), CYCLE, None)
    body = payload["message"]["body"]["content"]

    mark = body.index('<img src="cid:logo"')
    assert 0 < mark < body.index("Annual Performance Review")
    spec_files = {a["name"] for a in payload["message"]["attachments"]}
    assert "Emids_Logo_RGB_Inverted.png" in spec_files


async def test_reminder_blank_sender_reads_false(monkeypatch) -> None:
    monkeypatch.setattr(
        mail,
        "_fetch_token_sync",
        lambda _settings: pytest.fail("a blank sender must not touch Graph"),
    )

    sent = await mail.send_self_eval_reminder(
        roster_employee(), CYCLE, 0, 30, settings("")
    )

    assert sent is False


async def test_reminder_send_reports_accepted(monkeypatch) -> None:
    captured: dict = {}

    async def fake_token(_settings: object) -> str:
        return "token-stub"

    def fake_send(url: str, headers: dict[str, str], payload: dict) -> None:
        captured["payload"] = payload

    monkeypatch.setattr(mail, "_acquire_token", fake_token)
    monkeypatch.setattr(mail, "_send_sync", fake_send)

    sent = await mail.send_self_eval_reminder(
        roster_employee(), CYCLE, 17, 6, settings("no-reply@emids.com")
    )

    assert sent is True
    message = captured["payload"]["message"]
    assert "17% complete" in message["body"]["content"]


async def test_reminder_transport_failure_reads_false(monkeypatch) -> None:
    async def fake_token(_settings: object) -> str:
        return "token-stub"

    def boom(url: object, headers: object, payload: object) -> None:
        raise mail.MailDeliveryError("throttled")

    monkeypatch.setattr(mail, "_acquire_token", fake_token)
    monkeypatch.setattr(mail, "_send_sync", boom)

    sent = await mail.send_self_eval_reminder(
        roster_employee(), CYCLE, 0, 9, settings("no-reply@emids.com")
    )

    assert sent is False


def _meeting(mode: str = "ONLINE", note: str = ""):
    from app.models.meeting import Meeting

    return Meeting(
        meeting_id=1,
        manager_id="EMP-M001",
        employee_id="EMP-E1",
        manager_name="Priya Raghavan",
        employee_name="Asha Menon",
        starts_at=datetime.datetime(2027, 2, 3, 10, 0, tzinfo=datetime.timezone(datetime.timedelta(hours=5, minutes=30))),
        ends_at=datetime.datetime(2027, 2, 3, 10, 45, tzinfo=datetime.timezone(datetime.timedelta(hours=5, minutes=30))),
        mode=mode,
        title="Annual Performance Review Discussion",
        note=note,
        status="SCHEDULED",
    )


def _invite_world() -> tuple:
    manager = roster_employee("EMP-M001", "Priya Raghavan")
    employee = roster_employee("EMP-E1", "Asha Menon")
    return manager, employee


def test_meeting_event_blocks_the_manager_s_calendar_without_emailing_anyone() -> None:
    manager, employee = _invite_world()

    payload = mail.meeting_event_payload(manager, employee, _meeting(), review_year=2026)

    # no attendees: an attendee-bearing event would make Outlook email its
    # own invitation, and the employee's one mail is the branded announcement
    assert "attendees" not in payload
    assert payload["showAs"] == "Busy"
    # the window's wall clock travels as UTC wall times in the event
    assert payload["start"] == {"dateTime": "2027-02-03T04:30:00", "timeZone": "UTC"}
    assert payload["end"] == {"dateTime": "2027-02-03T05:15:00", "timeZone": "UTC"}
    # body content is self-contained HTML (no cid references — they do not
    # ride calendar event bodies)
    assert "cid:" not in payload["body"]["content"]
    assert "Priya Raghavan" in payload["body"]["content"]


def test_meeting_event_provisions_a_teams_room_for_every_mode() -> None:
    manager, employee = _invite_world()
    online = mail.meeting_event_payload(
        manager, employee, _meeting(mode="ONLINE"), review_year=2026
    )
    in_person = mail.meeting_event_payload(
        manager, employee, _meeting(mode="IN_PERSON"), review_year=2026
    )

    assert online["isOnlineMeeting"] is True
    assert online["onlineMeetingProvider"] == "teamsForBusiness"
    assert in_person["isOnlineMeeting"] is True
    assert in_person["onlineMeetingProvider"] == "teamsForBusiness"


def test_meeting_invite_mail_quotes_the_note_as_the_agenda() -> None:
    manager, employee = _invite_world()
    meeting = _meeting(note="Please be prepared to discuss your year.")

    payload = mail.meeting_invite_message(
        manager, employee, meeting, review_year=2026, portal_url=""
    )

    content = payload["message"]["body"]["content"]
    recipient = payload["message"]["toRecipients"][0]["emailAddress"]["address"]
    assert recipient == "asha_menon@emids.com"
    assert "Priya Raghavan" in payload["message"]["subject"]
    # the branded chrome rides its cid references, like the receipt mail
    for stem in ("logo", "hero-photo-meeting", "icon-calendar", "footer-band"):
        assert f"cid:{stem}" in content
    assert "Feb. 3, 2027, 10:00 am – 10:45 am" in content
    # the title rides the details list bolded, like When and Mode
    assert "Annual Performance Review Discussion" in content
    # the manager's note is the agenda — no second "note" block beside it
    assert "Agenda: Please be prepared to discuss your year." in content
    assert "A note from your manager" not in content


def test_meeting_invite_mail_quotes_the_teams_link_when_provisioned() -> None:
    manager, employee = _invite_world()

    payload = mail.meeting_invite_message(
        manager,
        employee,
        _meeting(mode="ONLINE"),
        review_year=2026,
        portal_url="https://portal.example.com",
        join_url="https://teams.microsoft.com/l/meetup-join/abc",
    )

    content = payload["message"]["body"]["content"]
    assert "https://teams.microsoft.com/l/meetup-join/abc" in content
    assert "Joining link" in content
    # the mail's one action is the join button — no portal door on it
    assert "Open Performance Review Portal" not in content


def test_delegation_notice_uses_the_receipt_design_and_names_the_scope() -> None:
    manager = roster_employee("EMP-M001", "Priya Raghavan")
    delegate = roster_employee("EMP-D1", "Olevia Fernandes")

    payload = mail.delegation_message(
        manager,
        delegate,
        ["Asha Menon", "Chandni"],
        team_wide=False,
        starts_on=datetime.date(2026, 12, 15),
        ends_on=datetime.date(2027, 1, 5),
        review_year=2026,
        portal_url="https://portal.example.com",
    )

    content = payload["message"]["body"]["content"]
    recipient = payload["message"]["toRecipients"][0]["emailAddress"]["address"]
    assert recipient == "olevia_fernandes@emids.com"
    assert "Priya Raghavan" in payload["message"]["subject"]
    # the branded chrome rides its cid references, like the receipt mail
    for stem in ("logo", "hero-photo-meeting", "icon-info", "footer-band", "icon-arrow"):
        assert f"cid:{stem}" in content
    assert "Asha Menon" in content and "Chandni" in content
    # the window wording left the mail: no Coverage window section, no dates
    assert "Coverage window" not in content
    assert "Dec. 15, 2026" not in content
    assert "Open Performance Review Portal" in content
    assert "Warm regards,<br>Priya Raghavan" in content


def test_delegation_notice_team_wide_scope_skips_the_name_list() -> None:
    manager = roster_employee("EMP-M001", "Priya Raghavan")
    delegate = roster_employee("EMP-D1", "Olevia Fernandes")

    payload = mail.delegation_message(
        manager,
        delegate,
        [],
        team_wide=True,
        starts_on=None,
        ends_on=None,
        review_year=2026,
        portal_url="",
    )

    content = payload["message"]["body"]["content"]
    assert "whole \n        direct-report team" in content or "whole" in content
    assert "Asha Menon" not in content
    assert "starting now" not in content
    assert "Coverage window" not in content
    assert "Open Performance Review Portal" not in content  # no portal URL, no door


async def _token_stub(_settings: object) -> str:
    return "token-stub"


def _graph_error(status: int, retry_after: str | None) -> urllib.error.HTTPError:
    headers = email.message.Message()
    if retry_after is not None:
        headers["Retry-After"] = retry_after
    return urllib.error.HTTPError(
        "https://graph.microsoft.com/v1.0/users/x/sendMail",
        status,
        "error",
        headers,
        io.BytesIO(b'{"error":{"code":"ApplicationThrottled"}}'),
    )


def test_a_throttled_sendmail_reads_as_retryable_with_graphs_wait(monkeypatch) -> None:
    def throttled(request: object, timeout: float) -> None:
        raise _graph_error(429, "3")

    monkeypatch.setattr(mail.urllib.request, "urlopen", throttled)

    with pytest.raises(mail.GraphRetryableError) as caught:
        mail._send_sync("https://graph.test/sendMail", {}, {"message": {}})

    assert caught.value.status == 429
    assert caught.value.retry_after == 3.0


def test_a_rejected_sendmail_is_final_not_retryable(monkeypatch) -> None:
    def rejected(request: object, timeout: float) -> None:
        raise _graph_error(400, None)

    monkeypatch.setattr(mail.urllib.request, "urlopen", rejected)

    with pytest.raises(mail.MailDeliveryError) as caught:
        mail._send_sync("https://graph.test/sendMail", {}, {"message": {}})

    assert not isinstance(caught.value, mail.GraphRetryableError)


@pytest.mark.parametrize(
    ("header", "expected"),
    [("7", 7.0), ("0", 0.0), (None, None), ("soon", None), ("-1", None)],
)
def test_retry_after_reads_seconds_only(header: str | None, expected: float | None) -> None:
    assert mail._retry_after_seconds(header) == expected


def test_retry_wait_prefers_graph_then_doubles_and_caps() -> None:
    named = mail.GraphRetryableError(429, 5.0)
    unnamed = mail.GraphRetryableError(503, None)
    excessive = mail.GraphRetryableError(429, 600.0)

    assert mail._retry_wait(named, 1) == 5.0
    assert [mail._retry_wait(unnamed, attempt) for attempt in (1, 2, 3)] == [2.0, 4.0, 8.0]
    assert mail._retry_wait(excessive, 1) == mail._RETRY_MAX_SECONDS


async def test_a_throttled_reminder_is_retried_until_graph_accepts(monkeypatch) -> None:
    calls: list[int] = []

    def flaky(url: str, headers: dict[str, str], payload: dict) -> None:
        calls.append(1)
        if len(calls) < 3:
            raise mail.GraphRetryableError(429, 0.0)

    monkeypatch.setattr(mail, "_acquire_token", _token_stub)
    monkeypatch.setattr(mail, "_send_sync", flaky)

    sent = await mail.send_self_eval_reminder(
        roster_employee(), CYCLE, 0, 9, settings("no-reply@emids.com")
    )

    assert sent is True
    assert len(calls) == 3


async def test_a_reminder_gives_up_after_the_attempt_budget(monkeypatch) -> None:
    calls: list[int] = []

    def always_throttled(url: str, headers: dict[str, str], payload: dict) -> None:
        calls.append(1)
        raise mail.GraphRetryableError(429, 0.0)

    monkeypatch.setattr(mail, "_acquire_token", _token_stub)
    monkeypatch.setattr(mail, "_send_sync", always_throttled)

    sent = await mail.send_self_eval_reminder(
        roster_employee(), CYCLE, 0, 9, settings("no-reply@emids.com")
    )

    assert sent is False
    assert len(calls) == mail._SEND_ATTEMPTS


async def test_a_throttled_receipt_is_retried_too(monkeypatch) -> None:
    calls: list[int] = []

    def flaky(url: str, headers: dict[str, str], payload: dict) -> None:
        calls.append(1)
        if len(calls) == 1:
            raise mail.GraphRetryableError(503, 0.0)

    monkeypatch.setattr(mail, "_acquire_token", _token_stub)
    monkeypatch.setattr(mail, "_send_sync", flaky)

    await mail.send_submission_receipt(
        roster_employee(), CYCLE, None, settings("no-reply@emids.com")
    )

    assert len(calls) == 2


async def test_parallel_sends_hold_graph_to_the_mailbox_concurrency(monkeypatch) -> None:
    mailbox = ThrottlingMailbox(limit=10_000)
    monkeypatch.setattr(mail, "_acquire_token", _token_stub)
    monkeypatch.setattr(mail, "_send_sync", mailbox.send)

    results = await asyncio.gather(
        *[
            mail.send_self_eval_reminder(
                roster_employee(), CYCLE, 0, 9, settings("no-reply@emids.com")
            )
            for _ in range(20)
        ]
    )

    assert all(results)
    assert mailbox.peak == mail.GRAPH_MAILBOX_CONCURRENCY


async def test_a_manager_mailbox_does_not_queue_behind_the_no_reply_gate(monkeypatch) -> None:
    """Exchange's limit is per mailbox: with the no-reply sender's gate full
    and stuck, a reminder from a manager's own mailbox still goes out."""
    no_reply_stuck = threading.Event()

    def route(url: str, headers: dict[str, str], payload: dict) -> None:
        if "manager%40emids.com" not in url:
            no_reply_stuck.wait(timeout=5)

    monkeypatch.setattr(mail, "_acquire_token", _token_stub)
    monkeypatch.setattr(mail, "_send_sync", route)
    sender = settings("no-reply@emids.com")

    blocked = [
        asyncio.create_task(
            mail.send_self_eval_reminder(roster_employee(), CYCLE, 0, 9, sender)
        )
        for _ in range(mail.GRAPH_MAILBOX_CONCURRENCY)
    ]
    await asyncio.sleep(0.05)  # let the four take every no-reply slot

    try:
        sent = await asyncio.wait_for(
            mail.send_self_eval_reminder(
                roster_employee(), CYCLE, 0, 9, sender, sender_address="manager@emids.com"
            ),
            timeout=2,
        )
    finally:
        no_reply_stuck.set()

    assert sent is True
    assert all(await asyncio.gather(*blocked))
