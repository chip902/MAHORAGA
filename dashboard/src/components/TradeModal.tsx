import { useState, useEffect, useCallback, useRef } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import clsx from 'clsx'
import { Panel } from './Panel'
import type {
  QuoteData,
  OrderPreview,
  PolicyResult,
  PolicyViolation,
  OrderResult,
  TradeStep,
  TradePrefill,
  PriceState,
} from '../types'

const API_BASE = '/api'

function getApiToken(): string {
  return localStorage.getItem('mahoraga_api_token') || ''
}

function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = getApiToken()
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (!headers.has('Content-Type') && options.body) headers.set('Content-Type', 'application/json')
  return fetch(url, { ...options, headers })
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}

interface TradeModalProps {
  onClose: () => void
  prefill?: TradePrefill
  livePrice?: PriceState
  onSubscribe?: (symbols: string[]) => void
}

type OrderType = 'market' | 'limit' | 'stop' | 'stop_limit'
type TimeInForce = 'day' | 'gtc'

export function TradeModal({ onClose, prefill, livePrice, onSubscribe }: TradeModalProps) {
  const [step, setStep] = useState<TradeStep>('input')

  // Input state
  const [symbol, setSymbol] = useState(prefill?.symbol || '')
  const [side, setSide] = useState<'buy' | 'sell'>(prefill?.side || 'buy')
  const [orderType, setOrderType] = useState<OrderType>('market')
  const [qty, setQty] = useState('')
  const [limitPrice, setLimitPrice] = useState('')
  const [stopPrice, setStopPrice] = useState('')
  const [tif, setTif] = useState<TimeInForce>('day')

  // Quote state
  const [quote, setQuote] = useState<QuoteData | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState<string | null>(null)

  // Preview state
  const [preview, setPreview] = useState<OrderPreview | null>(null)
  const [policy, setPolicy] = useState<PolicyResult | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  // Result state
  const [orderResult, setOrderResult] = useState<OrderResult | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  // Token countdown
  const [tokenExpiry, setTokenExpiry] = useState<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Fetch quote for symbol
  const fetchQuote = useCallback(async (sym: string) => {
    if (!sym.trim()) return
    setQuoteLoading(true)
    setQuoteError(null)
    try {
      const res = await authFetch(`${API_BASE}/quote/${encodeURIComponent(sym.trim().toUpperCase())}`)
      const data = await res.json()
      if (data.ok) {
        setQuote(data.data)
      } else {
        setQuoteError(data.error || 'Failed to fetch quote')
        setQuote(null)
      }
    } catch {
      setQuoteError('Failed to fetch quote')
      setQuote(null)
    } finally {
      setQuoteLoading(false)
    }
  }, [])

  // Use live price as quote when available
  useEffect(() => {
    if (livePrice && livePrice.price > 0 && symbol && livePrice.symbol === symbol.trim().toUpperCase()) {
      setQuote({
        symbol: livePrice.symbol,
        price: livePrice.price,
        bid: livePrice.bid,
        ask: livePrice.ask,
        change_pct: livePrice.change_pct,
        volume: livePrice.volume,
        timestamp: livePrice.updated_at,
      })
      setQuoteLoading(false)
      setQuoteError(null)
    }
  }, [livePrice, symbol])

  // Auto-fetch quote on prefill (fallback if no live price)
  useEffect(() => {
    if (prefill?.symbol) {
      onSubscribe?.([prefill.symbol.trim().toUpperCase()])
      if (!livePrice || livePrice.price <= 0) {
        fetchQuote(prefill.symbol)
      }
    }
  }, [prefill?.symbol, fetchQuote, livePrice, onSubscribe])

  // Token expiry countdown
  useEffect(() => {
    if (policy?.expires_at) {
      const expiresMs = new Date(policy.expires_at).getTime()
      const updateExpiry = () => {
        const remaining = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000))
        setTokenExpiry(remaining)
        if (remaining <= 0 && timerRef.current) {
          clearInterval(timerRef.current)
        }
      }
      updateExpiry()
      timerRef.current = setInterval(updateExpiry, 1000)
      return () => {
        if (timerRef.current) clearInterval(timerRef.current)
      }
    }
  }, [policy?.expires_at])

  // ESC to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const handleSymbolBlur = () => {
    if (symbol.trim()) {
      const sym = symbol.trim().toUpperCase()
      onSubscribe?.([sym])
      fetchQuote(sym)
    }
  }

  const handleSymbolKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (symbol.trim()) {
        const sym = symbol.trim().toUpperCase()
        onSubscribe?.([sym])
        fetchQuote(sym)
      }
    }
  }

  const estimatedCost = quote && qty ? parseFloat(qty) * quote.price : null

  const handlePreview = async () => {
    setPreviewLoading(true)
    setPreviewError(null)
    try {
      const body: Record<string, unknown> = {
        symbol: symbol.trim().toUpperCase(),
        side,
        order_type: orderType,
        time_in_force: tif,
      }
      if (qty) body.qty = parseFloat(qty)
      if (orderType === 'limit' || orderType === 'stop_limit') body.limit_price = parseFloat(limitPrice)
      if (orderType === 'stop' || orderType === 'stop_limit') body.stop_price = parseFloat(stopPrice)

      const res = await authFetch(`${API_BASE}/order/preview`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (data.ok) {
        setPreview(data.data.preview)
        setPolicy(data.data.policy)
        setStep('preview')
      } else {
        setPreviewError(data.error || 'Failed to preview order')
      }
    } catch {
      setPreviewError('Failed to preview order')
    } finally {
      setPreviewLoading(false)
    }
  }

  const handleExecute = async () => {
    if (!policy?.approval_token) return
    setStep('executing')
    setSubmitError(null)
    try {
      const res = await authFetch(`${API_BASE}/order/submit`, {
        method: 'POST',
        body: JSON.stringify({ approval_token: policy.approval_token }),
      })
      const data = await res.json()
      if (data.ok) {
        setOrderResult(data.data.order)
        setStep('result')
      } else {
        setSubmitError(data.error || 'Failed to submit order')
        setStep('result')
      }
    } catch {
      setSubmitError('Failed to submit order')
      setStep('result')
    }
  }

  const handleTryAgain = () => {
    setStep('input')
    setPreview(null)
    setPolicy(null)
    setOrderResult(null)
    setSubmitError(null)
    setTokenExpiry(null)
  }

  const canPreview = symbol.trim() && qty && parseFloat(qty) > 0 && !quoteLoading
  const tokenExpired = tokenExpiry !== null && tokenExpiry <= 0

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onClose}>
      <Panel
        title="MANUAL TRADE"
        className="w-full max-w-lg max-h-[90vh] overflow-auto"
        titleRight={
          <button onClick={onClose} className="hud-label hover:text-hud-primary">
            [ESC]
          </button>
        }
      >
        <div onClick={(e) => e.stopPropagation()} className="space-y-4">
          <AnimatePresence mode="wait">
            {/* ========== STEP 1: INPUT ========== */}
            {step === 'input' && (
              <motion.div
                key="input"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="space-y-4"
              >
                {/* Symbol */}
                <div>
                  <label className="hud-label block mb-1">SYMBOL</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="text"
                      className="hud-input flex-1 uppercase"
                      value={symbol}
                      onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                      onBlur={handleSymbolBlur}
                      onKeyDown={handleSymbolKeyDown}
                      placeholder="AAPL, BTC/USD..."
                      autoFocus
                    />
                    {quoteLoading && <span className="hud-label text-hud-primary">LOADING...</span>}
                    {quote && !quoteLoading && (
                      <div className="flex items-center gap-2">
                        <span className="hud-value-md text-hud-text-bright">
                          {formatCurrency(quote.price)}
                        </span>
                        <span
                          className={clsx(
                            'hud-label',
                            quote.change_pct >= 0 ? 'text-hud-success' : 'text-hud-error'
                          )}
                        >
                          {quote.change_pct >= 0 ? '+' : ''}
                          {quote.change_pct.toFixed(2)}%
                        </span>
                      </div>
                    )}
                  </div>
                  {quoteError && <p className="text-hud-error text-xs mt-1">{quoteError}</p>}
                </div>

                {/* Side */}
                <div>
                  <label className="hud-label block mb-1">SIDE</label>
                  <div className="flex gap-2">
                    <button
                      className={clsx(
                        'flex-1 py-2 text-center transition-all text-xs uppercase tracking-wider',
                        side === 'buy'
                          ? 'border border-hud-success text-hud-success bg-hud-success/10'
                          : 'border border-hud-line text-hud-text-dim hover:border-hud-success hover:text-hud-success'
                      )}
                      onClick={() => setSide('buy')}
                    >
                      BUY
                    </button>
                    <button
                      className={clsx(
                        'flex-1 py-2 text-center transition-all text-xs uppercase tracking-wider',
                        side === 'sell'
                          ? 'border border-hud-error text-hud-error bg-hud-error/10'
                          : 'border border-hud-line text-hud-text-dim hover:border-hud-error hover:text-hud-error'
                      )}
                      onClick={() => setSide('sell')}
                    >
                      SELL
                    </button>
                  </div>
                </div>

                {/* Order Type */}
                <div>
                  <label className="hud-label block mb-1">TYPE</label>
                  <div className="flex gap-1">
                    {(
                      [
                        ['market', 'MKT'],
                        ['limit', 'LMT'],
                        ['stop', 'STP'],
                        ['stop_limit', 'S/L'],
                      ] as const
                    ).map(([type, label]) => (
                      <button
                        key={type}
                        className={clsx(
                          'flex-1 py-1.5 text-center transition-all text-xs uppercase tracking-wider',
                          orderType === type
                            ? 'border border-hud-primary text-hud-primary bg-hud-primary/10'
                            : 'border border-hud-line text-hud-text-dim hover:border-hud-primary hover:text-hud-primary'
                        )}
                        onClick={() => setOrderType(type)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Conditional price inputs */}
                {(orderType === 'limit' || orderType === 'stop_limit') && (
                  <div>
                    <label className="hud-label block mb-1">LIMIT PRICE</label>
                    <input
                      type="number"
                      step="0.01"
                      className="hud-input w-full"
                      value={limitPrice}
                      onChange={(e) => setLimitPrice(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                )}
                {(orderType === 'stop' || orderType === 'stop_limit') && (
                  <div>
                    <label className="hud-label block mb-1">STOP PRICE</label>
                    <input
                      type="number"
                      step="0.01"
                      className="hud-input w-full"
                      value={stopPrice}
                      onChange={(e) => setStopPrice(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>
                )}

                {/* Qty */}
                <div>
                  <label className="hud-label block mb-1">QUANTITY</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      step="any"
                      className="hud-input flex-1"
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      placeholder="0"
                    />
                    {estimatedCost !== null && estimatedCost > 0 && (
                      <span className="hud-label text-hud-text-dim">
                        ≈ {formatCurrency(estimatedCost)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Time in Force */}
                <div>
                  <label className="hud-label block mb-1">TIME IN FORCE</label>
                  <div className="flex gap-2">
                    {(['day', 'gtc'] as const).map((t) => (
                      <button
                        key={t}
                        className={clsx(
                          'flex-1 py-1.5 text-center transition-all text-xs uppercase tracking-wider',
                          tif === t
                            ? 'border border-hud-primary text-hud-primary bg-hud-primary/10'
                            : 'border border-hud-line text-hud-text-dim hover:border-hud-primary hover:text-hud-primary'
                        )}
                        onClick={() => setTif(t)}
                      >
                        {t.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Preview button */}
                {previewError && <p className="text-hud-error text-xs">{previewError}</p>}
                <button
                  className="hud-button w-full"
                  onClick={handlePreview}
                  disabled={!canPreview || previewLoading}
                >
                  {previewLoading ? 'CHECKING POLICY...' : 'PREVIEW ORDER'}
                </button>
              </motion.div>
            )}

            {/* ========== STEP 2: PREVIEW ========== */}
            {step === 'preview' && preview && policy && (
              <motion.div
                key="preview"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="space-y-4"
              >
                {/* Order summary */}
                <div className="border border-hud-line p-3 space-y-2">
                  <div className="flex justify-between">
                    <span className="hud-label">SYMBOL</span>
                    <span className="hud-value-sm text-hud-text-bright">{preview.symbol}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="hud-label">SIDE</span>
                    <span
                      className={clsx(
                        'hud-value-sm',
                        preview.side === 'buy' ? 'text-hud-success' : 'text-hud-error'
                      )}
                    >
                      {preview.side.toUpperCase()}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="hud-label">TYPE</span>
                    <span className="hud-value-sm">{preview.order_type.toUpperCase()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="hud-label">QTY</span>
                    <span className="hud-value-sm">{preview.qty || preview.notional}</span>
                  </div>
                  {preview.estimated_price && preview.estimated_price > 0 && (
                    <div className="flex justify-between">
                      <span className="hud-label">EST. PRICE</span>
                      <span className="hud-value-sm">
                        {formatCurrency(preview.estimated_price)}
                      </span>
                    </div>
                  )}
                  {preview.estimated_cost && preview.estimated_cost > 0 && (
                    <div className="flex justify-between border-t border-hud-line/50 pt-2">
                      <span className="hud-label">EST. COST</span>
                      <span className="hud-value-md text-hud-text-bright">
                        {formatCurrency(preview.estimated_cost)}
                      </span>
                    </div>
                  )}
                </div>

                {/* Policy result */}
                {policy.allowed ? (
                  <div className="border border-hud-success/50 bg-hud-success/5 p-3">
                    <div className="flex items-center justify-between">
                      <span className="hud-label text-hud-success">ORDER APPROVED</span>
                      {tokenExpiry !== null && (
                        <span
                          className={clsx(
                            'hud-label',
                            tokenExpiry < 60 ? 'text-hud-warning' : 'text-hud-text-dim'
                          )}
                        >
                          EXPIRES {Math.floor(tokenExpiry / 60)}:
                          {String(tokenExpiry % 60).padStart(2, '0')}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="border border-hud-error/50 bg-hud-error/5 p-3 space-y-2">
                    <span className="hud-label text-hud-error">ORDER BLOCKED</span>
                    {policy.violations.map((v: PolicyViolation, i: number) => (
                      <div key={i} className="text-xs text-hud-error">
                        {v.rule}: {v.message}
                      </div>
                    ))}
                  </div>
                )}

                {/* Warnings */}
                {policy.warnings.length > 0 && (
                  <div className="border border-hud-warning/50 bg-hud-warning/5 p-3 space-y-1">
                    <span className="hud-label text-hud-warning">WARNINGS</span>
                    {policy.warnings.map((w, i) => (
                      <div key={i} className="text-xs text-hud-warning">
                        {w.rule}: {w.message}
                      </div>
                    ))}
                  </div>
                )}

                {/* Actions */}
                <div className="flex gap-3">
                  <button className="hud-button flex-1" onClick={() => setStep('input')}>
                    BACK
                  </button>
                  {policy.allowed && (
                    <button
                      className={clsx(
                        'flex-1 py-2 text-center text-xs uppercase tracking-wider transition-all border',
                        tokenExpired
                          ? 'border-hud-line text-hud-text-dim cursor-not-allowed opacity-50'
                          : side === 'buy'
                            ? 'border-hud-success text-hud-success hover:bg-hud-success/10 cursor-pointer'
                            : 'border-hud-error text-hud-error hover:bg-hud-error/10 cursor-pointer'
                      )}
                      onClick={handleExecute}
                      disabled={tokenExpired}
                    >
                      {tokenExpired ? 'TOKEN EXPIRED' : `EXECUTE ${side.toUpperCase()}`}
                    </button>
                  )}
                </div>
              </motion.div>
            )}

            {/* ========== STEP 3: EXECUTING ========== */}
            {step === 'executing' && (
              <motion.div
                key="executing"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="py-8 text-center space-y-4"
              >
                <div className="hud-value-md text-hud-primary animate-pulse">
                  SUBMITTING ORDER...
                </div>
                <div className="hud-label text-hud-text-dim">
                  {symbol} {side.toUpperCase()} x{qty}
                </div>
              </motion.div>
            )}

            {/* ========== STEP 4: RESULT ========== */}
            {step === 'result' && (
              <motion.div
                key="result"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="space-y-4"
              >
                {orderResult && !submitError ? (
                  <div className="border border-hud-success/50 bg-hud-success/5 p-4 space-y-2">
                    <div className="hud-label text-hud-success mb-2">ORDER SUBMITTED</div>
                    <div className="flex justify-between">
                      <span className="hud-label">ORDER ID</span>
                      <span className="hud-value-sm text-hud-text-bright">
                        {orderResult.id.slice(0, 12)}...
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="hud-label">SYMBOL</span>
                      <span className="hud-value-sm">{orderResult.symbol}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="hud-label">SIDE</span>
                      <span
                        className={clsx(
                          'hud-value-sm',
                          orderResult.side === 'buy' ? 'text-hud-success' : 'text-hud-error'
                        )}
                      >
                        {orderResult.side.toUpperCase()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="hud-label">STATUS</span>
                      <span className="hud-value-sm text-hud-primary">
                        {orderResult.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="hud-label">QTY</span>
                      <span className="hud-value-sm">{orderResult.qty}</span>
                    </div>
                    {orderResult.filled_avg_price && (
                      <div className="flex justify-between">
                        <span className="hud-label">FILLED PRICE</span>
                        <span className="hud-value-sm text-hud-text-bright">
                          ${orderResult.filled_avg_price}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="border border-hud-error/50 bg-hud-error/5 p-4">
                    <div className="hud-label text-hud-error mb-2">ORDER FAILED</div>
                    <p className="text-xs text-hud-error">{submitError}</p>
                  </div>
                )}

                <div className="flex gap-3">
                  {submitError && (
                    <button className="hud-button flex-1" onClick={handleTryAgain}>
                      TRY AGAIN
                    </button>
                  )}
                  <button className="hud-button flex-1" onClick={onClose}>
                    CLOSE
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </Panel>
    </div>
  )
}
