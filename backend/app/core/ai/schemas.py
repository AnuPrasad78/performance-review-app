"""Wire models shared by every AI provider.

One vocabulary for what goes to a model and what comes back, so providers
stay interchangeable behind `LlmProvider` and consumers never parse raw
provider payloads. The model id is deliberately not here: choosing a model
is provider configuration, not a per-request decision.
"""

from typing import Literal

from pydantic import BaseModel, Field


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str
    #: Image data URIs riding this message (`data:image/jpeg;base64,...`).
    #: Empty for plain text messages; a provider that cannot carry them
    #: rejects the request, which the callers degrade gracefully.
    images: list[str] = []


class LlmRequest(BaseModel):
    messages: list[ChatMessage]
    max_tokens: int | None = Field(default=None, ge=1)
    temperature: float | None = Field(default=None, ge=0, le=2)


class LlmResponse(BaseModel):
    content: str
