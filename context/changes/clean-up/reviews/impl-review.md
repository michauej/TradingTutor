<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Project-wide (critical focus)

- **Plan**: `context/changes/clean-up/plan.md` (controlling); also `llmstructure-coach-changes`, `frontend-to-backend`, `rebuild-ui`, `positon-handling`, `s-05`, `s-03`
- **Scope**: Project-wide — completed automated phases across active changes; critical safety/architecture sweep
- **Date**: 2026-11-29
- **Verdict**: REJECTED (pre-triage); triage complete — criticals fixed
- **Findings**: 2 critical 1 warning 1 observation
- **Triage**: F1 FIXED via Fix A; F2 FIXED differently (price-only); F3 SKIPPED; F4 SKIPPED

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | FAIL |
| Architecture | FAIL |
| Pattern Consistency | PASS |
| Success Criteria | WARNING |

## Prior criticals (regression check)

| Prior fix | Status |
|-----------|--------|
| Advance fills use server pack OHLC | HOLD |
| Mark ignores client markPrice/markTime | HOLD |
| SessionCommandLock Singleton | HOLD |
| JsonSessionRepository atomic temp+move | HOLD |
| LM schema `additionalProperties` not snake_cased | HOLD |

## Automated verification

- `dotnet test`: PASS — 124/124

## Findings

### F1 — Coach analyze upsert can wipe newer trading state

- **Severity**: ❌ CRITICAL
- **Impact**: 🔬 HIGH — architectural stakes; think carefully before deciding
- **Dimension**: Safety & Quality
- **Location**: backend/TradingTutor.API/Controllers/CoachController.cs:40-55
- **Detail**: Controller loads session, runs a long LLM analyze, then upserts the same in-memory session with coach fields. That path is outside `SessionCommandLock`. Trading commands can persist newer lots/PnL/playhead while analyze runs; the coach upsert then overwrites the file with the stale pre-LLM snapshot plus coach fields. Clean-up plan documents this as an accepted existing risk, but it remains a data-loss class bug.
- **Fix A ⭐ Recommended**: After LLM returns, acquire `SessionCommandLock`, reload session, merge only Coach* fields, upsert.
  - Strength: Keeps long LLM outside the lock; prevents clobber of trading state; matches lock pattern used by SessionService.
  - Tradeoff: Small controller/orchestration change; need DI for the lock.
  - Confidence: HIGH — classic reload-and-merge under lock.
  - Blind spot: Concurrent coach analyzes on the same session still last-writer-wins for coach fields only.
- **Fix B**: Hold `SessionCommandLock` for the full analyze (load → LLM → upsert).
  - Strength: Simple serialization of coach vs trade.
  - Tradeoff: Blocks trading for the full LLM latency (~tens of seconds).
  - Confidence: HIGH — works but hurts UX.
  - Blind spot: Cancellation behavior if user advances during blocked wait.
- **Decision**: FIXED via Fix A

### F2 — Interval reanchor leaves stale SimMarkPrice

- **Severity**: ❌ CRITICAL
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend/TradingTutor.Trading/Services/IntervalReanchorService.cs:72-98; SessionSupport.cs:164-174
- **Detail**: Reanchor remaps playhead/watermark but does not refresh `SimMarkPrice` / `SimMarkTime`. `ResolveMarkAsync` returns the cached sim mark when `watermark >= packTime`. After a TF switch, open/close can fill at the previous interval’s close instead of the new pack tip candle.
- **Fix**: After successful reanchor with playhead > 0, call `AdvanceSimClock(session, series[playhead-1])` (or clear sim mark so resolve falls through to pack close).
  - Strength: One-line clock refresh at the existing tip; matches advance/seed paths.
  - Tradeoff: Minimal; must use the already-loaded `candleSeries`.
  - Confidence: HIGH — `AdvanceSimClock` already centralizes mark updates.
  - Blind spot: Whether any UI path expects mark to stay frozen across TF until next advance.
- **Decision**: FIXED differently — price-only refresh (`SimMarkPrice` from tip close; leave `SimMarkTime` / `SimWatermark` unchanged)

### F3 — Unbounded absolute playhead jump

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend/TradingTutor.Trading/Services/AdvanceService.cs:51-87
- **Detail**: `toPlayhead` has no jump cap. A large jump loads the pack and runs `MatchLimits` per bar under the session lock, which can block the session for a long time and risk timeouts/pressure. Prior project-wide review also flagged this class of issue.
- **Fix**: Cap jump size (or chunk advance) and reject oversized jumps with `SessionCommandException`.
- **Decision**: SKIPPED — intended play is 1 bar per advance; TF uses reanchor; no server cap for now

### F4 — Manual Progress boxes still open across plans

- **Severity**: 🔍 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: context/changes/*/plan.md Progress Manual sections
- **Detail**: Automated gates pass (`dotnet test` 124/124). Manual checkboxes for clean-up, frontend-to-backend, rebuild-ui, s-05, and llmstructure-coach-changes remain unchecked. Not rubber-stamped as done; still pending human verification.
- **Fix**: Run the manual smoke lists and mark Progress when confirmed.
- **Decision**: SKIPPED — manuals left open for later human smoke tests
