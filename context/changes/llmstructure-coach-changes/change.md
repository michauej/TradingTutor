---
change_id: llmstructure-coach-changes
title: Coach LLM structured output and client models
status: impl_reviewed
created: 2026-11-29
updated: 2026-11-29
archived_at: null
---

## Notes

- Scope from planning: move coach LLM parsing to strict JSON contract, extract LM Studio DTOs to `TradingTutor.Coaching.Llm.Models`, keep public API response shape unchanged.
- Scope update (2026-11-29): add findings-driven Diary UX. Group trades by activated rule finding (`relatedTradeIds`) and allow click-to-filter chart/trades to that group.
