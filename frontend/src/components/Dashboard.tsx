import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { buildTradeMarkers, buildTradeSpans } from '../diary'
import { type PlaybackSpeed } from '../playback'
import { parseUtcMillis } from '../diary'
import { CHART_INTERVALS, useSession } from '../session'
import {
  availableBalance,
  MIN_ORDER_QTY,
  qtyFromPercent,
  realizedPnl as calcUnrealizedPnl,
  validateQtyAgainstSoftCap,
  type Order,
  type Side,
} from '../trading'
import TradingChart from './TradingChart'

const SPEEDS: PlaybackSpeed[] = [1, 2, 5]

function formatTradeTime(iso: string): string {
  const ms = parseUtcMillis(iso)
  if (ms === null) {
    return iso
  }
  return new Date(ms).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
}

type SizingMode = 'qty' | 'percent'
type OrderTicketType = 'market' | 'limit'
type CloseMode = 'market' | 'take-profit' | 'stop-loss'

function formatPrice(value: number): string {
  return value.toLocaleString(undefined, {
    maximumFractionDigits: 8,
  })
}

function formatPnl(value: number): string {
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}`
}

/** PnL as % of entry notional (works for long and short via signed pnl). */
function pnlPercent(pnl: number, entryPrice: number, qty: number): number | null {
  const notional = entryPrice * qty
  if (!(notional > 0)) {
    return null
  }
  return (pnl / notional) * 100
}

function formatPnlPercent(value: number): string {
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toLocaleString(undefined, {
    maximumFractionDigits: 2,
  })}%`
}

function pendingOrderLabel(order: Order): string {
  if (order.intent === 'close' && order.type === 'limit') {
    return 'take profit'
  }
  if (order.intent === 'close' && order.type === 'stop') {
    return 'stop loss'
  }
  if (order.intent === 'open' && order.type === 'limit') {
    return 'limit open'
  }
  if (order.intent === 'open' && order.type === 'stop') {
    return 'stop open'
  }
  return `${order.type} ${order.intent}`
}

export default function Dashboard() {
  const session = useSession()
  const {
    symbol,
    interval,
    changeInterval,
    playableIntervals,
    playing,
    speed,
    sessionLocked,
    isReviewMode,
    error,
    loadWarning,
    tradeMessage,
    setTradeMessage,
    saveMessage,
    loading,
    startingBalance,
    lots,
    pendingOrders,
    closedTrades,
    realizedPnl,
    sessionStartIndex,
    visibleCandles,
    atEnd,
    hasCandles,
    mark,
    balance,
    nets,
    canTrade,
    candles,
    playhead,
    handlePlay,
    handlePause,
    setSpeed,
    saveSession,
    openMarketOrder,
    placeOpenLimit,
    marketCloseFifo,
    closeOpenLot,
    closeAllPositions,
    placeTakeProfit,
    placeStopLoss,
    cancelPendingOrder,
  } = session

  const cashAvailable = availableBalance(balance, lots, pendingOrders)

  const [ticketType, setTicketType] = useState<OrderTicketType>('market')
  // Default % so BTC/high mark prices are not blocked by soft notional cap at qty=1.
  const [sizingMode, setSizingMode] = useState<SizingMode>('percent')
  const [qtyInput, setQtyInput] = useState(String(MIN_ORDER_QTY))
  const [percentInput, setPercentInput] = useState('10')
  const [limitPriceInput, setLimitPriceInput] = useState('')
  const [openTicketError, setOpenTicketError] = useState<string | null>(null)
  const [closeSide, setCloseSide] = useState<Side>('long')
  const [closeMode, setCloseMode] = useState<CloseMode>('market')
  const [closeQtyInput, setCloseQtyInput] = useState(String(MIN_ORDER_QTY))
  const [tpPriceInput, setTpPriceInput] = useState('')
  const [tpQtyInput, setTpQtyInput] = useState(String(MIN_ORDER_QTY))
  const [slPriceInput, setSlPriceInput] = useState('')
  const [slQtyInput, setSlQtyInput] = useState(String(MIN_ORDER_QTY))

  const limitPrice = Number(limitPriceInput)
  const openRefPrice =
    ticketType === 'limit' && limitPrice > 0
      ? limitPrice
      : mark?.markPrice
  const minOpenNotional =
    openRefPrice != null && openRefPrice > 0
      ? MIN_ORDER_QTY * openRefPrice
      : null
  const cannotAffordMinOrder =
    minOpenNotional != null && cashAvailable < minOpenNotional

  useEffect(() => {
    if (!cannotAffordMinOrder) {
      return
    }
    setOpenTicketError(null)
  }, [cannotAffordMinOrder])

  const chartMarkers = useMemo(
    () => buildTradeMarkers(closedTrades, lots, visibleCandles),
    [closedTrades, lots, visibleCandles],
  )
  const chartTradeSpans = useMemo(
    () => buildTradeSpans(closedTrades, visibleCandles),
    [closedTrades, visibleCandles],
  )

  if (!sessionLocked || isReviewMode) {
    return <Navigate to="/" replace />
  }

  function resolveOpenQty():
    | { ok: true; qty: number }
    | { ok: false; message: string } {
    if (!mark) {
      return { ok: false, message: 'No mark price — wait for visible candles.' }
    }
    if (cannotAffordMinOrder) {
      return {
        ok: false,
        message: `Available funds are below the minimum order (${formatPrice(MIN_ORDER_QTY)} × price).`,
      }
    }
    if (sizingMode === 'percent') {
      const percent = Number(percentInput)
      const sized = qtyFromPercent(cashAvailable, percent, mark.markPrice)
      if (!sized.ok) {
        return { ok: false, message: sized.message }
      }
      return { ok: true, qty: sized.qty }
    }
    const qty = Number(qtyInput)
    const sized = validateQtyAgainstSoftCap(qty, mark.markPrice, cashAvailable)
    if (!sized.ok) {
      return { ok: false, message: sized.message }
    }
    return { ok: true, qty: sized.qty }
  }

  function reportOpenError(message: string) {
    setOpenTicketError(message)
    setTradeMessage(message)
  }

  /** Exchange-style: Buy/Long and Sell/Short each submit with that side. */
  function handleOpenSide(side: Side) {
    void (async () => {
      setOpenTicketError(null)
      const sized = resolveOpenQty()
      if (!sized.ok) {
        reportOpenError(sized.message)
        return
      }

      if (ticketType === 'market') {
        const opened = await openMarketOrder({ side, qty: sized.qty })
        if (!opened.ok) {
          reportOpenError(opened.message)
          return
        }
        setTradeMessage(
          `Opened ${side} market qty ${formatPrice(sized.qty)} @ ${formatPrice(mark!.markPrice)}.`,
        )
        return
      }

      const limitPrice = Number(limitPriceInput)
      const placed = await placeOpenLimit({
        side,
        qty: sized.qty,
        limitPrice,
      })
      if (!placed.ok) {
        reportOpenError(placed.message)
        return
      }
      setTradeMessage(
        `Resting ${side} limit open qty ${formatPrice(sized.qty)} @ ${formatPrice(limitPrice)}.`,
      )
    })()
  }

  function handleClosePanelSubmit(event: FormEvent) {
    event.preventDefault()
    void (async () => {
      if (closeMode === 'market') {
        const qty = Number(closeQtyInput)
        const closed = await marketCloseFifo({ side: closeSide, qty })
        if (!closed.ok) {
          setTradeMessage(closed.message)
          return
        }
        setTradeMessage(
          `Market closed ${closeSide} qty ${formatPrice(qty)} FIFO @ ${formatPrice(mark!.markPrice)} (PnL ${formatPnl(closed.realizedPnl)}).`,
        )
        return
      }
      if (closeMode === 'take-profit') {
        const limitPrice = Number(tpPriceInput)
        const qty = Number(tpQtyInput)
        const placed = await placeTakeProfit({ side: closeSide, qty, limitPrice })
        if (!placed.ok) {
          setTradeMessage(
            placed.message.includes('exceeds')
              ? `TP qty ${formatPrice(qty)} exceeds ${closeSide} net ${formatPrice(session.availableQty(closeSide))}.`
              : placed.message,
          )
          return
        }
        setTradeMessage(
          `Take profit ${closeSide} qty ${formatPrice(qty)} @ ${formatPrice(limitPrice)}.`,
        )
        return
      }
      const stopPrice = Number(slPriceInput)
      const qty = Number(slQtyInput)
      const placed = await placeStopLoss({ side: closeSide, qty, stopPrice })
      if (!placed.ok) {
        setTradeMessage(
          placed.message.includes('exceeds')
            ? `SL qty ${formatPrice(qty)} exceeds ${closeSide} net ${formatPrice(session.availableQty(closeSide))}.`
            : placed.message,
        )
        return
      }
      setTradeMessage(
        `Stop loss ${closeSide} qty ${formatPrice(qty)} @ ${formatPrice(stopPrice)}.`,
      )
    })()
  }

  function handleCloseOpenLot(lotId: string) {
    void (async () => {
      const closed = await closeOpenLot(lotId)
      if (!closed.ok) {
        setTradeMessage(closed.message)
        return
      }
      setTradeMessage(
        `Closed ${closed.side} qty ${formatPrice(closed.qty)} @ ${formatPrice(mark!.markPrice)} (PnL ${formatPnl(closed.realizedPnl)}).`,
      )
    })()
  }

  function handleCloseAll() {
    void (async () => {
      const flattened = await closeAllPositions()
      if (!flattened.ok) {
        setTradeMessage(flattened.message)
        return
      }
      setTradeMessage(
        `Closed all (${flattened.closedCount} lots) @ ${formatPrice(mark!.markPrice)} (PnL ${formatPnl(flattened.realizedPnl)}).`,
      )
    })()
  }

  function handleCancelOrder(orderId: string) {
    void (async () => {
      const result = await cancelPendingOrder(orderId)
      if (!result.ok) {
        setTradeMessage(result.message)
        return
      }
      setTradeMessage(`Cancelled order ${orderId}.`)
    })()
  }

  const statusText = (() => {
    if (!hasCandles) {
      return 'No candles loaded yet.'
    }
    const symbolLabel = candles[0]?.symbol ?? symbol
    const intervalLabel = candles[0]?.interval ?? interval
    const visibleCount = Math.max(0, playhead - sessionStartIndex)
    const lockLabel = sessionLocked ? 'session locked' : 'session unlocked'
    const playLabel = playing ? 'playing' : atEnd ? 'at end (paused)' : 'paused'
    const markLabel = mark
      ? `mark ${formatPrice(mark.markPrice)}`
      : 'no mark'
    return `Loaded ${candles.length} candles (${symbolLabel} ${intervalLabel}). Showing ${visibleCount} from session start — ${playLabel}, ${lockLabel}, ${markLabel}.`
  })()

  const closeSubmitLabel =
    closeMode === 'market'
      ? 'Close'
      : closeMode === 'take-profit'
        ? 'Place take profit'
        : 'Place stop loss'

  return (
    <div className="dashboard">
      <header className="dashboard-header dashboard-header-compact">
        <div className="dashboard-header-title">
          <h1>TradingTutor</h1>
          <p>Paper session — chart and ticket share this view.</p>
        </div>
        <div className="dashboard-header-actions">
          <Link className="diary-cta" to="/">
            Session setup
          </Link>
          <Link className="diary-cta" to="/diary">
            Open Trader&apos;s Diary
          </Link>
        </div>
      </header>

      <div
        className="load-form dashboard-topbar"
        role="group"
        aria-label="Chart timeframe"
      >
        <label>
          Chart interval
          <select
            value={interval}
            onChange={(e) => changeInterval(e.target.value)}
            disabled={loading}
            aria-label="Chart interval"
          >
            {CHART_INTERVALS.map((value) => {
              const playable =
                playableIntervals.length === 0 ||
                playableIntervals.includes(value)
              return (
                <option key={value} value={value} disabled={!playable}>
                  {playable ? value : `${value} (n/a)`}
                </option>
              )
            })}
          </select>
        </label>
        <p className="load-form-hint">
          → Higher TF pauses until Play. → Lower TF keeps going. Chart keeps
          history up to the sim tip. Playable:{' '}
          {playableIntervals.length > 0
            ? playableIntervals.join(', ')
            : 'load candles first'}
          .
        </p>
      </div>

      <div className="dashboard-primary">
        <div className="dashboard-primary-side">
          <div
            className="playback-controls"
            role="group"
            aria-label="Playback controls"
          >
            <label>
              Speed
              <select
                value={speed}
                onChange={(e) =>
                  setSpeed(Number(e.target.value) as PlaybackSpeed)
                }
                disabled={!hasCandles}
                aria-label="Playback speed"
              >
                {SPEEDS.map((value) => (
                  <option key={value} value={value}>
                    {value}x
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={handlePlay}
              disabled={!hasCandles || playing || atEnd}
              aria-label="Play"
            >
              Play
            </button>

            <button
              type="button"
              onClick={handlePause}
              disabled={!playing}
              aria-label="Pause"
            >
              Pause
            </button>
          </div>

          <div className="trade-ticket" role="group" aria-label="Order ticket">
            <label>
              Type
              <select
                value={ticketType}
                onChange={(e) =>
                  setTicketType(e.target.value as OrderTicketType)
                }
                disabled={!canTrade}
              >
                <option value="market">Market</option>
                <option value="limit">Limit</option>
              </select>
            </label>

            <label>
              Size by
              <select
                value={sizingMode}
                onChange={(e) => setSizingMode(e.target.value as SizingMode)}
                disabled={!canTrade}
              >
                <option value="qty">Qty</option>
                <option value="percent">% of wallet</option>
              </select>
            </label>

            {sizingMode === 'qty' ? (
              <label>
                Qty
                <input
                  type="number"
                  min={MIN_ORDER_QTY}
                  step={MIN_ORDER_QTY}
                  value={qtyInput}
                  onChange={(e) => setQtyInput(e.target.value)}
                  disabled={!canTrade}
                />
              </label>
            ) : (
              <label>
                Percent
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={percentInput}
                  onChange={(e) => setPercentInput(e.target.value)}
                  disabled={!canTrade}
                />
              </label>
            )}

            {ticketType === 'limit' ? (
              <label>
                Limit price
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={limitPriceInput}
                  onChange={(e) => setLimitPriceInput(e.target.value)}
                  disabled={!canTrade}
                  placeholder={mark ? String(mark.markPrice) : undefined}
                />
              </label>
            ) : null}

            <div className="ticket-side-actions" role="group" aria-label="Open side">
              <button
                type="button"
                className="ticket-buy"
                onClick={() => handleOpenSide('long')}
                disabled={!canTrade || cannotAffordMinOrder}
                aria-label="Buy long"
              >
                Buy / Long
              </button>
              <button
                type="button"
                className="ticket-sell"
                onClick={() => handleOpenSide('short')}
                disabled={!canTrade || cannotAffordMinOrder}
                aria-label="Sell short"
              >
                Sell / Short
              </button>
            </div>
            {cannotAffordMinOrder ? (
              <p className="ticket-funds-alert status status-error" role="alert">
                Available funds are below the minimum order (
                {formatPrice(MIN_ORDER_QTY)} × price).
              </p>
            ) : openTicketError ? (
              <p className="ticket-funds-alert status status-error" role="alert">
                {openTicketError}
              </p>
            ) : null}
            {mark ? (
              <p className="mark-hint">
                Market fills @ last visible close:{' '}
                <strong>{formatPrice(mark.markPrice)}</strong>
              </p>
            ) : (
              <p className="mark-hint">Play once to unlock trading.</p>
            )}
          </div>

          <form
            className="close-controls"
            onSubmit={handleClosePanelSubmit}
            aria-label="Close controls"
          >
            <label>
              Side
              <select
                value={closeSide}
                onChange={(e) => setCloseSide(e.target.value as Side)}
                disabled={!canTrade}
              >
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
            </label>

            <label>
              Mode
              <select
                value={closeMode}
                onChange={(e) => setCloseMode(e.target.value as CloseMode)}
                disabled={!canTrade}
                aria-label="Close mode"
              >
                <option value="market">Market</option>
                <option value="take-profit">Take profit</option>
                <option value="stop-loss">Stop loss</option>
              </select>
            </label>

            {closeMode === 'market' ? (
              <label>
                Close qty
                <input
                  type="number"
                  min={MIN_ORDER_QTY}
                  step={MIN_ORDER_QTY}
                  value={closeQtyInput}
                  onChange={(e) => setCloseQtyInput(e.target.value)}
                  disabled={!canTrade}
                />
              </label>
            ) : null}

            {closeMode === 'take-profit' ? (
              <>
                <label>
                  Take profit price
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={tpPriceInput}
                    onChange={(e) => setTpPriceInput(e.target.value)}
                    disabled={!canTrade}
                    placeholder={mark ? String(mark.markPrice) : undefined}
                  />
                </label>
                <label>
                  TP qty
                  <input
                    type="number"
                    min={MIN_ORDER_QTY}
                    step={MIN_ORDER_QTY}
                    value={tpQtyInput}
                    onChange={(e) => setTpQtyInput(e.target.value)}
                    disabled={!canTrade}
                  />
                </label>
              </>
            ) : null}

            {closeMode === 'stop-loss' ? (
              <>
                <label>
                  Stop loss price
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={slPriceInput}
                    onChange={(e) => setSlPriceInput(e.target.value)}
                    disabled={!canTrade}
                    placeholder={mark ? String(mark.markPrice) : undefined}
                  />
                </label>
                <label>
                  SL qty
                  <input
                    type="number"
                    min={MIN_ORDER_QTY}
                    step={MIN_ORDER_QTY}
                    value={slQtyInput}
                    onChange={(e) => setSlQtyInput(e.target.value)}
                    disabled={!canTrade}
                  />
                </label>
              </>
            ) : null}

            <button type="submit" disabled={!canTrade}>
              {closeSubmitLabel}
            </button>
            <button
              type="button"
              onClick={handleCloseAll}
              disabled={!canTrade}
            >
              Close all
            </button>
          </form>
        </div>

        <div className="dashboard-primary-main">
          <div className="dashboard-primary-chart">
            <TradingChart
              candles={visibleCandles}
              markers={chartMarkers}
              tradeSpans={chartTradeSpans}
            />
          </div>

          <section className="open-trades" aria-label="Open trades">
            <h2>Open trades</h2>
            {lots.length === 0 ? (
              <p className="empty-hint">No open trades.</p>
            ) : (
              <div className="trades-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Side</th>
                      <th scope="col">Qty</th>
                      <th scope="col">Entry</th>
                      <th scope="col">Mark</th>
                      <th scope="col">Entry time</th>
                      <th scope="col">Unrealized</th>
                      <th scope="col">PnL %</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lots.map((lot) => {
                      const markPrice = mark?.markPrice
                      const unrealized =
                        markPrice == null
                          ? null
                          : calcUnrealizedPnl(
                              lot.side,
                              lot.qty,
                              lot.entryPrice,
                              markPrice,
                            )
                      const pct =
                        unrealized == null
                          ? null
                          : pnlPercent(unrealized, lot.entryPrice, lot.qty)
                      return (
                        <tr key={lot.id}>
                          <td>{lot.side}</td>
                          <td>{formatPrice(lot.qty)}</td>
                          <td>{formatPrice(lot.entryPrice)}</td>
                          <td>
                            {markPrice == null
                              ? '—'
                              : formatPrice(markPrice)}
                          </td>
                          <td>{formatTradeTime(lot.entryTime)}</td>
                          <td>
                            {unrealized == null
                              ? '—'
                              : formatPnl(unrealized)}
                          </td>
                          <td>
                            {pct == null ? '—' : formatPnlPercent(pct)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="trade-row-action"
                              onClick={() => handleCloseOpenLot(lot.id)}
                              disabled={!canTrade}
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>

      <div className="dashboard-secondary">
        <div className="account-strip" role="group" aria-label="Paper account">
          <p className="account-balance" aria-live="polite">
            Balance: <strong>{formatPrice(balance)}</strong>
            <span className="account-balance-detail">
              {' '}
              (start {formatPrice(startingBalance)} + realized{' '}
              {formatPnl(realizedPnl)}; available {formatPrice(cashAvailable)})
            </span>
          </p>
          <p className="position-summary" aria-live="polite">
            Net Long:{' '}
            {nets.long.qty > 0
              ? `${formatPrice(nets.long.qty)} @ ${formatPrice(nets.long.avgEntry)}`
              : 'flat'}
            {' · '}
            Net Short:{' '}
            {nets.short.qty > 0
              ? `${formatPrice(nets.short.qty)} @ ${formatPrice(nets.short.avgEntry)}`
              : 'flat'}
          </p>
          <button
            type="button"
            onClick={() => {
              void saveSession()
            }}
            disabled={loading}
            aria-label="Save session"
          >
            {loading ? 'Saving…' : 'Save session'}
          </button>
          {saveMessage ? (
            <p className="save-message" aria-live="polite">
              {saveMessage}
            </p>
          ) : null}
        </div>

        <section className="pending-orders" aria-label="Pending orders">
          <h2>Pending orders</h2>
          {pendingOrders.length === 0 ? (
            <p className="empty-hint">No resting TP / SL / limits.</p>
          ) : (
            <ul>
              {pendingOrders.map((order) => (
                <li key={order.id}>
                  <span>
                    {order.id}: {pendingOrderLabel(order)} {order.side} qty{' '}
                    {formatPrice(order.qty)}
                    {order.limitPrice != null
                      ? ` @ ${formatPrice(order.limitPrice)}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCancelOrder(order.id)}
                  >
                    Cancel
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="closed-trades" aria-label="Closed trades">
          <h2>Closed trades</h2>
          {closedTrades.length === 0 ? (
            <p className="empty-hint">No closed trades yet.</p>
          ) : (
            <div className="trades-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Side</th>
                    <th scope="col">Qty</th>
                    <th scope="col">Entry</th>
                    <th scope="col">Exit</th>
                    <th scope="col">Entry time</th>
                    <th scope="col">Exit time</th>
                    <th scope="col">PnL</th>
                    <th scope="col">PnL %</th>
                  </tr>
                </thead>
                <tbody>
                  {closedTrades.map((trade) => {
                    const pct = pnlPercent(
                      trade.realizedPnl,
                      trade.entryPrice,
                      trade.qty,
                    )
                    return (
                      <tr key={trade.id}>
                        <td>{trade.side}</td>
                        <td>{formatPrice(trade.qty)}</td>
                        <td>{formatPrice(trade.entryPrice)}</td>
                        <td>{formatPrice(trade.exitPrice)}</td>
                        <td>{formatTradeTime(trade.entryTime)}</td>
                        <td>{formatTradeTime(trade.exitTime)}</td>
                        <td>{formatPnl(trade.realizedPnl)}</td>
                        <td>{pct == null ? '—' : formatPnlPercent(pct)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {error ? (
          <p className="status status-error" role="alert">
            {error}
          </p>
        ) : null}

        {loadWarning ? (
          <p
            className={
              loadWarning.includes('Warning:')
                ? 'status status-warning'
                : 'status status-info'
            }
            role="status"
          >
            {loadWarning}
          </p>
        ) : null}

        {tradeMessage ? (
          <p
            className={
              /available funds|exceeds available|soft.?cap|at least 0\.001|minimum order/i.test(
                tradeMessage,
              )
                ? 'status status-error'
                : 'status status-info'
            }
            role={
              /available funds|exceeds available|soft.?cap|at least 0\.001|minimum order/i.test(
                tradeMessage,
              )
                ? 'alert'
                : 'status'
            }
          >
            {tradeMessage}
          </p>
        ) : null}

        <p className="status status-info">{statusText}</p>
      </div>
    </div>
  )
}
