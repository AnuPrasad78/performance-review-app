"""`AiClient` — the ordered provider chain with retries, fallback and a
hard wall-clock budget.

Reliability contract (one place, so callers can trust it): each provider
gets `PR_AI_MAX_RETRIES + 1` attempts with a short backoff; a fallback-able
failure (`ProviderUnavailable`, or the attempt running past the budget)
moves on to the next attempt and then the next provider; a provider 4xx is
never retried or fallen through — the same broken request would fail twice
— and surfaces as the structured `ai_request_rejected` envelope. The whole
`complete()` call is bounded by a total budget computed from the per-attempt
timeouts, so no caller hangs past a predictable wall-clock time; whatever
remains when the budget is spent answers `ai_provider_unavailable`.

The client knows nothing about documents, evaluations or reviews — its only
inputs are providers and two settings-derived numbers. The FastAPI
dependency at the bottom is the composition root: it reads the shared
`httpx.AsyncClient` created in the app lifespan and builds the configured
provider chain (gateway first, OpenAI second, unconfigured entries skipped).
"""

import asyncio
import logging
import time
from collections.abc import Sequence

import httpx
from fastapi import Request

from app.core.ai import gateway as gateway_module
from app.core.ai import openai_provider as openai_provider_module
from app.core.ai.base import LlmProvider, ProviderRequestRejected, ProviderUnavailable
from app.core.ai.schemas import LlmRequest, LlmResponse
from app.core.config import Settings, get_settings
from app.core.errors import AppError

logger = logging.getLogger("app.ai")

#: Backoff before retry attempt n is `BACKOFF_SECONDS * n` — short by design,
#: the budget math in `total_budget_seconds` accounts for every sleep.
BACKOFF_SECONDS = 0.5


def total_budget_seconds(
    provider_count: int, max_retries: int, timeout_seconds: float
) -> float:
    """The wall-clock ceiling for one `complete()` call: every attempt's
    timeout plus every backoff sleep, summed over the provider chain.
    Conservative on purpose — an attempt may end early under the deadline;
    the budget must never be the thing that runs out first."""
    attempts_per_provider = max_retries + 1
    sleeps_per_provider = BACKOFF_SECONDS * max_retries * (max_retries + 1) / 2
    return provider_count * (attempts_per_provider * timeout_seconds + sleeps_per_provider)


class AiClient:
    def __init__(
        self,
        providers: Sequence[LlmProvider],
        *,
        max_retries: int,
        budget_seconds: float,
    ) -> None:
        self._providers = list(providers)
        self._max_retries = max_retries
        self._budget_seconds = budget_seconds

    async def complete(self, request: LlmRequest) -> LlmResponse:
        if not self._providers:
            raise AppError(
                "The AI service is not configured.",
                code="ai_not_configured",
                status_code=503,
            )
        deadline = time.monotonic() + self._budget_seconds
        for provider in self._providers:
            response = await self._complete_on(provider, request, deadline)
            if response is not None:
                return response
        raise AppError(
            "The AI summary service is unavailable right now. Try again shortly.",
            code="ai_provider_unavailable",
            status_code=503,
        )

    async def _complete_on(
        self, provider: LlmProvider, request: LlmRequest, deadline: float
    ) -> LlmResponse | None:
        """One provider's retry loop: `None` means every attempt failed in a
        way the next provider may still fix. A provider 4xx raises the
        terminal envelope immediately — the chain stops there."""
        for attempt in range(self._max_retries + 1):
            if attempt > 0:
                delay = BACKOFF_SECONDS * attempt
                if time.monotonic() + delay >= deadline:
                    return None
                await asyncio.sleep(delay)
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            try:
                async with asyncio.timeout(remaining):
                    return await provider.complete(request)
            except ProviderRequestRejected as error:
                raise AppError(
                    f"The AI provider rejected the request: {error.detail}",
                    code="ai_request_rejected",
                    status_code=502,
                ) from error
            except (ProviderUnavailable, TimeoutError) as error:
                logger.warning(
                    "ai provider %s attempt %d failed: %s",
                    provider.name,
                    attempt + 1,
                    type(error).__name__,
                )
        return None


def create_shared_http_client() -> httpx.AsyncClient:
    """The process-wide client for AI provider talk — created once in the
    app lifespan (never inside a service or route) and closed on shutdown.
    Per-request timeouts are set by the providers, so no default here."""
    return httpx.AsyncClient()


def build_providers(
    settings: Settings, http_client: httpx.AsyncClient
) -> list[LlmProvider]:
    providers: list[LlmProvider] = []
    if gateway_module.is_configured(settings):
        providers.append(gateway_module.GatewayProvider(settings, http_client))
    if openai_provider_module.is_configured(settings):
        providers.append(openai_provider_module.OpenAiProvider(settings, http_client))
    return providers


async def get_ai_client(request: Request) -> AiClient:
    """The injected AI client: the shared HTTP client from app state, the
    configured provider chain from settings, and the reliability knobs from
    the same settings. Tests override this dependency wholesale."""
    settings = get_settings()
    http_client: httpx.AsyncClient = request.app.state.http_client
    providers = build_providers(settings, http_client)
    return AiClient(
        providers,
        max_retries=settings.ai_max_retries,
        budget_seconds=total_budget_seconds(
            len(providers), settings.ai_max_retries, float(settings.ai_timeout_seconds)
        ),
    )
