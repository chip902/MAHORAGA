import { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import clsx from 'clsx'
import { Panel } from './Panel'
import type { Recommendation } from '../types'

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

const ACTION_COLORS: Record<string, string> = {
  buy: 'bg-hud-success/20 text-hud-success border-hud-success/30',
  sell: 'bg-hud-error/20 text-hud-error border-hud-error/30',
  hold: 'bg-hud-warning/20 text-hud-warning border-hud-warning/30',
  close: 'bg-hud-purple/20 text-hud-purple border-hud-purple/30',
}

interface AdvisorTabProps {
  profileId: string
}

export function AdvisorTab({ profileId }: AdvisorTabProps) {
  const [recs, setRecs] = useState<Recommendation[]>([])
  const [loading, setLoading] = useState(true)
  const [executeModal, setExecuteModal] = useState<Recommendation | null>(null)
  const [executePrice, setExecutePrice] = useState('')

  const fetchRecs = useCallback(async () => {
    try {
      const res = await authFetch(`${API_BASE}/advisory?profile_id=${profileId}`)
      const data = await res.json()
      if (data.success && data.data?.recommendations) {
        setRecs(data.data.recommendations)
      }
    } catch (err) {
      console.error('Failed to fetch recommendations:', err)
    } finally {
      setLoading(false)
    }
  }, [profileId])

  useEffect(() => {
    fetchRecs()
    const interval = setInterval(fetchRecs, 30000)
    return () => clearInterval(interval)
  }, [fetchRecs])

  const handleMarkExecuted = async () => {
    if (!executeModal || !executePrice) return
    try {
      await authFetch(`${API_BASE}/advisory/executed`, {
        method: 'POST',
        body: JSON.stringify({
          recommendation_id: executeModal.id,
          executed_price: parseFloat(executePrice),
        }),
      })
      setExecuteModal(null)
      setExecutePrice('')
      fetchRecs()
    } catch (err) {
      console.error('Failed to mark executed:', err)
    }
  }

  const handleDismiss = async (id: string) => {
    try {
      await authFetch(`${API_BASE}/advisory/dismiss`, {
        method: 'POST',
        body: JSON.stringify({ recommendation_id: id }),
      })
      fetchRecs()
    } catch (err) {
      console.error('Failed to dismiss:', err)
    }
  }

  if (loading) {
    return <Panel title="Advisor"><p className="text-hud-text-dim text-sm">Loading recommendations...</p></Panel>
  }

  return (
    <Panel title="Advisory Recommendations">
      {recs.length === 0 ? (
        <p className="text-hud-text-dim text-sm">No active recommendations for this profile.</p>
      ) : (
        <div className="space-y-3">
          {recs.map((rec) => (
            <motion.div
              key={rec.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="border border-hud-line/20 rounded p-3"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-hud-text font-bold">{rec.symbol}</span>
                  <span className={clsx('px-2 py-0.5 rounded text-xs font-bold uppercase border', ACTION_COLORS[rec.action])}>
                    {rec.action}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-20 h-2 bg-hud-line/20 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-hud-cyan rounded-full"
                      style={{ width: `${rec.confidence * 100}%` }}
                    />
                  </div>
                  <span className="text-xs text-hud-text-dim font-mono">
                    {(rec.confidence * 100).toFixed(0)}%
                  </span>
                </div>
              </div>

              <p className="text-sm text-hud-text-dim mb-2">{rec.rationale}</p>

              <div className="flex items-center gap-4 text-xs text-hud-text-dim font-mono mb-2">
                {rec.suggested_entry_price && <span>Entry: ${rec.suggested_entry_price.toFixed(2)}</span>}
                {rec.suggested_stop_loss && <span>Stop: ${rec.suggested_stop_loss.toFixed(2)}</span>}
                {rec.suggested_take_profit && <span>Target: ${rec.suggested_take_profit.toFixed(2)}</span>}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setExecuteModal(rec)}
                  className="px-2 py-1 text-xs rounded bg-hud-success/20 text-hud-success hover:bg-hud-success/30 transition-colors"
                >
                  Mark Executed
                </button>
                <button
                  onClick={() => handleDismiss(rec.id)}
                  className="px-2 py-1 text-xs rounded bg-hud-line/10 text-hud-text-dim hover:bg-hud-line/20 transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Execute modal */}
      <AnimatePresence>
        {executeModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
            onClick={() => setExecuteModal(null)}
          >
            <motion.div
              initial={{ scale: 0.95 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.95 }}
              className="bg-hud-bg-secondary border border-hud-line/30 rounded-lg p-4 w-80"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-hud-text font-bold mb-2">
                Mark {executeModal.symbol} {executeModal.action} as Executed
              </h3>
              <label className="block text-xs text-hud-text-dim mb-1">Fill Price</label>
              <input
                type="number"
                step="0.01"
                value={executePrice}
                onChange={(e) => setExecutePrice(e.target.value)}
                className="w-full bg-hud-bg border border-hud-line/30 rounded px-2 py-1 text-hud-text font-mono text-sm mb-3"
                placeholder="175.50"
              />
              <div className="flex gap-2">
                <button
                  onClick={handleMarkExecuted}
                  disabled={!executePrice}
                  className="flex-1 px-3 py-1.5 rounded bg-hud-success/20 text-hud-success text-sm hover:bg-hud-success/30 disabled:opacity-50"
                >
                  Confirm
                </button>
                <button
                  onClick={() => setExecuteModal(null)}
                  className="flex-1 px-3 py-1.5 rounded bg-hud-line/10 text-hud-text-dim text-sm hover:bg-hud-line/20"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Panel>
  )
}
