# Implementation prompt — AI document summarizer

Copy everything below the line into your coding assistant. Decisions are already locked in
(on-demand generation, prod fallback allowed) — do not reopen them.

---

## Goal

Implement a reusable, provider-agnostic AI service in this FastAPI backend, and wire its first
consumer onto it: a document summarizer that extracts text from the supporting documents already
attached to self-evaluations (the manager view will display individual and consolidated summaries
during manager review).

Before writing any code: read `CLAUDE.md` and treat it as binding, then inspect the existing
backend structure — especially `app/services/supporting_documents.py`,
`app/repositories/document_repository.py`, `app/models/document.py`, `app/core/config.py`,
`app/core/errors.py`, `app/core/auth.py`, and `app/services/manager_access.py`. Reuse what exists;
do not restructure working code. After inspection, propose the exact file list you will create and
wait for my approval before implementing.

## Locked decisions (do not revisit)

- Summaries are generated **on demand only**. No new tables, no Alembic migration, no caching
  layer. Every "Summarize" call runs the full extraction → summarize pipeline fresh.
- Provider order: internal company LLM gateway first, OpenAI as fallback. The fallback is allowed
  in all environments.
- Summaries are never persisted. The response returns them to the caller and nothing is stored.

## Architecture to implement

```
app/core/ai/
    __init__.py
    schemas.py            # Pydantic wire models: ChatMessage, LlmRequest, LlmResponse
    base.py               # LlmProvider protocol: async complete(request) -> LlmResponse
    openai_style.py       # shared OpenAI-style REST client (httpx) — the only httpx plumbing
    gateway.py            # company gateway provider: thin config subclass of openai_style
    openai_provider.py    # OpenAI fallback provider: thin config subclass of openai_style
    client.py             # AiClient: ordered provider chain, timeouts, retries, fallback

app/services/text_extraction.py     # bytes -> text, dispatched on extension
app/services/document_summarizer.py # fetch docs, extract, chunk, map-reduce summaries
app/routers/ai_summary.py           # thin route, one use case
app/schemas/ai_summary.py           # request/response models for the route
```

Rationale: the gateway and OpenAI speak the same wire format, so the OpenAI-style HTTP client
lives once in `openai_style.py`; each provider is a config-only subclass. A future provider with a
different wire format gets its own module beside these — the seam stays per-provider.

## Hard requirements

1. **httpx only** — no provider SDKs anywhere.
2. **Async end to end.** One `httpx.AsyncClient` created at app startup (lifespan) and injected
   with `Depends()`. Never instantiated inside a service or route. No `httpx` sync calls.
3. **Provider-specific config only from environment**, via the typed `Settings` class in
   `app/core/config.py` with the `PR_` prefix, following its existing docstring-per-setting style.
   Nothing else reads env vars. Add the same entries to `.env.example` with comments.
4. **Reliability:** per-provider request timeout, 2 retry attempts per provider with short backoff,
   and a total budget so a caller is never left hanging past a bounded wall-clock time.
5. **Fallback semantics:** fall through to the next provider only on transport-level failures —
   timeout, connection error, HTTP 5xx, or a response body that fails Pydantic validation.
   A 4xx must NOT trigger fallback (the same broken request would fail twice); raise a structured
   error instead. Every provider response body is validated against `LlmResponse` (Pydantic) —
   treat anything that doesn't validate as a provider failure.
6. **Feature independence:** `core/ai/` knows nothing about documents, evaluations, or reviews.
   `document_summarizer.py` receives an injected provider-capable client and owns all domain logic.
7. **Errors** use the existing `AppError` hierarchy with machine-readable codes, consistent with
   `app/core/errors.py` and the existing document error codes (e.g. `document_empty`,
   `document_too_large`). New codes follow the same `snake_case` vocabulary.

## Summarizer behavior

- Input: the set of supporting documents for one evaluation (reuse the existing document
  repository/mappers; bytes come from `SupportingDocument.file_data` — re-select explicitly, the
  column is deferred).
- Text extraction (`text_extraction.py`): `.pdf` via pypdf, `.docx` via python-docx. Images
  (`.jpg/.jpeg/.png`) are not summarizable: return a per-document `document_not_summarizable`
  outcome — a graceful skip in the result, not an HTTP error for the whole request.
- Chunking: split extracted text on paragraph boundaries into chunks of
  `PR_AI_SUMMARY_CHUNK_CHARS` characters. Map: summarize each chunk. Reduce: one consolidation
  call per document (the individual summary). Consolidated summary: one final reduce over the
  individual summaries. If a document's text fits one chunk, skip the map step.
- Ceiling: enforce `PR_AI_SUMMARY_MAX_CONTEXT_CHARS` per request. Exceeding it produces a clear
  app error envelope, never a raw provider failure.
- The AI never receives raw bytes — only extracted text.

## Route and authorization

One route, one use case, e.g. `GET /api/evaluations/{evaluation_id}/documents/summary`, mounted
consistently with the existing routers. It must require auth (existing dependencies) and enforce
object-level authorization through the existing `manager_access.py` seam — a manager may summarize
only reportee evaluations, employees only their own, exactly like the existing document endpoints.
Response model declared explicitly; both individual and consolidated summaries included, with a
per-document list marking skips (`document_not_summarizable`) and empty documents.

## Settings to add

```
PR_AI_GATEWAY_BASE_URL, PR_AI_GATEWAY_API_KEY, PR_AI_GATEWAY_MODEL
PR_AI_OPENAI_API_KEY, PR_AI_OPENAI_MODEL (base URL may be fixed api.openai.com/v1)
PR_AI_TIMEOUT_SECONDS, PR_AI_MAX_RETRIES
PR_AI_SUMMARY_CHUNK_CHARS, PR_AI_SUMMARY_MAX_CONTEXT_CHARS
```

All typed on `Settings` with sensible prod-safe defaults where a default makes sense; keys default
to empty and the feature reports a clear "AI not configured" app error when unset rather than
crashing at boot.

## Testing

- `core/ai`: use `httpx.MockTransport` — no real network. Cover: happy path; timeout → fallback;
  5xx → fallback; invalid body (fails Pydantic) → fallback; 4xx → no fallback; retry backoff;
  both providers configured but all fail → structured error.
- `text_extraction` / chunker: unit tests for paragraph-boundary chunking, single-chunk shortcut,
  and the not-summarizable/empty paths (craft minimal real pdf/docx fixtures).
- `document_summarizer`: mock `AiClient` (its interface is injectable) — assert chunk count,
  per-document summaries, consolidated call, and ceiling behavior.
- Route: FastAPI TestClient with existing auth fixtures; cover authorization (non-reportee → 404,
  same envelope style as the existing document routes).
- Every bug fix later arrives with a regression test. A feature is not done without tests.

## Dependencies and versions

Add `pypdf` and `python-docx` to `requirements.txt`; verify `httpx` is a runtime dependency (not
only a test dependency). Check PyPI for the latest stable versions before pinning — do not guess.
No other new dependencies.

## Delivery order — separate branches, approval gate between each

1. **Branch 1:** `app/core/ai/` complete with its tests.
2. **Branch 2:** `text_extraction.py` + `document_summarizer.py` with their tests.
3. **Branch 3:** router, schemas, `.env.example`, route tests.
4. **Branch 4 (after 1–3 ship):** frontend — the summary entry point lives in the manager's
   **review flow** (the screen that opens when the manager clicks "start review" for an employee),
   not in the attachment panel. When the employee has attached documents, show a "View summary"
   button there that opens the summaries: per-document summaries, the consolidated summary, a
   loading state, and every backend error envelope mapped to its UI state. Before any UI work,
   read `docs/manager_view_design.md` (it is the design law for the manager view, not `docs/ui.md`):
   teal `#47a2b0`, Inter, mock radii 10–14px, collapsible sidebar.

Conventional Commits, small focused commits, no TODO stubs, no dead code, no `any`, no
`@ts-ignore`, type hints on every Python function. Frontend: atomic design rules per `CLAUDE.md`.

Log no document content and no PII at any level. State clearly in the PR description that shared
seams (`core/ai`) are new shared infrastructure.
