"""The OpenAI API — the fallback provider, last in the chain.

Config-only subclass of the shared OpenAI-style client. The endpoint is the
public OpenAI API by default; `ai_openai_base_url` points it at another
OpenAI-wire host such as Azure OpenAI's v1 endpoint.
"""

import httpx

from app.core.ai.openai_style import OpenAiStyleProvider
from app.core.config import Settings


class OpenAiProvider(OpenAiStyleProvider):
    def __init__(self, settings: Settings, http_client: httpx.AsyncClient) -> None:
        super().__init__(
            name="openai",
            base_url=settings.ai_openai_base_url,
            api_key=settings.ai_openai_api_key,
            model=settings.ai_openai_model,
            http_client=http_client,
            timeout_seconds=float(settings.ai_timeout_seconds),
        )


def is_configured(settings: Settings) -> bool:
    return (
        settings.ai_openai_base_url.strip() != ""
        and settings.ai_openai_api_key.strip() != ""
        and settings.ai_openai_model.strip() != ""
    )
