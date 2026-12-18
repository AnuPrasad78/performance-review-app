"""The `AiClient` reliability contract, exercised against `httpx.MockTransport`
only — no network, no SDK. Covers the fallback semantics (transport failure,
5xx, unparseable body fall through; 4xx never does), the retry attempts, the
wall-clock budget, and the structured error envelopes."""

import asyncio
import json
import time

import httpx
import pytest

from app.core.ai import openai_provider as openai_provider_module
from app.core.ai.client import AiClient, total_budget_seconds
from app.core.ai.gateway import GatewayProvider
from app.core.ai.openai_provider import OpenAiProvider
from app.core.ai.schemas import ChatMessage, LlmRequest
from app.core.config import Settings
from app.core.errors import AppError

GATEWAY_HOST = "gateway.internal"
OPENAI_HOST = "api.openai.com"

REQUEST = LlmRequest(messages=[ChatMessage(role="user", content="summarize this")])

#: Timeout the test providers run with — kept short so budget tests stay quick.
TEST_TIMEOUT_SECONDS = 5


def settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "database_url": "postgresql+asyncpg://user:password@localhost:5432/review",
        "ai_gateway_base_url": f"https://{GATEWAY_HOST}/v1",
        "ai_gateway_api_key": "gateway-key",
        "ai_gateway_model": "gateway-model",
        "ai_openai_api_key": "openai-key",
        "ai_openai_model": "openai-model",
        "ai_timeout_seconds": TEST_TIMEOUT_SECONDS,
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


def body(content: str) -> dict[str, object]:
    return {"choices": [{"message": {"role": "assistant", "content": content}}]}


def recording_transport(
    responses: dict[str, object], record: list[httpx.Request]
) -> httpx.MockTransport:
    """One handler for both providers: the request's host decides the answer.
    A dict is a 200 JSON body; a (status, body) tuple is a JSON answer with
    that status; an exception instance is raised (transport failure); a bare
    int is a status-only response."""

    def handler(request: httpx.Request) -> httpx.Response:
        record.append(request)
        answer = responses[request.url.host]
        if isinstance(answer, Exception):
            raise answer
        if isinstance(answer, tuple):
            status, payload = answer
            return httpx.Response(status, json=payload)
        if isinstance(answer, dict):
            return httpx.Response(200, json=answer)
        return httpx.Response(answer)

    return httpx.MockTransport(handler)


def provider_chain(
    transport: httpx.MockTransport, **overrides: object
) -> tuple[GatewayProvider, OpenAiProvider]:
    # Both providers share one transport-backed client; the mock dispatches
    # on the URL host, so each still answers as its own endpoint.
    resolved = settings(**overrides)
    shared = httpx.AsyncClient(transport=transport)
    return GatewayProvider(resolved, shared), OpenAiProvider(resolved, shared)


def make_client(
    transport: httpx.MockTransport,
    *,
    max_retries: int = 2,
    budget_seconds: float | None = None,
    **settings_overrides: object,
) -> AiClient:
    gateway, openai = provider_chain(transport, **settings_overrides)
    budget = (
        budget_seconds
        if budget_seconds is not None
        else total_budget_seconds(2, max_retries, TEST_TIMEOUT_SECONDS)
    )
    return AiClient(
        [gateway, openai],
        max_retries=max_retries,
        budget_seconds=budget,
    )


async def test_happy_path_answers_from_the_first_provider() -> None:
    record: list[httpx.Request] = []
    transport = recording_transport(
        {GATEWAY_HOST: body("chunk one."), OPENAI_HOST: body("should not be reached")},
        record,
    )
    client = make_client(transport)

    response = await client.complete(REQUEST)

    assert response.content == "chunk one."
    assert [request.url.host for request in record] == [GATEWAY_HOST]
    payload = json.loads(record[0].content)
    assert payload["model"] == "gateway-model"
    assert payload["messages"] == [{"role": "user", "content": "summarize this"}]


async def test_images_ride_the_multimodal_content_parts() -> None:
    record: list[httpx.Request] = []
    transport = recording_transport(
        {GATEWAY_HOST: body("read."), OPENAI_HOST: body("should not be reached")},
        record,
    )
    client = make_client(transport)

    response = await client.complete(
        LlmRequest(
            messages=[
                ChatMessage(role="system", content="You read documents."),
                ChatMessage(
                    role="user",
                    content="Summarize this supporting document.",
                    images=["data:image/png;base64,QUJD"],
                ),
            ]
        )
    )

    assert response.content == "read."
    payload = json.loads(record[0].content)
    assert payload["messages"] == [
        {"role": "system", "content": "You read documents."},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "Summarize this supporting document."},
                {"type": "image_url", "image_url": {"url": "data:image/png;base64,QUJD"}},
            ],
        },
    ]


async def test_transport_failure_falls_through_to_the_next_provider() -> None:
    record: list[httpx.Request] = []
    transport = recording_transport(
        {GATEWAY_HOST: httpx.ConnectTimeout("timed out"), OPENAI_HOST: body("from openai")},
        record,
    )
    client = make_client(transport, max_retries=0)

    response = await client.complete(REQUEST)

    assert response.content == "from openai"
    assert [request.url.host for request in record] == [GATEWAY_HOST, OPENAI_HOST]


async def test_fallback_reaches_the_configured_openai_compatible_endpoint() -> None:
    # Azure OpenAI's v1 endpoint: same wire format, the deployment as model.
    azure_host = "example-resource.openai.azure.com"
    record: list[httpx.Request] = []
    transport = recording_transport(
        {GATEWAY_HOST: 503, azure_host: body("from azure openai")}, record
    )
    client = make_client(
        transport,
        max_retries=0,
        ai_openai_base_url=f"https://{azure_host}/openai/v1/",
        ai_openai_model="gpt-4.1-mini",
    )

    response = await client.complete(REQUEST)

    assert response.content == "from azure openai"
    fallback = record[-1]
    assert str(fallback.url) == f"https://{azure_host}/openai/v1/chat/completions"
    assert fallback.headers["Authorization"] == "Bearer openai-key"
    assert json.loads(fallback.content)["model"] == "gpt-4.1-mini"


def test_fallback_without_a_base_url_is_not_configured() -> None:
    assert not openai_provider_module.is_configured(settings(ai_openai_base_url=" "))


async def test_5xx_falls_through_to_the_next_provider() -> None:
    record: list[httpx.Request] = []
    transport = recording_transport(
        {GATEWAY_HOST: 503, OPENAI_HOST: body("from openai")}, record
    )
    client = make_client(transport, max_retries=0)

    response = await client.complete(REQUEST)

    assert response.content == "from openai"


async def test_unparseable_body_falls_through_to_the_next_provider() -> None:
    record: list[httpx.Request] = []
    transport = recording_transport(
        {GATEWAY_HOST: {"choices": []}, OPENAI_HOST: body("from openai")}, record
    )
    client = make_client(transport, max_retries=0)

    response = await client.complete(REQUEST)

    assert response.content == "from openai"


async def test_4xx_is_terminal_and_never_reaches_the_next_provider() -> None:
    record: list[httpx.Request] = []
    transport = recording_transport(
        {GATEWAY_HOST: 401, OPENAI_HOST: body("should not be reached")}, record
    )
    client = make_client(transport)

    with pytest.raises(AppError) as raised:
        await client.complete(REQUEST)

    assert raised.value.code == "ai_request_rejected"
    assert raised.value.status_code == 502
    assert [request.url.host for request in record] == [GATEWAY_HOST]


async def test_4xx_detail_carries_the_provider_message() -> None:
    record: list[httpx.Request] = []
    transport = recording_transport(
        {
            GATEWAY_HOST: httpx.ConnectTimeout("timed out"),
            OPENAI_HOST: (400, {"error": {"message": "max_tokens is too large"}}),
        },
        record,
    )
    client = make_client(transport, max_retries=0)

    with pytest.raises(AppError) as raised:
        await client.complete(REQUEST)

    assert "max_tokens is too large" in raised.value.detail
    assert raised.value.code == "ai_request_rejected"
    assert [request.url.host for request in record] == [GATEWAY_HOST, OPENAI_HOST]


async def test_failed_attempts_are_retried_on_the_same_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record: list[httpx.Request] = []
    transport = recording_transport({GATEWAY_HOST: 503, OPENAI_HOST: body("from openai")}, record)
    # With max_retries=2 the gateway gets three attempts before the chain
    # moves on; the backoff is shrunk to keep the test quick.
    monkeypatch.setattr("app.core.ai.client.BACKOFF_SECONDS", 0.01)
    client = make_client(transport)

    started = time.monotonic()
    response = await client.complete(REQUEST)
    elapsed = time.monotonic() - started

    assert response.content == "from openai"
    assert [request.url.host for request in record] == [GATEWAY_HOST] * 3 + [OPENAI_HOST]
    # The two backoff sleeps (0.01 + 0.02) must actually happen between attempts.
    assert elapsed >= 0.03


async def test_every_provider_failing_answers_the_structured_envelope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record: list[httpx.Request] = []
    transport = recording_transport({GATEWAY_HOST: 503, OPENAI_HOST: 503}, record)
    monkeypatch.setattr("app.core.ai.client.BACKOFF_SECONDS", 0.0)
    client = make_client(transport)

    with pytest.raises(AppError) as raised:
        await client.complete(REQUEST)

    assert raised.value.code == "ai_provider_unavailable"
    assert raised.value.status_code == 503
    assert len(record) == 6  # (max_retries + 1) attempts x 2 providers


async def test_unconfigured_chain_answers_ai_not_configured() -> None:
    client = AiClient([], max_retries=2, budget_seconds=30.0)

    with pytest.raises(AppError) as raised:
        await client.complete(REQUEST)

    assert raised.value.code == "ai_not_configured"
    assert raised.value.status_code == 503


async def test_total_budget_caps_the_wall_clock_time() -> None:
    async def slow_handler(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(5.0)
        return httpx.Response(200, json=body("late"))

    # The providers' own timeouts are generous; the client's budget is not.
    # The budget must bound the call long before any request would return.
    client = make_client(
        httpx.MockTransport(slow_handler),
        max_retries=1,
        budget_seconds=0.5,
        ai_timeout_seconds=30,
    )

    started = time.monotonic()
    with pytest.raises(AppError) as raised:
        await client.complete(REQUEST)
    elapsed = time.monotonic() - started

    assert raised.value.code == "ai_provider_unavailable"
    assert elapsed < 4.0


async def test_budget_exhausted_mid_chain_skips_the_remaining_providers() -> None:
    record: list[httpx.Request] = []

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        record.append(request)
        await asyncio.sleep(1.0)
        return httpx.Response(200, json=body("late"))

    gateway, openai = provider_chain(httpx.MockTransport(slow_handler))
    client = AiClient([gateway, openai], max_retries=0, budget_seconds=0.5)

    with pytest.raises(AppError) as raised:
        await client.complete(REQUEST)

    assert raised.value.code == "ai_provider_unavailable"
    # The second provider never gets an attempt: the budget was spent.
    assert [request.url.host for request in record] == [GATEWAY_HOST]


def test_budget_math_leaves_sleeps_and_attempts_accounted() -> None:
    # 2 providers x (3 attempts x 10s) + backoff sleeps 0.5*(1+2) per provider.
    assert total_budget_seconds(2, 2, 10.0) == pytest.approx(2 * (30 + 1.5))
