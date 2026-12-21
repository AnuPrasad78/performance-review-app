"""Email bytes (.eml, .msg) to their structured fields: subject, sender,
recipients, sent-at, and both body readings every reader wants — the plain
text (the AI pipeline's input, with HTML-only messages flattened) and the
message's own HTML (the preview render's source, sanitized by the caller —
this module hands it over untouched).

The one parser both the AI pipeline's text extraction and the manager
preview render sit on. `.eml` is the stdlib email parser; `.msg` is
extract-msg, with the NUL padding some Outlook exports leave in their
strings stripped — a `.msg` without a plain body (styled HTML mail saved
from Outlook) yields its HTML instead. Addresses collapse to one
comma-joined line so both readers and the preview header get the same
shape.

Anything unparseable raises — the callers own their graceful answers.
"""

import email
import email.utils
import html
import io
import posixpath
import re
from dataclasses import dataclass
from datetime import datetime

import extract_msg


@dataclass(frozen=True)
class ParsedEmail:
    subject: str | None
    sender: str | None
    recipients: str | None
    sent_at: datetime | None
    #: The plain-text body — always a string, "" when the message carries
    #: no readable text.
    body: str
    #: The message's own HTML, when it has one. Unsanitized — the caller
    #: must run it through the sanitizer before it reaches a browser.
    html: str | None


def parse_email(file_name: str, data: bytes) -> ParsedEmail:
    if _extension_of(file_name) == ".eml":
        return _parse_eml(data)
    return _parse_msg(data)


def _extension_of(file_name: str) -> str:
    return posixpath.splitext(file_name)[1].lower()


def _parse_eml(data: bytes) -> ParsedEmail:
    message = email.message_from_bytes(data, policy=email.policy.default)
    return ParsedEmail(
        subject=_clean(message["Subject"]),
        sender=_clean(message["From"]),
        recipients=_join_addresses(message["To"], message["Cc"]),
        sent_at=_sent_at(message["Date"]),
        body=_eml_body(message),
        html=_eml_html(message),
    )


def _parse_msg(data: bytes) -> ParsedEmail:
    message = extract_msg.openMsg(data)
    try:
        sent_at = message.date if isinstance(message.date, datetime) else None
        html_body = getattr(message, "htmlBody", None)
        return ParsedEmail(
            subject=_clean(message.subject),
            sender=_clean(message.sender),
            recipients=_join_addresses(message.to, message.cc),
            sent_at=sent_at,
            body=_clean(message.body) or "",
            html=_clean_bytes(html_body),
        )
    finally:
        message.close()


def _eml_body(message: email.message.Message) -> str:
    plain = message.get_body(preferencelist=("plain",))
    if plain is not None and plain.get_content().strip():
        return plain.get_content().strip()
    html_part = message.get_body(preferencelist=("html",))
    if html_part is None:
        return ""
    return _html_to_text(html_part.get_content()).strip()


def _eml_html(message: email.message.Message) -> str | None:
    html_part = message.get_body(preferencelist=("html",))
    if html_part is None:
        return None
    return html_part.get_content()


def _html_to_text(markup: str) -> str:
    text = re.sub(r"<(?:br|/p|/div|/li)[^>]*>", "\n", markup, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\n{3,}", "\n\n", html.unescape(text)).strip()


def _join_addresses(*headers: object) -> str | None:
    parts = [str(value) for value in headers if value]
    if not parts:
        return None
    return ", ".join(parts)


def _clean(value: object) -> str | None:
    if value is None:
        return None
    text = str(value).replace("\x00", "").strip()
    return text or None


def _clean_bytes(value: object) -> str | None:
    if not isinstance(value, (bytes, bytearray)):
        return None
    try:
        text = bytes(value).decode("utf-8")
    except UnicodeDecodeError:
        text = bytes(value).decode("cp1252", errors="replace")
    return _clean(text)


def _sent_at(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        try:
            return email.utils.parsedate_to_datetime(value)
        except (TypeError, ValueError):
            return None
    return None
