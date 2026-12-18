"""Test doubles for the Graph mail boundary shared across test modules."""

import threading
import time

from app.services import mail


class ThrottlingMailbox:
    """A stand-in for Exchange's per-mailbox limit: a send arriving while
    `limit` others are in flight is deferred with 429, exactly as Graph's
    ApplicationThrottled (MailboxConcurrency) answer does. Thread-safe,
    because _send_sync runs in worker threads."""

    def __init__(self, limit: int = mail.GRAPH_MAILBOX_CONCURRENCY) -> None:
        self.limit = limit
        self.in_flight = 0
        self.peak = 0
        self.accepted = 0
        self.deferred = 0
        self._lock = threading.Lock()

    def send(self, url: str, headers: dict[str, str], payload: dict) -> None:
        with self._lock:
            if self.in_flight >= self.limit:
                self.deferred += 1
                raise mail.GraphRetryableError(429, 0.0)
            self.in_flight += 1
            self.peak = max(self.peak, self.in_flight)
        try:
            time.sleep(0.02)
        finally:
            with self._lock:
                self.in_flight -= 1
                self.accepted += 1
