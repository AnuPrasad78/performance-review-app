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

Exchange Online lets one application hold only a few concurrent requests
against one mailbox, and answers the rest with 429 ApplicationThrottled
(MailboxConcurrency). Every sendMail therefore passes one per-process gate
sized to that limit, and a throttled or briefly unavailable answer is
retried after the Retry-After Graph names — so a bulk reminder run waits
its turn instead of losing most of its mail.
"""

import asyncio
import base64
import datetime
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request
import weakref
from pathlib import Path
from typing import Final
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.core.config import Settings
from app.models.employee import Employee
from app.models.review_cycle import ReviewCycle

logger = logging.getLogger(__name__)

GRAPH_ROOT: Final[str] = "https://graph.microsoft.com"
GRAPH_SCOPE: Final[str] = "https://graph.microsoft.com/.default"
_TOKEN_REUSE_MARGIN: Final[float] = 60.0

#: Exchange Online's per-app, per-mailbox concurrent-request limit.
GRAPH_MAILBOX_CONCURRENCY: Final[int] = 4
#: Statuses Graph pairs with Retry-After for a request worth repeating.
_RETRYABLE_STATUSES: Final[frozenset[int]] = frozenset({429, 503, 504})
#: Tries per message, the first included.
_SEND_ATTEMPTS: Final[int] = 5
#: Backoff base when Graph names no Retry-After (doubles per retry).
_RETRY_FALLBACK_SECONDS: Final[float] = 2.0
#: Upper bound on any single wait, whatever Retry-After says.
_RETRY_MAX_SECONDS: Final[float] = 30.0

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


class GraphRetryableError(MailDeliveryError):
    """Graph refused for now (throttled or briefly unavailable); the same
    request may succeed after `retry_after` seconds (None = not named)."""

    def __init__(self, status: int, retry_after: float | None) -> None:
        super().__init__(f"Graph answered {status}; retry later")
        self.status = status
        self.retry_after = retry_after


def _retry_after_seconds(value: str | None) -> float | None:
    """Graph sends Retry-After as whole seconds; anything else reads as
    not named, so the caller's own backoff applies."""
    if value is None:
        return None
    try:
        seconds = float(value.strip())
    except ValueError:
        return None
    return seconds if seconds >= 0 else None


#: One gate per event loop: an asyncio.Semaphore binds to the loop that first
#: waits on it, and the test suite runs many loops in one process.
_send_gates: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = (
    weakref.WeakKeyDictionary()
)


def _send_gate() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    gate = _send_gates.get(loop)
    if gate is None:
        gate = asyncio.Semaphore(GRAPH_MAILBOX_CONCURRENCY)
        _send_gates[loop] = gate
    return gate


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
        if exc.code in _RETRYABLE_STATUSES:
            logger.warning(
                "Graph deferred the sendMail call (%s): %s", exc.code, diagnostic
            )
            raise GraphRetryableError(
                exc.code, _retry_after_seconds(exc.headers.get("Retry-After"))
            ) from None
        logger.error("Graph rejected the sendMail call: %s", diagnostic)
        raise MailDeliveryError("Graph rejected the sendMail call") from None
    except Exception as exc:
        logger.exception("The Graph sendMail call could not be delivered.")
        raise MailDeliveryError("the sendMail call failed") from exc


def _retry_wait(error: GraphRetryableError, attempt: int) -> float:
    named = error.retry_after
    wait = named if named is not None else _RETRY_FALLBACK_SECONDS * 2 ** (attempt - 1)
    return min(wait, _RETRY_MAX_SECONDS)


async def _deliver(settings: Settings, payload: dict) -> None:
    """Send one message through the mailbox gate, retrying what Graph
    deferred. The wait happens outside the gate, so a sleeping retry never
    holds a slot another message could use. Raises MailDeliveryError when
    the message could not be sent, the last deferral included."""
    for attempt in range(1, _SEND_ATTEMPTS + 1):
        async with _send_gate():
            # Inside the gate, so a cold cache under a bulk send costs a
            # handful of token exchanges, not one per queued recipient.
            token = await _acquire_token(settings)
            try:
                await asyncio.to_thread(
                    _send_sync,
                    _graph_sendmail_url(settings),
                    _graph_sendmail_headers(token),
                    payload,
                )
                return
            except GraphRetryableError as deferred:
                if attempt == _SEND_ATTEMPTS:
                    logger.error(
                        "Graph kept deferring the sendMail call; giving up after %d tries.",
                        _SEND_ATTEMPTS,
                    )
                    raise
                wait = _retry_wait(deferred, attempt)
        await asyncio.sleep(wait)


#: Month labels of the company date standard ("MON. DD, YYYY"): three-letter
#: abbreviations with a period, except the short months March–July, which
#: stay full words. Mirrors frontend/src/lib/dates.ts's MONTHS.
_MONTH_LABELS = ("Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sep.", "Oct.", "Nov.", "Dec.")


def _format_display_date(day: datetime.date) -> str:
    """Company-standard "MON. DD, YYYY" date, e.g. "Dec. 31, 2026"."""
    return f"{_MONTH_LABELS[day.month - 1]} {day.day}, {day.year}"


def _format_slot(slot: datetime.datetime | None, display_timezone: str | None = None) -> str:
    """The receipt's "submitted successfully on …" stamp — the submitter's
    own wall clock (their browser sends its IANA zone with the submit
    request; the server clock alone can only name UTC). A plain 12-hour
    time with am/pm: no zone suffix, the submitter needs no reminder of
    which zone their laptop is in. An absent or unknown zone falls back
    to UTC."""
    if slot is None:
        slot = datetime.datetime.now(datetime.UTC)
    if slot.tzinfo is None:
        slot = slot.replace(tzinfo=datetime.UTC)
    zone: datetime.tzinfo = datetime.UTC
    if display_timezone:
        try:
            zone = ZoneInfo(display_timezone)
        except (ZoneInfoNotFoundError, ValueError):
            zone = datetime.UTC
    local = slot.astimezone(zone)
    hour_12 = local.hour % 12 or 12
    suffix = "am" if local.hour < 12 else "pm"
    return f"{_format_display_date(local.date())} at {hour_12}:{local.minute:02d} {suffix}"


#: The one team signature both mails share — the sign-off is written once
#: so a team rename can never fall behind one builder.
_TEAM_SIGN_OFF_HTML = "Warm regards,<br>Emids Talent and Culture Team"
_TEAM_SIGN_OFF_TEXT = "Warm regards,\nEmids Talent and Culture Team"

_FONT_STACK = "Aptos,Segoe UI,Arial,sans-serif"
_ACCENT = "#57a6b3"
_ACCENT_DARK = "#12626d"
_BAND_BG = "#dff0f1"
_INK = "#0e0e0e"
_BODY_BG = "#1c1c1c"
_MUTE = "#8fa1a8"
_CTA_BG = "#47a2b0"

# Brand artwork ships inside the app package (app/assets/mail), so the api
# image carries it: the image is built from backend/ alone and copies app/.
# Each file is embedded in every mail as an inline Graph fileAttachment the
# body references by content id (cid:) — nothing is ever hosted. When a file
# is absent, its slot degrades to text (wordmark, plain links, text footer).
# Icons are PNG, not SVG: Outlook desktop does not render vector images.
_ASSETS_DIR = Path(__file__).resolve().parents[1] / "assets" / "mail"
_ASSET_MIME = {
    ".jpg": "image/jpeg",
    ".png": "image/png",
}
_RECEIPT_FILES = ("hero-photo.jpg", "icon-thumbs-up.png")
_REMINDER_FILES = ("hero-photo-meeting.jpg", "icon-timer.png")
_LOGO_FILE = "Emids_Logo_RGB_Inverted.png"
_SHARED_FILES = ("footer-band.png", "icon-arrow.png", _LOGO_FILE)


def _load_assets(extra_dir: str = "") -> dict[str, tuple[str, str, bytes]]:
    """The package's mail artwork, read once per message build: stem →
    (file name, mime, bytes). A file that is not there simply drops out of
    the map, and its slot in the markup degrades to text."""
    base = Path(extra_dir) if extra_dir else _ASSETS_DIR
    assets: dict[str, tuple[str, str, bytes]] = {}
    for name in (*_RECEIPT_FILES, *_REMINDER_FILES, *_SHARED_FILES):
        source = base / name
        if source.is_file():
            # The logo keeps the "logo" content id whatever file sits behind
            # it — Graph cid links must be plain lowercase, and the header
            # slot should not care which lockup the brand ships.
            stem = "logo" if name == _LOGO_FILE else source.stem
            assets[stem] = (name, _ASSET_MIME[source.suffix], source.read_bytes())
    return assets


def _attachments_for(html: str, assets: dict[str, tuple[str, str, bytes]]) -> list[dict]:
    """One inline Graph fileAttachment per cid: the markup references, in
    first-use order — nothing is attached that the body does not render."""
    attachments = []
    for stem in dict.fromkeys(re.findall(r"cid:([a-z0-9-]+)", html)):
        name, mime, data = assets[stem]
        attachments.append(
            {
                "@odata.type": "#microsoft.graph.fileAttachment",
                "name": name,
                "isInline": True,
                "contentId": stem,
                "contentType": mime,
                "contentBytes": base64.b64encode(data).decode("ascii"),
            }
        )
    return attachments


def _header_chrome(assets: dict[str, tuple[str, str, bytes]]) -> str:
    if "logo" in assets:
        lockup = (
            '<img src="cid:logo" alt="Emids" width="135" height="24" '
            'style="display:block;border:0;">'
        )
    else:
        lockup = (
            f'<span style="font-family:{_FONT_STACK};font-size:24px;font-weight:700;'
            'letter-spacing:.08em;color:#ffffff;">Emids</span>'
        )
    return (
        f'<tr><td style="height:4px;background-color:{_ACCENT};font-size:0;line-height:0;">&nbsp;</td></tr>'
        '<tr><td style="background-color:#1b1b1b;padding:22px 32px;">'
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>'
        f'<td style="font-size:0;line-height:0;">{lockup}</td>'
        '<td align="right" style="font-family:'
        f'{_FONT_STACK};font-size:20px;font-weight:600;color:{_ACCENT};">Annual Performance Review</td>'
        "</tr></table></td></tr>"
        f'<tr><td style="height:2px;background-color:{_ACCENT};font-size:0;line-height:0;">&nbsp;</td></tr>'
    )


def _hero_row(hero_name: str, assets: dict[str, tuple[str, str, bytes]]) -> str:
    if hero_name not in assets:
        return ""
    return (
        '<tr><td style="font-size:0;line-height:0;">'
        f'<img src="cid:{hero_name}" alt="" width="640" '
        'style="display:block;border:0;width:100%;max-width:640px;">'
        "</td></tr>"
    )


def _footer_chrome(assets: dict[str, tuple[str, str, bytes]]) -> str:
    if "footer-band" in assets:
        return (
            '<tr><td style="font-size:0;line-height:0;">'
            '<img src="cid:footer-band" '
            'alt="Emids &mdash; All Rights Reserved. Copyright &copy; Emids" width="640" '
            'style="display:block;border:0;width:100%;max-width:640px;">'
            "</td></tr>"
        )
    return (
        '<tr><td style="background-color:#1b1b1b;padding:18px 32px;text-align:center;'
        f'font-family:{_FONT_STACK};font-size:12px;color:{_MUTE};">'
        "Emids &mdash; All Rights Reserved. Copyright &copy; Emids</td></tr>"
    )


def _status_band(
    title: str,
    subtitle_label: str,
    subtitle_value: str,
    icon_name: str,
    assets: dict[str, tuple[str, str, bytes]],
) -> str:
    text_cell = (
        f'<span style="font-family:{_FONT_STACK};font-size:17px;font-weight:700;color:{_ACCENT_DARK};">'
        f"{title}</span><br>"
        f'<span style="font-family:{_FONT_STACK};font-size:13px;color:{_ACCENT_DARK};">'
        f"{subtitle_label}:&nbsp;<strong style=\"color:{_INK};\">{subtitle_value}</strong></span>"
    )
    if icon_name in assets:
        rows = (
            "<tr>"
            '<td style="vertical-align:middle;width:40px;padding-right:12px;">'
            f'<img src="cid:{icon_name}" alt="" width="40" height="40" '
            'style="display:block;border:0;">'
            "</td>"
            f'<td style="vertical-align:middle;">{text_cell}</td>'
            "</tr>"
        )
    else:
        rows = f"<tr><td>{text_cell}</td></tr>"
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">'
        f'<tr><td style="background-color:{_BAND_BG};padding:16px 20px;">'
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">'
        f"{rows}</table></td></tr></table>"
    )


def _portal_cta(portal_url: str, assets: dict[str, tuple[str, str, bytes]]) -> str:
    """The call-out button — only when the environment carries a portal
    origin; without one nothing may look clickable (the tests pin that)."""
    if portal_url.strip() == "":
        return ""
    arrow = (
        '&nbsp;<img src="cid:icon-arrow" alt="" width="24" height="24" '
        'style="display:inline-block;border:0;vertical-align:middle;">'
        if "icon-arrow" in assets
        else "&nbsp;&rarr;"
    )
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>'
        f'<td align="center" bgcolor="{_CTA_BG}" '
        f'style="border:1px solid {_CTA_BG};border-radius:4px;">'
        f'<a href="{portal_url.strip()}" '
        'style="display:inline-block;color:#ffffff;text-decoration:none;'
        f"font-family:{_FONT_STACK};font-size:16px;font-weight:600;"
        f'line-height:150%;padding:8px 16px;">Open Performance Review Portal{arrow}</a>'
        "</td></tr></table>"
    )


def _email_template(
    band_html: str,
    body_html: str,
    *,
    hero_name: str = "",
    assets: dict[str, tuple[str, str, bytes]] | None = None,
) -> str:
    """The shared table chrome both mails render inside — 640px wide, dark
    nav, hero slot, white body, dark footer."""
    slot: dict[str, tuple[str, str, bytes]] = assets or {}
    return (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" '
        f'style="background-color:{_BODY_BG};color:#25313f;">'
        '<tr><td align="center" style="padding:0 12px;">'
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="640" '
        'style="width:640px;max-width:640px;">'
        + _header_chrome(slot)
        + _hero_row(hero_name, slot)
        + '<tr><td style="background-color:#ffffff;padding:36px 40px 40px;">'
        + band_html
        + '<div style="font-family:'
        + _FONT_STACK
        + ';font-size:14px;color:#25313f;line-height:1.6;padding-top:24px;">'
        + body_html
        + "</div></td></tr>"
        + _footer_chrome(slot)
        + "</table></td></tr></table>"
    )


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
    employee: Employee,
    cycle: ReviewCycle,
    submitted_at: datetime.datetime | None,
    portal_url: str,
    display_timezone: str | None = None,
) -> str:
    return (
        f"Hello {employee.employee_name},\n"
        "\n"
        "Thank you for completing your self-evaluation. This confirms that "
        f"your self-evaluation form for the {cycle.review_year} Annual "
        "Performance Review was submitted successfully on "
        f"{_format_slot(submitted_at, display_timezone)}.\n"
        "\n"
        "What happens next:\n"
        "- Your self-evaluation is now locked and has moved to your "
        "reporting manager's evaluation phase.\n"
        "- Your forward commitments stay editable until the manager review "
        f"window closes on {_format_display_date(cycle.manager_review_end)}.\n"
        "\n"
        f"You can review your submission any time in {_portal_phrase(portal_url, html=False)}.\n"
        "If you need a correction after this point, contact your HR team.\n"
        "\n"
        f"{_TEAM_SIGN_OFF_TEXT}\n"
    )


def _receipt_html(
    employee: Employee,
    cycle: ReviewCycle,
    submitted_at: datetime.datetime | None,
    portal_url: str,
    assets: dict[str, tuple[str, str, bytes]],
    display_timezone: str | None = None,
) -> str:
    slot = _format_slot(submitted_at, display_timezone)
    if portal_url.strip() == "":
        invite = (
            f"<p style=\"margin:0 0 16px;\">You can review your submission any time in "
            f"{_portal_phrase(portal_url, html=True)}. If you need a correction after "
            "this point, contact your HR team.</p>"
        )
    else:
        invite = (
            "<p style=\"margin:0 0 16px;\">You can review your submission any time in "
            "the Performance Review Portal:&nbsp;</p>"
            + _portal_cta(portal_url, assets)
            + "<p style=\"margin:16px 0 0;\">If you need a correction after this point, "
            "contact your HR team.</p>"
        )
    body_html = (
        f"<p style=\"margin:0 0 16px;\">Hello {employee.employee_name},</p>"
        "<p style=\"margin:0 0 16px;\">Thank you for completing your self-evaluation. "
        "This confirms that your self-evaluation form for the "
        f"{cycle.review_year} Annual Performance Review was "
        f"<strong>submitted successfully</strong> on {slot}.</p>"
        "<p style=\"margin:0 0 8px;\"><strong>What happens next</strong></p>"
        "<ul style=\"margin:0 0 16px;padding-left:22px;\">"
        "<li>Your self-evaluation is now locked and has moved to your reporting "
        "manager's evaluation phase.</li>"
        "<li>Your forward commitments stay editable until the manager review window "
        f"closes on {_format_display_date(cycle.manager_review_end)}.</li>"
        "</ul>"
        + invite
        + f"<p style=\"margin:32px 0 0;\">{_TEAM_SIGN_OFF_HTML}</p>"
    )
    band = _status_band("Self Evaluation Submitted", "Submitted on", slot, "icon-thumbs-up", assets)
    return _email_template(
        band,
        body_html,
        hero_name="hero-photo",
        assets=assets,
    )


def receipt_message(
    employee: Employee,
    cycle: ReviewCycle,
    submitted_at: datetime.datetime | None = None,
    *,
    portal_url: str = "",
    asset_dir: str = "",
    display_timezone: str | None = None,
) -> dict:
    """The exact Graph sendMail payload this service sends — pure, so the
    composition is testable without any network."""
    subject = (
        f"Your {cycle.review_year} Performance Review self-evaluation "
        "has been submitted"
    )
    assets = _load_assets(asset_dir)
    content = _receipt_html(
        employee, cycle, submitted_at, portal_url, assets, display_timezone
    )
    return {
        "message": {
            "subject": subject,
            "body": {
                "contentType": "HTML",
                "content": content,
            },
            "attachments": _attachments_for(content, assets),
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
    display_timezone: str | None = None,
) -> None:
    """Email the submission acknowledgment. Disabled (no sender mailbox) or
    failed (any transport error) = a silent no-op the submit flow never
    notices beyond the time it takes."""
    if settings.mail_sender_address.strip() == "":
        return
    try:
        payload = receipt_message(
            employee,
            cycle,
            submitted_at,
            portal_url=settings.portal_url,
            display_timezone=display_timezone,
        )
        await _deliver(settings, payload)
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
    return _format_display_date(moment.date())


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
        '<ul style="margin:0 0 16px;padding-left:22px;">'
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
    employee: Employee,
    cycle: ReviewCycle,
    progress: int,
    days_left: int,
    portal_url: str,
    assets: dict[str, tuple[str, str, bytes]],
) -> str:
    deadline = _deadline_day(cycle.submission_deadline)
    steps_html, _ = _next_steps(portal_url)
    body_html = (
        f"<p style=\"margin:0 0 16px;\">Hello {employee.employee_name},</p>"
        "<p style=\"margin:0 0 16px;\">"
        f"{_progress_statement_html(progress, cycle.review_year)}</p>"
        f"<p style=\"margin:0 0 16px;\">Please complete and submit it by "
        f"<strong>{deadline}</strong>. {_days_statement(days_left, deadline)}</p>"
        "<p style=\"margin:0 0 8px;\"><strong>What happens next</strong></p>"
        f"{steps_html}"
        + _portal_cta(portal_url, assets)
        + "<p style=\"margin:16px 0 0;\">You can check your saved answers any time in the "
        "Performance Review Portal. If the portal does not show your form, "
        "contact your HR team.</p>"
        f"<p style=\"margin:32px 0 0;\">{_TEAM_SIGN_OFF_HTML}</p>"
    )
    band = _status_band(
        "Reminder: Self Evaluation Due", "Deadline", deadline, "icon-timer", assets
    )
    return _email_template(
        band,
        body_html,
        hero_name="hero-photo-meeting",
        assets=assets,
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
    asset_dir: str = "",
) -> dict:
    """The exact Graph sendMail payload a reminder sends — pure, so the
    composition is testable without any network. Shaped like receipt_message:
    the same inline styles, and the sign-in door rides on configuration."""
    subject = (
        f"Reminder: your {cycle.review_year} Annual Performance Review "
        f"self-evaluation is due by {_deadline_day(cycle.submission_deadline)}"
    )
    assets = _load_assets(asset_dir)
    content = _reminder_html(employee, cycle, progress, days_left, portal_url, assets)
    return {
        "message": {
            "subject": subject,
            "body": {
                "contentType": "HTML",
                "content": content,
            },
            "attachments": _attachments_for(content, assets),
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
        payload = reminder_message(
            employee,
            cycle,
            progress,
            days_left,
            portal_url=settings.portal_url,
        )
        await _deliver(settings, payload)
        logger.info(
            "Self-evaluation reminder mailed to %s for %s.",
            employee.email,
            employee.employee_id,
        )
        return True
    except MailDeliveryError:
        logger.warning("Self-evaluation reminder did not reach %s.", employee.email)
        return False
