import { useState, useEffect, useRef, useCallback } from 'react'
import type { PriceState } from '../types'

function getWsUrl(token: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const host = window.location.host
  return `${protocol}//${host}/ws/stream?token=${encodeURIComponent(token)}`
}

export interface StreamMeta {
  subscribed: string[]
  streamStarted: boolean
  cachedSymbols: string[]
}

interface UseWebSocketReturn {
  prices: Record<string, PriceState>
  connected: boolean
  subscribe: (symbols: string[]) => void
  unsubscribe: (symbols: string[]) => void
  meta: StreamMeta | null
  tickCount: number
}

export function useWebSocket(token: string): UseWebSocketReturn {
  const [prices, setPrices] = useState<Record<string, PriceState>>({})
  const [connected, setConnected] = useState(false)
  const [meta, setMeta] = useState<StreamMeta | null>(null)
  const [tickCount, setTickCount] = useState(0)
  const tickRef = useRef(0)
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectAttemptsRef = useRef(0)
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pricesRef = useRef<Record<string, PriceState>>({})
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirtyRef = useRef(false)

  const schedulePriceFlush = useCallback(() => {
    if (flushTimerRef.current || !dirtyRef.current) return
    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null
      if (dirtyRef.current) {
        dirtyRef.current = false
        setPrices({ ...pricesRef.current })
      }
    }, 100)
  }, [])

  const connect = useCallback(() => {
    if (!token) return

    try {
      const ws = new WebSocket(getWsUrl(token))

      ws.onopen = () => {
        setConnected(true)
        reconnectAttemptsRef.current = 0
      }

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data)

          if (msg.type === 'snapshot') {
            pricesRef.current = msg.prices || {}
            dirtyRef.current = true
            setPrices({ ...pricesRef.current })
            if (msg.meta) setMeta(msg.meta)
            console.log('[WS] Snapshot received:', {
              cachedPrices: Object.keys(msg.prices || {}).length,
              subscribed: msg.meta?.subscribed || [],
              streamStarted: msg.meta?.streamStarted,
            })
          } else if (msg.type === 'price') {
            tickRef.current++
            if (tickRef.current % 50 === 1) {
              console.log(`[WS] Price tick #${tickRef.current}: ${msg.symbol} $${msg.price}`)
              setTickCount(tickRef.current)
            }
            const existing = pricesRef.current[msg.symbol] || {} as PriceState
            pricesRef.current[msg.symbol] = {
              ...existing,
              symbol: msg.symbol,
              price: msg.price,
              bid: msg.bid,
              ask: msg.ask,
              volume: msg.volume ?? existing.volume ?? 0,
              change_pct: msg.change_pct ?? existing.change_pct ?? 0,
              last_bar: existing.last_bar ?? null,
              updated_at: msg.updated_at,
            }
            dirtyRef.current = true
            schedulePriceFlush()
          } else if (msg.type === 'bar') {
            const existing = pricesRef.current[msg.symbol]
            if (existing) {
              existing.last_bar = {
                o: msg.o,
                h: msg.h,
                l: msg.l,
                c: msg.c,
                v: msg.v,
                t: msg.t,
              }
              existing.volume = msg.v
              dirtyRef.current = true
              schedulePriceFlush()
            }
          }
        } catch {
          // Ignore malformed messages
        }
      }

      ws.onclose = () => {
        setConnected(false)
        wsRef.current = null
        const delay = Math.min(1000 * Math.pow(2, reconnectAttemptsRef.current), 30000)
        reconnectAttemptsRef.current++
        reconnectTimerRef.current = setTimeout(connect, delay)
      }

      ws.onerror = () => {
        // onclose will fire after this
      }

      wsRef.current = ws
    } catch {
      const delay = Math.min(1000 * Math.pow(2, reconnectAttemptsRef.current), 30000)
      reconnectAttemptsRef.current++
      reconnectTimerRef.current = setTimeout(connect, delay)
    }
  }, [token, schedulePriceFlush])

  useEffect(() => {
    connect()
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current)
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
      if (wsRef.current) wsRef.current.close()
    }
  }, [connect])

  const subscribe = useCallback((symbols: string[]) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'subscribe', symbols }))
    }
  }, [])

  const unsubscribe = useCallback((symbols: string[]) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'unsubscribe', symbols }))
    }
  }, [])

  return { prices, connected, subscribe, unsubscribe, meta, tickCount }
}
