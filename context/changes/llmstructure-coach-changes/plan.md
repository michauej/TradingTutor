# Coach LLM Structured Output and Client Models Implementation Plan

## Overview

Harden the coach LLM contract by replacing marker-based parsing (`VERDICT:` / `ANALYSIS:`) with a strict JSON response format, extract LM Studio request/response DTOs from nested private classes into a dedicated `TradingTutor.Coaching.Llm.Models` namespace, and make coach findings actionable in Diary by grouping trades per activated rule and allowing click-to-filter on chart.

## Current State Analysis

Coach analyze currently depends on free-text behavior from the model:
- `CoachResponseParser` splits raw text by marker substrings and allows weak fallbacks.
- `LmStudioClient` returns raw assistant text and does not send a structured `response_format`.
- LM Studio request/response DTOs are private nested classes in `LmStudioClient`, which hides the wire contract and makes targeted contract tests harder.
- API and frontend already consume a structured backend response (`verdict`, `analysis`), so the fragile part is only the LLM-to-backend boundary.

## Desired End State

The coach module requests a JSON response from the model with two required fields: `verdict` and `analysis`. Backend parsing is strict: malformed or missing JSON fields fail the coach call and flow through existing error mapping. DTO classes that define LM Studio wire payloads live in `TradingTutor.Coaching.Llm.Models` and are testable directly. For each activated rule, backend findings provide deterministic `relatedTradeIds`, and Diary can filter chart markers/spans and closed-trade list to only those trades after rule click.

### Key Discoveries:

- Current parser is marker-based and tolerant, with fallback behavior on malformed output.
- System prompt does not currently enforce an output schema.
- `LmStudioClient` currently sends `model`, `messages`, and `temperature` only.
- Existing middleware already maps LM failures to client-facing errors; no controller redesign is required for this change.
- `RuleFinding` already supports `RelatedTradeIds`; UI currently renders findings text only and does not apply finding-based chart filters.

## What We're NOT Doing

- No rename of public API fields (`verdict`, `analysis`, `findings`, `tradeCount`).
- No `SessionService` constructor cleanup.
- No broad prompt quality rewrite beyond output-format instructions needed for JSON contract.
- No streaming or partial-results mode.

## Implementation Approach

Cut over directly to structured JSON output. Do not keep runtime fallback to marker parsing. Keep failure semantics explicit: if the model response is not valid contract JSON, the request fails.

Implement in this order:
1. Extract LM Studio transport DTOs to `Llm.Models`.
2. Add strict contract prompt + `response_format` request shape support in `LmStudioClient`.
3. Replace marker parser with JSON parser that validates required fields.
4. Update tests to verify request body contract and parse failure behavior.
5. Add finding-driven UI filtering in Diary using `relatedTradeIds` (single active finding at a time).

## Critical Implementation Details

### State sequencing

Do not return partial values from malformed model replies. Parse and validate the JSON contract first; only then return `(verdict, analysis)` to `CoachAnalyzeService`. This preserves all-or-nothing semantics.

### Debug & observability

On parse failure, log a truncated raw model payload for diagnosis, but keep current user-facing failure flow (no new API payload fields). This supports operational troubleshooting without changing the HTTP contract.

## Phase 1: Extract LM Studio transport models

### Overview

Make the LM Studio wire contract explicit and reusable by moving nested client DTOs into dedicated model types.

### Changes Required:

#### 1. Add transport model namespace

**File**: `backend/TradingTutor.Coaching/Llm/Models/*.cs`

**Intent**: Expose request and response wire shapes as first-class types in the coaching assembly.

**Contract**:
- Create types for chat completion request/response payload (`model`, `messages`, `temperature`, `choices`, `message` content).
- Keep names and serialization behavior aligned with LM Studio OpenAI-compatible API.
- Keep accessibility scoped to coaching assembly needs (internal is preferred).

#### 2. Update `LmStudioClient` to use extracted models

**File**: `backend/TradingTutor.Coaching/Llm/LmStudioClient.cs`

**Intent**: Remove nested private DTO classes and consume extracted model types.

**Contract**:
- Replace private nested DTO definitions with `Llm.Models` types.
- Preserve endpoint path and existing non-OK handling behavior.
- Preserve serialization policy compatibility with current request style.

### Success Criteria:

#### Automated Verification:

- `dotnet build TradingTutor.slnx` succeeds after DTO extraction.
- `dotnet test --filter LmStudioClientTests` passes with unchanged behavior in happy/error transport paths.

#### Manual Verification:

- No manual verification required for this phase.

**Implementation Note**: After completing this phase and all automated verification passes, pause for human confirmation before proceeding.

---

## Phase 2: Strict JSON LLM output contract

### Overview

Introduce a strict structured output contract for coach replies, remove marker-based parsing, and fail on malformed model output.

### Changes Required:

#### 1. Update prompt contract

**File**: `backend/TradingTutor.Coaching/Llm/CoachPromptBuilder.cs`

**Intent**: Explicitly instruct model output to match strict JSON contract.

**Contract**:
- System instructions require a JSON object with required string fields `verdict` and `analysis`.
- Keep existing analytical constraints (no invented trades, constructive tone).
- Avoid extra prose around JSON payload.

#### 2. Update LM request to structured output mode

**File**: `backend/TradingTutor.Coaching/Llm/LmStudioClient.cs`, `backend/TradingTutor.Coaching/Llm/Models/*.cs`

**Intent**: Ask LM Studio for JSON output using request-level structure controls when supported.

**Contract**:
- Add request shape support for structured output (`response_format` object).
- Keep compatibility with configured model/base URL.
- Preserve existing timeout, cancellation, and non-OK handling.

#### 3. Replace marker parser with strict JSON parser

**File**: `backend/TradingTutor.Coaching/Llm/CoachResponseParser.cs`

**Intent**: Remove fragile marker splitting and enforce required JSON fields.

**Contract**:
- Parse assistant text as JSON object.
- Require non-empty `verdict` and `analysis` values.
- On invalid JSON or missing required fields, throw a deterministic parsing exception type handled by current failure path.
- Remove marker fallback behavior and reverse-order handling.

#### 4. Keep API contract unchanged

**File**: `backend/TradingTutor.API/Controllers/CoachController.cs` (verify-only), `backend/TradingTutor.Core/Models/CoachAnalyzeResponse.cs` (verify-only)

**Intent**: Ensure structured-output migration is internal and does not break client-facing schema.

**Contract**:
- No field renames and no new response fields.
- Existing 200/4xx/5xx behavior remains functionally consistent for callers.

#### 5. Update and expand tests

**File**: `tests/TradingTutor.Tests/LmStudioClientTests.cs`, `tests/TradingTutor.Tests/CoachAnalyzeServiceTests.cs`, parser-focused tests

**Intent**: Lock structured contract behavior and guard regressions.

**Contract**:
- Assert LM request body includes structured-output field(s) and expected chat message layout.
- Assert parser accepts valid JSON contract and rejects malformed/missing-field outputs.
- Assert analyze flow surfaces parser/LM failures as failed request path (no silent fallback content).
- Keep tests deterministic; no live LM dependency.

### Success Criteria:

#### Automated Verification:

- `dotnet test --filter "LmStudioClientTests|CoachAnalyzeServiceTests"` passes with new JSON contract assertions.
- `dotnet test` passes for the full solution.
- `dotnet build TradingTutor.slnx` passes.

#### Manual Verification:

- With LM Studio running, `POST /api/coach/analyze` returns non-empty `verdict` and `analysis` from JSON contract output.
- If model returns malformed output (simulated through tests or controlled stub), API request fails instead of returning fallback text.
- Frontend diary coach view still renders response without UI code changes.

**Implementation Note**: After completing this phase and all automated verification passes, pause for human confirmation before any further scope.

---

## Phase 3: Group findings and click-to-filter on chart

### Overview

Make coach findings interactive in Diary: show grouped rule findings with trade counts, and let user click one rule to filter chart and trades to matching `relatedTradeIds`.

### Changes Required:

#### 1. Guarantee finding-to-trade links in backend rules

**File**: `backend/TradingTutor.Coaching/Rules/*.cs` and any rule pack mapping code

**Intent**: Ensure each activated finding can drive exact trade filtering in UI.

**Contract**:
- Every finding emitted from rules must set `relatedTradeIds` to non-empty IDs of matched trades whenever rule semantics are trade-specific.
- Rule ids stay stable and unique.
- Findings with empty `relatedTradeIds` are not shown in Diary findings list.

#### 2. Add finding selection state in Diary

**File**: `frontend/src/components/DiaryPage.tsx`

**Intent**: Let user activate one finding and view only matching trades.

**Contract**:
- Add local selection state: active finding id (or none).
- Finding list displays grouped items with count of related trades.
- Clicking a finding toggles filter on/off; only one finding active at a time.
- Render only findings that have at least one related trade id.

#### 3. Apply finding filter to chart and closed trade table

**File**: `frontend/src/components/DiaryPage.tsx` and helper functions under `frontend/src/diary/` if needed

**Intent**: Show only finding-related trades on chart after click.

**Contract**:
- Filtered closed trades used for markers, spans, summary, and closed-trades table are intersected with current form filters and active finding trade IDs.
- If no finding selected, existing filters keep current behavior.
- Open lots are not filtered by finding unless explicitly mapped (default: keep current open-lot behavior unchanged).

#### 4. Frontend tests for finding filter behavior

**File**: frontend unit/component tests (existing Diary/coach test areas)

**Intent**: Lock interaction behavior and prevent regressions.

**Contract**:
- Verify grouped findings render with counts.
- Verify click on finding filters markers/spans/trade rows to matching trade ids.
- Verify second click clears finding filter.
- Verify findings with empty `relatedTradeIds` are hidden.

### Success Criteria:

#### Automated Verification:

- Frontend tests pass for finding grouping and click-to-filter behavior.
- `npm run typecheck` passes.
- `npm run lint` passes.

#### Manual Verification:

- After Analyze success, only finding groups with related trades are visible with trade counts.
- Clicking finding `hold time < 60s` shows only matching trades on chart and in closed-trades table.
- Clearing finding selection restores full filtered dataset.

**Implementation Note**: After completing this phase and all automated verification passes, pause for human confirmation.

---

## Testing Strategy

### Unit Tests:

- Parser validity checks for accepted/rejected JSON payloads.
- DTO serialization and request-body contract checks in LM client tests.
- Analyze-service propagation behavior when parser fails.
- Diary finding-filter helpers and selection behavior.

### Integration Tests:

- Controller-level behavior can remain covered by existing integration style and mocked service paths; no live LM integration is required for CI.

### Manual Testing Steps:

1. Start API with LM Studio configured and running.
2. Trigger coach analyze for a session with at least five closed trades.
3. Verify successful coach payload in existing API shape.
4. Validate malformed-output behavior via targeted test doubles (failure, no fallback text in API success payload).
5. Run Analyze, click one finding, and confirm chart/trade list show only related trades.

## Performance Considerations

- JSON parsing overhead is negligible relative to model latency.
- Keep parse-failure logging truncated to avoid large payload logs.
- Preserve existing timeout constraints for local LM responsiveness.

## Migration Notes

- This is an internal contract migration. No data migration is needed.
- Existing tests that depend on marker strings must be updated to JSON fixture strings.
- Runtime behavior intentionally becomes stricter; malformed model replies now fail fast.
- Findings without trade linkage are hidden in the Diary findings list.

## Addendum (2026-11-29): Coach HTTP timeout

Default `Coach:TimeoutSeconds` raised from 30 to 60 in `CoachOptions` and appsettings. Larger coach batches and local LM Studio latency often exceeded 30s; 60s keeps the same failure path with more headroom.

## References

- `backend/TradingTutor.Coaching/Llm/LmStudioClient.cs`
- `backend/TradingTutor.Coaching/Llm/CoachResponseParser.cs`
- `backend/TradingTutor.Coaching/Llm/CoachPromptBuilder.cs`
- `backend/TradingTutor.Coaching/CoachLlmAnalyzer.cs`
- `backend/TradingTutor.API/Controllers/CoachController.cs`
- `tests/TradingTutor.Tests/LmStudioClientTests.cs`
- `tests/TradingTutor.Tests/CoachAnalyzeServiceTests.cs`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles.

### Phase 1: Extract LM Studio transport models

#### Automated

- [x] 1.1 `dotnet build TradingTutor.slnx` succeeds after DTO extraction
- [x] 1.2 `dotnet test --filter LmStudioClientTests` passes

#### Manual

- [ ] 1.3 Human confirmation to proceed to Phase 2

### Phase 2: Strict JSON LLM output contract

#### Automated

- [x] 2.1 `dotnet test --filter "LmStudioClientTests|CoachAnalyzeServiceTests"` passes
- [x] 2.2 `dotnet test` full suite passes
- [x] 2.3 `dotnet build TradingTutor.slnx` passes

#### Manual

- [ ] 2.4 LM Studio running: `POST /api/coach/analyze` returns non-empty `verdict` + `analysis`
- [ ] 2.5 Malformed model output fails request (no fallback marker parsing)
- [ ] 2.6 Existing frontend coach panel still renders API payload without UI changes

### Phase 3: Group findings and click-to-filter on chart

#### Automated

- [x] 3.1 Frontend tests pass for grouped findings and finding-based filtering
- [x] 3.2 `npm run typecheck` passes
- [x] 3.3 `npm run lint` passes

#### Manual

- [ ] 3.4 Findings show grouped trade counts after analyze
- [ ] 3.5 Clicking `hold time < 60s` shows only matching trades on chart
- [ ] 3.6 Clearing selection restores full filtered chart/trade set
