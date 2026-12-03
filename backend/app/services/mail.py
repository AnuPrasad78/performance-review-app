"""The submission-receipt mail — the employees' side of Graph integration.

When an employee submits their self-evaluation, this service emails their
roster address (the same address the SSO identity resolves through) an
acknowledgment. It sends through Microsoft Graph's sendMail with the
application-permission flow: the Entra app's client credentials buy a Graph
access token, and the mail goes out as the no-reply mailbox configured in
settings.

Failure policy — log and continue: every failure path (HTTP error, timeout,
Graph 4xx/5xx) is logged with Microsoft's diagnostic body and swallows
itself. An acknowledgment is never worth failing the submission over.

Microsoft calls block, so each network step runs in a worker thread to keep
the event loop responsive — the same shape services/sso.py uses for its IdP
calls. The access token is cached until its expiry because submissions
cluster around the deadline.
"""

import asyncio
import datetime
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from typing import Final

from app.core.config import Settings
from app.models.employee import Employee
from app.models.review_cycle import ReviewCycle

logger = logging.getLogger(__name__)

GRAPH_ROOT: Final[str] = "https://graph.microsoft.com"
GRAPH_SCOPE: Final[str] = "https://graph.microsoft.com/.default"
_TOKEN_REUSE_MARGIN: Final[float] = 60.0

#: One process-wide holder: the tenant and client are constant per process,
#: so a second slot would never hold a different token.
class _TokenHolder:
    """Single-slot cache: None before first use, then {expires_at, token}."""

    expires_at: float = 0.0
    token: str = ""


_holder = _TokenHolder()


def _token_request_body(settings: Settings) -> dict[str, str]:
    return {
        "grant_type": "client_credentials",
        "client_id": settings.entra_client_id.strip(),
        "client_secret": settings.entra_client_secret.strip(),
        "scope": GRAPH_SCOPE,
    }


async def _acquire_token(settings: Settings) -> str:
    if _holder.token and _holder.expires_at > (
        datetime.datetime.now(datetime.UTC).timestamp()
        + _TOKEN_REUSE_MARGIN
    ):
        return _holder.token
    token = await asyncio.to_thread(
        _fetch_token_sync, settings
    )
    return token


def _fetch_token_sync(settings: Settings) -> str:
    """Client-credentials exchange with the tenant's token endpoint."""
    body = urllib.parse.urlencode(_token_request_body(settings)).encode("utf-8")
    request = urllib.request.Request(
        f"https://login.microsoftonline.com/{settings.entra_tenant_id.strip()}"
        "/oauth2/v2.0/token",
        data=body,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            document = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        diagnostic = exc.read().decode("utf-8", "replace")
        logger.error(
            "Graph token endpoint rejected the exchange: %s", diagnostic
        )
        raise MailDeliveryError(
            "the token endpoint rejected the client-credentials exchange"
        ) from None
    except Exception as exc:
        logger.exception("The Graph token request could not be delivered.")
        raise MailDeliveryError("the token request failed") from exc
    token = document.get("access_token")
    if not isinstance(token, str) or token.strip() == "":
        logger.error("The Graph token response carried no access_token.")
        raise MailDeliveryError("the token response carried no access_token")
    expires_in = document.get("expires_in")
    _holder.token = token
    _holder.expires_at = datetime.datetime.now(
        datetime.UTC
    ).timestamp() + float(expires_in if isinstance(expires_in, (int, float)) else 3600)
    return token


class MailDeliveryError(Exception):
    """Internal: mail could not be sent. Never escapes the service."""


def _graph_sendmail_url(settings: Settings) -> str:
    mailbox = urllib.parse.quote(settings.mail_sender_address.strip())
    return f"{GRAPH_ROOT}/v1.0/users/{mailbox}/sendMail"


def _graph_sendmail_headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }


def _send_sync(
    url: str, headers: dict[str, str], payload: dict
) -> None:
    request = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            response.read()
    except urllib.error.HTTPError as exc:
        diagnostic = exc.read().decode("utf-8", "replace")
        logger.error("Graph rejected the sendMail call: %s", diagnostic)
        raise MailDeliveryError("Graph rejected the sendMail call") from None
    except Exception as exc:
        logger.exception("The Graph sendMail call could not be delivered.")
        raise MailDeliveryError("the sendMail call failed") from exc


def _format_slot(slot: datetime.datetime | None) -> str:
    if slot is None:
        slot = datetime.datetime.now(datetime.UTC)
    if slot.tzinfo is None:
        slot = slot.replace(tzinfo=datetime.UTC)
    return slot.strftime("%d %B %Y at %H:%M UTC")


#: The one team signature both mails share — the sign-off is written once
#: so a team rename can never fall behind one builder.
_TEAM_SIGN_OFF_HTML = "Warm regards,<br>Emids Talent and Culture Team"
_TEAM_SIGN_OFF_TEXT = "Warm regards,\nEmids Talent and Culture Team"


def _portal_phrase(url: str, html: bool) -> str:
    """The portal mention — linked once the environment carries its origin,
    plain words otherwise; every mail points at the same door."""
    name = "the Performance Review Portal"
    if url.strip() == "":
        return name
    if html:
        return f'<a href="{url.strip()}">{name}</a>'
    return f"{name} ({url.strip()})"


def _receipt_text(
    employee: Employee, cycle: ReviewCycle, submitted_at: datetime.datetime | None, portal_url: str
) -> str:
    return (
        f"Hello {employee.employee_name},\n"
        "\n"
        "Thank you for completing your self-evaluation. This confirms that "
        f"your self-evaluation form for the {cycle.review_year} Annual "
        f"Performance Review was submitted successfully on {_format_slot(submitted_at)}.\n"
        "\n"
        "What happens next:\n"
        "- Your self-evaluation is now locked and has moved to your "
        "reporting manager's evaluation phase.\n"
        "- Your forward commitments stay editable until the manager review "
        f"window closes on {cycle.manager_review_end.strftime('%d %B %Y')}.\n"
        "\n"
        f"You can review your submission any time in {_portal_phrase(portal_url, html=False)}.\n"
        "If you need a correction after this point, contact your HR team.\n"
        "\n"
        f"{_TEAM_SIGN_OFF_TEXT}\n"
    )


def _receipt_html(
    employee: Employee, cycle: ReviewCycle, submitted_at: datetime.datetime | None, portal_url: str
) -> str:
    return (
        '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;'
        'color:#25313f;line-height:1.6;max-width:640px;">'
        f"<p>Hello {employee.employee_name},</p>"
        "<p>Thank you for completing your self-evaluation. This confirms that "
        f"your self-evaluation form for the {cycle.review_year} Annual "
        "Performance Review was <strong>submitted successfully</strong> on "
        f"{_format_slot(submitted_at)}.</p>"
        "<p><strong>What happens next</strong></p>"
        "<ul>"
        "<li>Your self-evaluation is now locked and has moved to your "
        "reporting manager's evaluation phase.</li>"
        "<li>Your forward commitments stay editable until the manager review "
        f"window closes on {cycle.manager_review_end.strftime('%d %B %Y')}.</li>"
        "</ul>"
        f"<p>You can review your submission any time in {_portal_phrase(portal_url, html=True)}. "
        "If you need a correction after this point, contact your HR team.</p>"
        f"<p style=\"margin-top:32px;\">{_TEAM_SIGN_OFF_HTML}</p>"
        "</div>"
    )


def receipt_message(
    employee: Employee,
    cycle: ReviewCycle,
    submitted_at: datetime.datetime | None = None,
    *,
    portal_url: str = "",
) -> dict:
    """The exact Graph sendMail payload this service sends — pure, so the
    composition is testable without any network."""
    subject = (
        f"Your {cycle.review_year} Performance Review self-evaluation "
        "has been submitted"
    )
    return {
        "message": {
            "subject": subject,
            "body": {
                "contentType": "HTML",
                "content": _receipt_html(employee, cycle, submitted_at, portal_url),
            },
            "toRecipients": [
                {"emailAddress": {"address": employee.email.strip()}}
            ],
        },
        "saveToSentItems": True,
    }


async def send_submission_receipt(
    employee: Employee,
    cycle: ReviewCycle,
    submitted_at: datetime.datetime | None,
    settings: Settings,
) -> None:
    """Email the submission acknowledgment. Disabled (no sender mailbox) or
    failed (any transport error) = a silent no-op the submit flow never
    notices beyond the time it takes."""
    if settings.mail_sender_address.strip() == "":
        return
    try:
        token = await _acquire_token(settings)
        payload = receipt_message(
            employee, cycle, submitted_at, portal_url=settings.portal_url
        )
        await asyncio.to_thread(
            _send_sync,
            _graph_sendmail_url(settings),
            _graph_sendmail_headers(token),
            payload,
        )
        logger.info(
            "Submission receipt mailed to %s for %s.",
            employee.email,
            employee.employee_id,
        )
    except Exception:  # noqa: BLE001 — deliberate, see the reason below.
        # The inner handlers already logged the transport details; this catch
        # exists so nothing the mail layer can raise reaches the submit.
        logger.warning("Submission-receipt mail did not go out.")


def _deadline_day(moment: datetime.datetime) -> str:
    """The reminder's deadline, written the way the receipt writes dates."""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=datetime.UTC)
    return moment.date().strftime("%d %B %Y")


def _progress_statement(progress: int) -> str:
    """The one self-evaluation status sentence both bodies share — it speaks
    for the whole cycle on its own, so the buyer of the sentence only wraps
    it in the channel's emphasis. Filled-but-for-the-submit reads as the
    sign-off pending: the six slots said 100, the form still isn't."""
    if progress <= 0:
        return (
            "Our records show you have not yet started your self-evaluation "
            "for the cycle's Annual Performance Review."
        )
    if progress >= 100:
        return (
            "Our records show every part of your self-evaluation for the "
            "cycle's Annual Performance Review is complete — only the final "
            "sign-off, submitting your form, is pending."
        )
    return (
        f"Our records show your self-evaluation is {progress}% complete "
        "for the cycle's Annual Performance Review."
    )


def _progress_statement_html(progress: int, review_year: int) -> str:
    statement = _progress_statement(progress)
    year = f"{review_year} Annual Performance Review"
    year_phrase = "the cycle's Annual Performance Review"
    if progress <= 0:
        return statement.replace(
            "not yet started", "<strong>not yet started</strong>"
        ).replace(year_phrase, f"the {year}")
    if progress >= 100:
        return statement.replace(
            "final sign-off, submitting your form",
            "<strong>final sign-off</strong>, submitting your form",
        ).replace(year_phrase, f"the {year}")
    return statement.replace(
        f"{progress}% complete", f"<strong>{progress}% complete</strong>"
    ).replace(year_phrase, f"the {year}")


def _progress_statement_text(progress: int, review_year: int) -> str:
    return _progress_statement(progress).replace(
        "the cycle's Annual Performance Review",
        f"the {review_year} Annual Performance Review",
    )


def _days_statement(days_left: int, deadline: str) -> str:
    """The calendar pressure line: how long is left, never an invented fact.
    One copy for both channels — no markup lives in it."""
    if days_left < 0:
        return (
            f"Note: the deadline of {deadline} has passed. Please complete "
            "your form, and contact your HR team about re-opening it."
        )
    if days_left == 0:
        return "The deadline is today."
    if days_left == 1:
        return "You have 1 day left to complete it."
    return f"You have {days_left} days left to complete it."


def _next_steps(portal_url: str) -> tuple[str, str]:
    html = (
        "<ul>"
        f"<li>Sign in to {_portal_phrase(portal_url, html=True)}.</li>"
        "<li>Open your self-evaluation.</li>"
        "<li>Complete each section, your self rating, and the overall "
        "comments.</li>"
        "<li>Review and submit your form.</li>"
        "</ul>"
    )
    text = (
        f"- Sign in to {_portal_phrase(portal_url, html=False)}.\n"
        "- Open your self-evaluation.\n"
        "- Complete each section, your self rating, and the overall "
        "comments.\n"
        "- Review and submit your form."
    )
    return html, text


def _reminder_html(
    employee: Employee, cycle: ReviewCycle, progress: int, days_left: int, portal_url: str
) -> str:
    deadline = _deadline_day(cycle.submission_deadline)
    steps_html, _ = _next_steps(portal_url)
    return (
        '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;'
        'color:#25313f;line-height:1.6;max-width:640px;">'
        f"<p>Hello {employee.employee_name},</p>"
        f"<p>{_progress_statement_html(progress, cycle.review_year)}</p>"
        f"<p>Please complete and submit it by <strong>{deadline}</strong>. "
        f"{_days_statement(days_left, deadline)}</p>"
        "<p><strong>How to finish</strong></p>"
        f"{steps_html}"
        f"<p>You can check your saved answers any time in "
        f"{_portal_phrase(portal_url, html=True)}. If the portal does not "
        "show your form, contact your HR team.</p>"
        f"<p style=\"margin-top:32px;\">{_TEAM_SIGN_OFF_HTML}</p>"
        "</div>"
    )


def _reminder_text(
    employee: Employee, cycle: ReviewCycle, progress: int, days_left: int, portal_url: str
) -> str:
    deadline = _deadline_day(cycle.submission_deadline)
    _, steps_text = _next_steps(portal_url)
    return (
        f"Hello {employee.employee_name},\n"
        "\n"
        f"{_progress_statement_text(progress, cycle.review_year)}\n"
        "\n"
        f"Please complete and submit it by {deadline}. "
        f"{_days_statement(days_left, deadline)}\n"
        "\n"
        "How to finish:\n"
        f"{steps_text}\n"
        "\n"
        f"You can check your saved answers any time in "
        f"{_portal_phrase(portal_url, html=False)}.\n"
        "If the portal does not show your form, contact your HR team.\n"
        "\n"
        f"{_TEAM_SIGN_OFF_TEXT}\n"
    )


def reminder_message(
    employee: Employee,
    cycle: ReviewCycle,
    progress: int,
    days_left: int,
    *,
    portal_url: str = "",
) -> dict:
    """The exact Graph sendMail payload a reminder sends — pure, so the
    composition is testable without any network. Shaped like receipt_message:
    the same inline styles, and the sign-in door rides on configuration."""
    subject = (
        f"Reminder: your {cycle.review_year} Annual Performance Review "
        f"self-evaluation is due by {_deadline_day(cycle.submission_deadline)}"
    )
    return {
        "message": {
            "subject": subject,
            "body": {
                "contentType": "HTML",
                "content": _reminder_html(employee, cycle, progress, days_left, portal_url),
            },
            "toRecipients": [
                {"emailAddress": {"address": employee.email.strip()}}
            ],
        },
        "saveToSentItems": True,
    }


async def send_self_eval_reminder(
    employee: Employee,
    cycle: ReviewCycle,
    progress: int,
    days_left: int,
    settings: Settings,
) -> bool:
    """Email one reminder about an unfinished self-evaluation and say whether
    Graph accepted it (True), so the batch can report honest counts. A blank
    sender mailbox disables mail entirely; any transport failure logs and
    reads False — a reminder is never worth breaking the batch over."""
    if settings.mail_sender_address.strip() == "":
        logger.warning(
            "Reminder mail disabled: no sender address configured (skipping %s).",
            employee.email,
        )
        return False
    try:
        token = await _acquire_token(settings)
        payload = reminder_message(
            employee, cycle, progress, days_left, portal_url=settings.portal_url
        )
        await asyncio.to_thread(
            _send_sync,
            _graph_sendmail_url(settings),
            _graph_sendmail_headers(token),
            payload,
        )
        logger.info(
            "Self-evaluation reminder mailed to %s for %s.",
            employee.email,
            employee.employee_id,
        )
        return True
    except MailDeliveryError:
        logger.warning("Self-evaluation reminder did not reach %s.", employee.email)
        return False
