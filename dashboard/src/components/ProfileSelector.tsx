import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import clsx from 'clsx'
import type { TradingProfile } from '../types'

const API_BASE = '/api'

function getApiToken(): string {
  return localStorage.getItem('mahoraga_api_token') || ''
}

function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = getApiToken()
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return fetch(url, { ...options, headers })
}

interface ProfileSelectorProps {
  selectedProfile: TradingProfile | null
  onSelect: (profile: TradingProfile) => void
}

const MODE_COLORS: Record<string, string> = {
  autonomous: 'text-hud-success',
  advisory: 'text-hud-cyan',
}

const STRATEGY_LABELS: Record<string, string> = {
  day_trading: 'Day',
  swing: 'Swing',
  long_term: 'Long',
}

export function ProfileSelector({ selectedProfile, onSelect }: ProfileSelectorProps) {
  const [profiles, setProfiles] = useState<TradingProfile[]>([])
  const [open, setOpen] = useState(false)

  useEffect(() => {
    authFetch(`${API_BASE}/profiles`)
      .then((r) => r.json())
      .then((data) => {
        if (data.success && data.data?.profiles) {
          setProfiles(data.data.profiles)
          if (!selectedProfile && data.data.profiles.length > 0) {
            onSelect(data.data.profiles[0])
          }
        }
      })
      .catch(console.error)
  }, [])

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        className={clsx(
          'flex items-center gap-2 px-3 py-1.5 rounded border',
          'border-hud-line/30 bg-hud-bg-secondary hover:bg-hud-line/10',
          'text-sm font-mono transition-colors'
        )}
      >
        {selectedProfile ? (
          <>
            <span className="text-hud-text">{selectedProfile.name}</span>
            <span className={clsx('text-xs uppercase', MODE_COLORS[selectedProfile.mode])}>
              {selectedProfile.mode}
            </span>
          </>
        ) : (
          <span className="text-hud-text-dim">Select Profile</span>
        )}
        <span className="text-hud-text-dim ml-1">▾</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className={clsx(
              'absolute top-full left-0 mt-1 z-50 min-w-[220px]',
              'border border-hud-line/30 rounded bg-hud-bg-secondary shadow-lg'
            )}
          >
            {profiles.map((p) => (
              <button
                key={p.id}
                onClick={() => { onSelect(p); setOpen(false) }}
                className={clsx(
                  'w-full flex items-center justify-between px-3 py-2 text-sm',
                  'hover:bg-hud-line/10 transition-colors',
                  p.id === selectedProfile?.id && 'bg-hud-line/5'
                )}
              >
                <span className="text-hud-text">{p.name}</span>
                <span className={clsx('text-xs uppercase', MODE_COLORS[p.mode])}>
                  {STRATEGY_LABELS[p.strategy]}
                </span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
