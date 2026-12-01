import { describe, expect, it } from 'vitest'
import { applyFindingFilter, groupFindings } from './findingFilter'

describe('groupFindings', () => {
  it('keeps only findings with related trades and exposes count', () => {
    const groups = groupFindings([
      {
        id: 'short-hold-60s',
        severity: 'warn',
        message: 'Hold time below 60 seconds',
        relatedTradeIds: ['t1', 't2', 't2'],
      },
      {
        id: 'batch-only',
        severity: 'info',
        message: 'Batch level note',
        relatedTradeIds: [],
      },
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0]?.id).toBe('short-hold-60s')
    expect(groups[0]?.relatedTradeCount).toBe(2)
  })
})

describe('applyFindingFilter', () => {
  const trades = [
    {
      id: 't1',
      side: 'long' as const,
      qty: 1,
      entryPrice: 100,
      entryTime: '2026-01-01T10:00:00.000Z',
      exitPrice: 101,
      exitTime: '2026-01-01T10:10:00.000Z',
      realizedPnl: 1,
    },
    {
      id: 't2',
      side: 'short' as const,
      qty: 1,
      entryPrice: 102,
      entryTime: '2026-01-01T10:20:00.000Z',
      exitPrice: 101,
      exitTime: '2026-01-01T10:30:00.000Z',
      realizedPnl: 1,
    },
  ]

  it('returns all trades when no active finding', () => {
    expect(applyFindingFilter(trades, null)).toEqual(trades)
  })

  it('returns only trades linked to active finding', () => {
    const groups = groupFindings([
      {
        id: 'short-hold-60s',
        severity: 'warn',
        message: 'Hold time below 60 seconds',
        relatedTradeIds: ['t2'],
      },
    ])

    const filtered = applyFindingFilter(trades, groups[0] ?? null)
    expect(filtered).toHaveLength(1)
    expect(filtered[0]?.id).toBe('t2')
  })
})
