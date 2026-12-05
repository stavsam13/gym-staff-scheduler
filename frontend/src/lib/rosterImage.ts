/**
 * The roster picture (FR-28): name × day, drawn on a canvas so it needs no library and
 * looks the same on every phone. Sized to read in WhatsApp without zooming.
 */
import type { Publication } from '../api/types.gen'
import { dayHeading, publishedWhen, rosterRows, weekTitle, type CellKind } from './publication'

const WIDTH = 1080
const PAD = 32
const HEAD = 132
const COL_HEAD = 64
const ROW = 56
const NAME = 230
const FOOT = 72

const INK = '#111'
const DIM = '#666'
const LINE = '#d8d8d8'
const ACCENT = '#ff0'
const CHANGED = '#1677ff'

const CELL_STYLE: Record<CellKind, { bg: string | null; fg: string; weight: number }> = {
  shift: { bg: null, fg: INK, weight: 700 },
  off: { bg: '#f0f0f0', fg: '#8a8a8a', weight: 500 },
  leave: { bg: ACCENT, fg: INK, weight: 700 },
  away: { bg: '#444', fg: '#fff', weight: 700 },
}

const font = (weight: number, size: number, family = 'var(--font-body)') => {
  const css = getComputedStyle(document.documentElement)
  const name = family.startsWith('var(')
    ? css.getPropertyValue(family.slice(4, -1)).trim() || 'sans-serif'
    : family
  return `${weight} ${size}px ${name}`
}

/** Draw ``pub`` on a new canvas at ``scale`` times its CSS size. */
export function drawRoster(pub: Publication, scale = 2): HTMLCanvasElement | null {
  const rows = rosterRows(pub)
  const changes = (pub.changesSincePrevious ?? []).length > 0
  const height = HEAD + COL_HEAD + rows.length * ROW + FOOT
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(scale, scale)
  ctx.textBaseline = 'middle'

  // header: black band, yellow title
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, WIDTH, HEAD)
  ctx.fillStyle = ACCENT
  ctx.fillRect(PAD, 34, 8, 64)
  ctx.font = font(800, 44, 'var(--font-display)')
  ctx.fillText(`WEEK ${weekTitle(pub.dates)}`, PAD + 24, 56)
  ctx.fillStyle = '#ddd'
  ctx.font = font(500, 22)
  ctx.fillText(`Version ${pub.version} · published ${publishedWhen(pub)}`, PAD + 24, 98)

  ctx.fillStyle = '#fff'
  ctx.fillRect(0, HEAD, WIDTH, height - HEAD)
  const colWidth = (WIDTH - PAD * 2 - NAME) / pub.dates.length
  const x = (i: number) => PAD + NAME + i * colWidth

  // day headings
  ctx.textAlign = 'center'
  pub.dates.forEach((d, i) => {
    const [day, date] = dayHeading(d).split(' ')
    ctx.fillStyle = INK
    ctx.font = font(800, 22)
    ctx.fillText(day, x(i) + colWidth / 2, HEAD + 24)
    ctx.fillStyle = DIM
    ctx.font = font(500, 18)
    ctx.fillText(date, x(i) + colWidth / 2, HEAD + 48)
  })

  rows.forEach((row, r) => {
    const top = HEAD + COL_HEAD + r * ROW
    ctx.strokeStyle = LINE
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(PAD, top + 0.5)
    ctx.lineTo(WIDTH - PAD, top + 0.5)
    ctx.stroke()
    ctx.textAlign = 'left'
    ctx.fillStyle = INK
    ctx.font = font(700, 24)
    ctx.fillText(row.name, PAD + 8, top + ROW / 2, NAME - 16)
    ctx.textAlign = 'center'
    row.cells.forEach((cell, i) => {
      const style = CELL_STYLE[cell.kind]
      if (style.bg) {
        ctx.fillStyle = style.bg
        ctx.fillRect(x(i) + 4, top + 6, colWidth - 8, ROW - 12)
      }
      if (cell.changed) {
        ctx.strokeStyle = CHANGED
        ctx.lineWidth = 3
        ctx.strokeRect(x(i) + 4, top + 6, colWidth - 8, ROW - 12)
      }
      ctx.fillStyle = style.fg
      ctx.font = font(style.weight, cell.kind === 'shift' ? 24 : 18)
      ctx.fillText(cell.text, x(i) + colWidth / 2, top + ROW / 2, colWidth - 12)
    })
  })

  // footer: what the cells mean
  const foot = HEAD + COL_HEAD + rows.length * ROW
  ctx.strokeStyle = LINE
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(PAD, foot + 0.5)
  ctx.lineTo(WIDTH - PAD, foot + 0.5)
  ctx.stroke()
  ctx.textAlign = 'left'
  ctx.fillStyle = DIM
  ctx.font = font(500, 18)
  let left = PAD + 8
  const legend = (swatch: () => void, text: string) => {
    swatch()
    ctx.fillStyle = DIM
    ctx.fillText(text, left + 34, foot + FOOT / 2)
    left += 34 + ctx.measureText(text).width + 28
  }
  const box = (fill: string | null, stroke?: string) => () => {
    if (fill) {
      ctx.fillStyle = fill
      ctx.fillRect(left, foot + FOOT / 2 - 11, 24, 22)
    }
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = 3
      ctx.strokeRect(left, foot + FOOT / 2 - 11, 24, 22)
    }
  }
  legend(box(CELL_STYLE.off.bg), 'ΡΕΠΟ day off')
  legend(box(ACCENT), 'ΑΔΕΙΑ leave')
  if (changes) legend(box(null, CHANGED), `changed since version ${pub.version - 1}`)
  return canvas
}

/** The picture as a PNG file, once the app's fonts are loaded. */
export async function rosterPng(pub: Publication): Promise<Blob | null> {
  await document.fonts?.ready
  const canvas = drawRoster(pub)
  if (!canvas) return null
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))
}
