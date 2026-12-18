"""The OpenAI-style REST talk — the package's only httpx plumbing.

The company gateway and OpenAI speak the same wire format, so the HTTP
client lives here once and each provider is a config-only subclass
(`gateway.py`, `openai_provider.py`). A future provider with a different
wire format gets its own module beside these; nothing in this file changes.

Failure mapping, per the provider contract in `base.py`: transport errors
and 5xx are `ProviderUnavailable`, a 4xx is `ProviderRequestRejected`, and
a body that does not validate into `LlmResponse` is treated like any other
provider failure (unavailable) — a provider that answers garbage is as
unusable as one that answers slowly.
"""

import logging

import httpx
from pydantic import ValidationError

from app.core.ai.base import ProviderRequestRejected, ProviderUnavailable
from app.core.ai.schemas import ChatMessage, LlmRequest, LlmResponse

logger = logging.getLogger("app.ai")

#: The OpenAI-style chat-completions path, appended to the configured base URL.
_COMPLETIONS_PATH = "/chat/completions"


class OpenAiStyleProvider:
    def __init__(
        self,
        *,
        name: str,
        base_url: str,
        api_key: str,
        model: str,
        http_client: httpx.AsyncClient,
        timeout_seconds: float,
    ) -> None:
        self.name = name
        self._base_url = base_url.rstrip("/")
        self._api_key = api_key
        self._model = model
        self._http_client = http_client
        self._timeout_seconds = timeout_seconds

    async def complete(self, request: LlmRequest) -> LlmResponse:
        payload: dict[str, object] = {
            "model": self._model,
            "messages": [_wire_message(message) for message in request.messages],
        }
        if request.max_tokens is not None:
            payload["max_tokens"] = request.max_tokens
        if request.temperature is not None:
            payload["temperature"] = request.temperature

        url = self._base_url + _COMPLETIONS_PATH
        try:
            response = await self._http_client.post(
                url,
                json=payload,
                headers={"Authorization": f"Bearer {self._api_key}"},
                timeout=httpx.Timeout(self._timeout_seconds),
            )
        except httpx.HTTPError as error:
            raise ProviderUnavailable(
                f"{self.name}: transport failure ({type(error).__name__})"
            ) from error

        if response.status_code >= 500:
            raise ProviderUnavailable(
                f"{self.name}: server error {response.status_code}"
            )
        if response.status_code >= 400:
            raise ProviderRequestRejected(
                _refusal_detail(response), response.status_code
            )

        try:
            choices = response.json()["choices"]
            message_content = choices[0]["message"]["content"]
            return LlmResponse.model_validate({"content": message_content})
        except (KeyError, IndexError, TypeError, ValueError, ValidationError) as error:
            logger.info("%s returned an unparseable body", self.name)
            raise ProviderUnavailable(
                f"{self.name}: response body does not validate"
            ) from error


def _wire_message(message: ChatMessage) -> dict[str, object]:
    """The OpenAI-style wire form: plain content when the message carries no
    images, otherwise the multimodal content-parts list — text first, then
    one image part per data URI."""
    if not message.images:
        return message.model_dump(exclude={"images"})
    return {
        "role": message.role,
        "content": [
            {"type": "text", "text": message.content},
            *[
                {"type": "image_url", "image_url": {"url": data_uri}}
                for data_uri in message.images
            ],
        ],
    }


def _refusal_detail(response: httpx.Response) -> str:
    """The provider's own words for a 4xx when it offered any, else a
    generic refusal. The key is never echoed and the body is not logged."""
    try:
        message = response.json()["error"]["message"]
        if isinstance(message, str) and message.strip():
            return message
    except (KeyError, TypeError, ValueError):
        pass
    return f"{response.status_code}: the provider rejected the request."
