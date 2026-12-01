import type { CoachRuleFinding } from '../services/api'
import type { ClosedTrade } from '../trading'

export interface FindingGroup {
  id: string
  severity: string
  message: string
  relatedTradeIds: string[]
  relatedTradeCount: number
}

export function groupFindings(findings: CoachRuleFinding[]): FindingGroup[] {
  return findings
    .map((finding) => {
      const ids = Array.from(
        new Set((finding.relatedTradeIds ?? []).filter((id) => id.trim() !== '')),
      )
      return {
        id: finding.id,
        severity: finding.severity,
        message: finding.message,
        relatedTradeIds: ids,
        relatedTradeCount: ids.length,
      }
    })
    .filter((finding) => finding.relatedTradeCount > 0)
}

export function applyFindingFilter(
  trades: ClosedTrade[],
  activeFinding: FindingGroup | null,
): ClosedTrade[] {
  if (!activeFinding) {
    return trades
  }

  const allowed = new Set(activeFinding.relatedTradeIds)
  return trades.filter((trade) => allowed.has(trade.id))
}
