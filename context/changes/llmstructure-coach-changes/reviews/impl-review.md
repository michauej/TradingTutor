<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Coach LLM Structured Output and Client Models

- **Plan**: context/changes/llmstructure-coach-changes/plan.md
- **Scope**: Phases 1–3 of 3 (automated work marked done; manual gates still pending)
- **Date**: 2026-11-29
- **Verdict**: REJECTED (pre-triage); triage complete — criticals fixed
- **Findings**: 2 critical 4 warnings 2 observations
- **Triage**: F1 FIXED via Fix A; F2 FIXED; F3 FIXED; F4 FIXED differently (removed repair); F5 FIXED; F6 SKIPPED; F7 FIXED (60s + addendum); F8 FIXED (kept as-is)

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | WARNING |
| Safety & Quality | FAIL |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | PASS |

## Findings

### F1 — Session repair write under open read handle (non-atomic)

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend/TradingTutor.Trading/Storage/JsonSessionRepository.cs:107-114
- **Detail**: On duplicate-id repair during `GetSessionAsync`, `File.Create(path)` runs inside the `File.OpenRead` `using` block. On Windows the read share blocks the write. The write also truncates in place instead of the repo’s `.tmp` + `File.Move` pattern used by `UpsertSessionAsync`, so a failed serialize can destroy the session file.
- **Fix A ⭐ Recommended**: Dispose the read stream first, then write via the same atomic temp+move helper as upsert.
  - Strength: Fixes Windows lock failure and crash-safe write in one path; matches existing repository pattern.
  - Tradeoff: Small refactor to share write helper between get-repair and upsert.
  - Confidence: HIGH — Agent 2 and code inspection agree; upsert already shows the safe pattern.
  - Blind spot: No repository integration test yet for repair-on-read.
- **Fix B**: Repair only inside upsert/write paths; leave GetSession read-only.
  - Strength: Removes GET side effects and write-on-read risk.
  - Tradeoff: Existing duplicate-id session files stay broken until next save; finding filters still fail until rewrite.
  - Confidence: MEDIUM — depends whether load-time repair is required for Diary MVP.
  - Blind spot: Callers that only GET never get repaired.
- **Decision**: FIXED via Fix A

### F2 — JSON Schema field serialized as additional_properties

- **Severity**: ❌ CRITICAL
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend/TradingTutor.Coaching/Llm/LmStudioClient.cs:20-24,64-81
- **Detail**: `JsonSerializerOptions` uses `SnakeCaseLower` for the whole request body. Nested anonymous schema `additionalProperties` serializes as `additional_properties` (verified with a local serializer check). That is invalid JSON Schema and can break or weaken LM Studio `json_schema` strict mode — undermining the Phase 2 contract.
- **Fix**: Serialize the inner schema without snake_case (separate options, raw `JsonElement`, or `[JsonPropertyName("additionalProperties")]` on a typed schema), keep snake_case only for the OpenAI envelope.
- **Decision**: FIXED

### F3 — CoachResponseParseException maps to HTTP 500

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend/TradingTutor.API/Middleware/ExceptionHandlingMiddleware.cs:74-88
- **Detail**: Plan requires parse failures to flow through the existing failure path. `LmStudioException` maps to 502 with a coach-facing message; `CoachResponseParseException` falls through to 500 “Unexpected error” and `LogAsError`. Callers see a different failure shape than other coach upstream/contract failures.
- **Fix**: Map `CoachResponseParseException` to 502 (same coach failure title/detail as LM failures) and add a middleware test; log as Warning.
- **Decision**: FIXED

### F4 — Unplanned session-id repair cluster

- **Severity**: ⚠️ WARNING
- **Impact**: 🔬 HIGH — architectural stakes; think carefully before deciding
- **Dimension**: Scope Discipline
- **Location**: backend/TradingTutor.Trading/Services/SessionIdRepair.cs; PaperTradingEngine.cs; JsonSessionRepository.cs; SessionIdRepairTests.cs
- **Detail**: Plan Phase 3 assumed stable unique `relatedTradeIds`. Implementation added Guid ids in `PaperTradingEngine`, `SessionIdRepair` on load, coach-cache clear on rewrite, and related tests. These are not listed in plan “Changes Required” and change persistence/read semantics. Supporting intent is sound, but scope expanded without a plan addendum.
- **Fix A ⭐ Recommended**: Document as a plan addendum (why Guid + repair-on-load + clear coach cache).
  - Strength: Keeps necessary work; updates source of truth for future reviews.
  - Tradeoff: Plan becomes a slightly moving target.
  - Confidence: HIGH — finding filters need unique trade ids.
  - Blind spot: Stakeholders who reviewed original scope are not notified.
- **Fix B**: Split repair into a follow-up change and keep only forward Guid generation here.
  - Strength: Strict scope discipline for this change.
  - Tradeoff: Existing duplicate-id sessions remain broken for finding filters until follow-up.
  - Confidence: MEDIUM — depends on how many persisted sessions have collisions.
  - Blind spot: Have not audited stored session files for duplicate ids.
- **Decision**: FIXED differently — removed SessionIdRepair / load-time rewrite; kept Guid ids for new trades only (old-session repair not needed)

### F5 — ResetIdSeq is a silent no-op

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend/TradingTutor.Trading/Services/PaperTradingEngine.cs:37
- **Detail**: After switching to Guid ids, `ResetIdSeq()` is an empty method. Callers/tests still treat it as a sequence reset API, which hides the behavior change.
- **Fix**: Remove `ResetIdSeq` (or mark obsolete) and update callers/tests.
- **Decision**: FIXED

### F6 — Finding interaction tests cover helpers only

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: frontend/src/diary/findingFilter.test.ts
- **Detail**: Plan Phase 3 contract asks to verify click toggles filter and second click clears. Helper tests cover `groupFindings` / `applyFindingFilter`, and DiaryPage implements toggle (`prev === id ? null : id`), but there is no component/integration test for click/clear. Automated Progress 3.1 is marked done with helper coverage only.
- **Fix**: Add a focused Diary finding-list test for toggle on / toggle off (or document Progress 3.1 as helper-only and leave UI to manual 3.5–3.6).
- **Decision**: SKIPPED

### F7 — Coach timeout raised 30→60 without plan note

- **Severity**: 👀 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Scope Discipline
- **Location**: backend/TradingTutor.Coaching/CoachOptions.cs; appsettings*.json
- **Detail**: Default `TimeoutSeconds` changed from 30 to 60. Reasonable for larger coach batches / local LM latency, but not in the plan.
- **Fix**: Mention in plan addendum or revert if 30s NFR still applies.
- **Decision**: FIXED — kept 60s; documented in plan addendum

### F8 — Truncated parse-failure logging present

- **Severity**: 👀 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: backend/TradingTutor.Coaching/CoachLlmAnalyzer.cs:50-57
- **Detail**: Plan Critical Implementation Details asked for truncated raw payload logging on parse failure. Implemented (500-char truncate). Matches intent; logs may contain trade/lecture snippets.
- **Fix**: Keep as-is; avoid shipping untruncated payloads if logs leave the machine.
- **Decision**: FIXED — kept as-is

## Success criteria run log

### Automated (re-run 2026-11-29)

| Check | Result |
|-------|--------|
| `dotnet build TradingTutor.slnx` | PASS (0 warnings, 0 errors) |
| `dotnet test --filter "LmStudioClientTests\|CoachAnalyzeServiceTests"` | PASS (17) |
| `dotnet test` full suite | PASS (124) |
| Frontend findingFilter tests | PASS (3) |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS (2 pre-existing warnings in unrelated files) |

### Manual (Progress)

- Phase 1.3 human confirmation — pending `[ ]`
- Phase 2.4–2.6 LM Studio / UI manual — pending `[ ]`
- Phase 3.4–3.6 Diary finding UX manual — pending `[ ]`

No manual items are rubber-stamped `[x]` without evidence.
