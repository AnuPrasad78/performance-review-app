"""The AI provider seam: provider-agnostic chat completion for this app's
features. Knows nothing about documents, evaluations or reviews — domain
consumers inject an `AiClient` and own their own logic.

Provider order is configuration: the internal company gateway first, the
public OpenAI API as fallback, in all environments. Nothing is persisted;
a call returns the model's text or a structured `AppError` envelope.
"""

from app.core.ai.base import LlmProvider, ProviderRequestRejected, ProviderUnavailable
from app.core.ai.client import AiClient, get_ai_client
from app.core.ai.schemas import ChatMessage, LlmRequest, LlmResponse

__all__ = [
    "AiClient",
    "ChatMessage",
    "LlmProvider",
    "LlmRequest",
    "LlmResponse",
    "ProviderRequestRejected",
    "ProviderUnavailable",
    "get_ai_client",
]
