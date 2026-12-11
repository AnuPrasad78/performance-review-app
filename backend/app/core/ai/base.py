"""The provider seam: one async call, one response, two failure kinds.

A provider turns `LlmRequest` into `LlmResponse` and reports every failure
as one of the two exceptions below — the vocabulary `AiClient` routes on:

- `ProviderUnavailable` is fallback-able: the request may be retried on the
  same provider and, failing that, passed to the next one (timeout,
  connection error, HTTP 5xx, a body that does not parse into a
  `LlmResponse`).
- `ProviderRequestRejected` is terminal: the provider answered 4xx, so
  retrying or falling through would send the same broken request twice.
  `AiClient` turns it into the app's structured error envelope instead.
"""

from typing import Protocol, runtime_checkable

from app.core.ai.schemas import LlmRequest, LlmResponse


class ProviderUnavailable(Exception):
    """A provider failure a retry or the next provider may still fix."""


class ProviderRequestRejected(Exception):
    """The provider refused the request itself (HTTP 4xx).

    `status_code` is the provider's answer; `detail` is its own message if
    it offered one, else a generic refusal — nothing sensitive of ours.
    """

    def __init__(self, detail: str, status_code: int) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


@runtime_checkable
class LlmProvider(Protocol):
    """Anything that can complete a chat request. `name` identifies the
    provider in logs — counters and durations only, never request content."""

    name: str

    async def complete(self, request: LlmRequest) -> LlmResponse: ...
