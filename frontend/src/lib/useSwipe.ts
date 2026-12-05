import { useRef, type TouchEvent } from 'react'

/** A swipe must be this long, mostly sideways, and quick. */
const MIN_DX = 60
const MAX_RATIO = 0.6
const MAX_MS = 700

/**
 * Touch handlers for swiping left or right (FR-26: swipe between weeks on a phone).
 * Swipes that start on a form control, or inside something that scrolls sideways,
 * are left alone.
 */
export function useSwipe(onLeft: () => void, onRight: () => void) {
  const start = useRef<{ x: number; y: number; t: number } | null>(null)
  return {
    onTouchStart: (e: TouchEvent) => {
      const target = e.target as HTMLElement
      if (e.touches.length !== 1 || target.closest('input, select, textarea, [data-no-swipe]')) {
        start.current = null
        return
      }
      const t = e.touches[0]
      start.current = { x: t.clientX, y: t.clientY, t: Date.now() }
    },
    onTouchEnd: (e: TouchEvent) => {
      const from = start.current
      start.current = null
      if (!from) return
      const t = e.changedTouches[0]
      const dx = t.clientX - from.x
      const dy = t.clientY - from.y
      if (Math.abs(dx) < MIN_DX || Math.abs(dy) > Math.abs(dx) * MAX_RATIO) return
      if (Date.now() - from.t > MAX_MS) return
      if (dx < 0) onLeft()
      else onRight()
    },
  }
}
