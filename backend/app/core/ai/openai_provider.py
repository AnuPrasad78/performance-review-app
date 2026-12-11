"""The public OpenAI API — the fallback provider, last in the chain.

Config-only subclass of the shared OpenAI-style client; only the key and
model come from settings, the base URL is fixed.
"""

import httpx

from app.core.ai.openai_style import OpenAiStyleProvider
from app.core.config import Settings

#: The fixed public endpoint; no setting can point it elsewhere.
OPENAI_BASE_URL = "https://api.openai.com/v1"


class OpenAiProvider(OpenAiStyleProvider):
    def __init__(self, settings: Settings, http_client: httpx.AsyncClient) -> None:
        super().__init__(
            name="openai",
            base_url=OPENAI_BASE_URL,
            api_key=settings.ai_openai_api_key,
            model=settings.ai_openai_model,
            http_client=http_client,
            timeout_seconds=float(settings.ai_timeout_seconds),
        )


def is_configured(settings: Settings) -> bool:
    return (
        settings.ai_openai_api_key.strip() != ""
        and settings.ai_openai_model.strip() != ""
    )
