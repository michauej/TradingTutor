# Coach LLM Structured Output and Client Models — Plan Brief

> Full plan: `context/changes/llmstructure-coach-changes/plan.md`

## What & Why

This change hardens the coach LLM integration by replacing fragile marker parsing (`VERDICT:` / `ANALYSIS:`) with a strict JSON response contract, extracting LM Studio transport DTOs from nested classes into explicit model files, and adding rule-driven chart filtering in Diary. The goal is predictable parsing, better contract visibility, and actionable coach findings on UI.

## Starting Point

Today, the backend asks the model for free text and parses it with marker substring logic. Also, Diary shows findings only as text: user cannot click a rule to isolate related trades on chart, even though findings already have `relatedTradeIds`.

## Desired End State

Coach LLM calls request and validate JSON output with required `verdict` and `analysis` fields. Malformed model output fails the request instead of degrading silently. LM Studio request/response payload types are extracted to `TradingTutor.Coaching.Llm.Models`, tests assert parser strictness and request body contract, and Diary lets user click a finding group (for example `hold time < 60s`) to show only matching trades on chart and in closed-trades list.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Scope | Structured JSON output + extracted DTOs | Covers both reliability and contract visibility concerns together. | Plan |
| Output format | JSON object with required fields | Removes marker fragility and supports deterministic validation. | Plan |
| Malformed output behavior | Strict failure | Prevents silent data-quality degradation in coach responses. | Plan |
| Rollout | Direct cutover (no marker fallback) | Keeps runtime behavior simple and avoids dual-parsing complexity. | Plan |
| Model classes visibility | Extract to internal `Llm.Models` namespace | Improves testability while limiting unnecessary public surface. | Plan |
| Public API shape | No changes | Protects frontend compatibility and keeps migration internal. | Plan |
| Test bar | Parser + LM client request-contract assertions + service tests | Gives focused regression protection at the true risk boundary. | Plan |
| Findings UX | Group findings and filter by clicked rule | Turns coach output into concrete chart investigation workflow. | Plan |

## Scope

**In scope:** backend coach prompt/output contract, LM Studio request shape, parser migration to JSON, LM DTO extraction, finding-to-trade linkage guarantees, Diary grouped findings UI, click-to-filter behavior, and related tests.

**Out of scope:** SessionService constructor cleanup, broad prompt-quality tuning, streaming/partial results, and API field renames.

## Architecture / Approach

The backend keeps current orchestration (`CoachAnalyzeService` -> `CoachLlmAnalyzer` -> `LmStudioClient`) but changes the model contract at the LM boundary. `LmStudioClient` sends structured-output hints and receives assistant content; `CoachResponseParser` enforces JSON validity and required fields; rule findings keep/guarantee `relatedTradeIds`; Diary shows only findings that have related trades and applies selected finding ids as an additional trade filter for chart markers/spans and closed-trades rows.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Extract transport models | `Llm.Models` DTO files and updated LM client wiring | Serialization mismatch during extraction |
| 2. Strict JSON contract | Prompt update, request structured output mode, strict parser, updated tests | Model/runtime may not always obey JSON contract |
| 3. Findings-driven chart filter | Grouped findings with click-to-filter on chart | Missing/empty trade links for some findings |

**Prerequisites:** existing coach pipeline and test suite in place (already true in current branch).
**Estimated effort:** ~2-3 focused sessions across 3 phases.

## Open Risks & Assumptions

- Assumes LM Studio + selected model supports structured-output request semantics used by the client.
- Strict parsing can increase failure rate short-term if model instructions are weak; test fixtures and prompt must be explicit.
- Existing middleware mapping for upstream coach failures remains acceptable for user-facing behavior.
- Some findings can be batch-level and may not map to trade ids; UI will hide these findings.

## Success Criteria (Summary)

- Coach parser accepts valid JSON contract and rejects malformed payloads deterministically.
- LM client request-contract tests verify structured-output request body fields.
- Clicking a finding group filters chart and closed-trades table to only related trades.
