"""The internal company LLM gateway — the first provider in the chain.

Config-only subclass of the shared OpenAI-style client: everything that
distinguishes it from OpenAI is three settings values. A gateway the
environment has not configured is not a provider — `is_configured` is the
one rule for that, read by the client factory only.
"""

import httpx

from app.core.ai.openai_style import OpenAiStyleProvider
from app.core.config import Settings


class GatewayProvider(OpenAiStyleProvider):
    def __init__(self, settings: Settings, http_client: httpx.AsyncClient) -> None:
        super().__init__(
            name="gateway",
            base_url=settings.ai_gateway_base_url,
            api_key=settings.ai_gateway_api_key,
            model=settings.ai_gateway_model,
            http_client=http_client,
            timeout_seconds=float(settings.ai_timeout_seconds),
        )


def is_configured(settings: Settings) -> bool:
    return (
        settings.ai_gateway_base_url.strip() != ""
        and settings.ai_gateway_api_key.strip() != ""
        and settings.ai_gateway_model.strip() != ""
    )
