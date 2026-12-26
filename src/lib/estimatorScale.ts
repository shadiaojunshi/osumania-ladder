import { DIFFICULTY_MAX } from './difficultyLimits.ts'

// ManiaMapAnalyser v3.0.3 outputs numericDifficulty on an integer-stepped axis where
// Reform 1 = 1, Intro 3 = 0, Intro 2 = -1, Intro 1 = -2.
// Our site's reform-dan.json scale places Intro 3 = 0.75, Intro 2 = 0.50,
// Intro 1 = 0.25, and Intro 1- = 0.10.
// Additionally, Daniel's estimateDanielDan() places each named Dan on [N, N+1) with
// capitalized Low/Mid/High labels, whereas Roxy/Azusa/XDC1 and this site center each
// Dan on N ([N-0.5, N+0.5)).
const DANIEL_LABEL_RE = /^(?:Alpha|Beta|Gamma|Delta|Epsilon|Emik Zeta|Thaumiel Eta|CloverWisp Theta) (?:Low|Mid|High)$/

const SITE_RC_NAMES: Record<number, string> = {
  10: 'Reform 10',
  11: 'Alpha',
  12: 'Beta',
  13: 'Gamma',
  14: 'Delta',
  15: 'Epsilon',
  16: 'Emik Zeta',
  17: 'Thaumiel Eta',
  18: 'CloverWisp Theta',
  19: 'Iota',
}

const RC_TIER_OFFSETS: readonly [string, number][] = [
  ['low', -0.4],
  ['mid/low', -0.2],
  ['mid', 0],
  ['mid/high', 0.2],
  ['high', 0.4],
]

function isDanielRcLabel(label: string): boolean {
  return DANIEL_LABEL_RE.test(label.trim())
}

function formatNormalizedDanielLabel(value: number): string | null {
  let best: { base: number; suffix: string; distance: number } | null = null
  for (let base = 10; base <= 19; base += 1) {
    for (const [suffix, offset] of RC_TIER_OFFSETS) {
      const distance = Math.abs(value - (base + offset))
      if (!best || distance < best.distance) {
        best = { base, suffix, distance }
      }
    }
  }
  if (!best) return null
  return `${SITE_RC_NAMES[best.base]} ${best.suffix}`
}

export function normalizeAnalyzerRcNumeric(raw: number, label = ''): number | null {
  if (!Number.isFinite(raw)) return null
  if (raw >= 1) {
    const shifted = isDanielRcLabel(label) ? raw - 0.5 : raw
    return +shifted.toFixed(2)
  }
  return Math.max(0.1, +(1 + (raw - 1) * 0.25).toFixed(2))
}

export function normalizeAnalyzerRcEstimate(raw: number | null | undefined, label: string): { label: string; value: number | null } {
  const trimmed = String(label || '').trim()
  if (raw == null) {
    return { label: trimmed, value: trimmed ? parseEstimatorLabel(trimmed) : null }
  }
  const value = normalizeAnalyzerRcNumeric(raw, trimmed)
  if (value != null && isDanielRcLabel(trimmed)) {
    return { label: formatNormalizedDanielLabel(value) ?? trimmed, value }
  }
  return { label: trimmed, value }
}

const GRADE_OFFSETS: readonly [string, number][] = [
  ['mid/low', -0.2],
  ['low/mid', -0.2],
  ['mid/high', 0.2],
  ['high/mid', 0.2],
  ['low', -0.4],
  ['high', 0.4],
  ['mid', 0],
]

const NAMED_DAN_LEVELS: Record<string, number> = {
  finish: 10,
  zenith: 10,
  stellium: 10,
  alpha: 11,
  beta: 12,
  gamma: 13,
  delta: 14,
  epsilon: 15,
  zeta: 16,
  eta: 17,
  theta: 18,
  iota: 19,
  kappa: 20,
  lambda: 21,
  mu: 22,
  nu: 23,
  xi: 24,
  omicron: 25,
  pi: 26,
  rho: 27,
}

export function parseEstimatorLabel(label: string): number | null {
  const text = String(label || '').trim().toLowerCase()
  if (!text || /^(?:-|invalid|unknown)$/i.test(text) || /[<>]/.test(text)) return null

  let offset = 0
  for (const [name, delta] of GRADE_OFFSETS) {
    if (text === name || text.endsWith(` ${name}`) || text.endsWith(`-${name}`)) {
      offset = delta
      break
    }
  }

  const intro = text.match(/\bintro\s*([1-3])\b/i)
  if (intro) {
    // Intro 1 -> -2, Intro 2 -> -1, Intro 3 -> 0 in analyzer numeric coordinates.
    const analyzerNumeric = Number(intro[1]) - 3 + offset
    return normalizeAnalyzerRcNumeric(analyzerNumeric)
  }

  const numbered = text.match(/\b(?:reform|regular|rework|ln)\s*(\d+(?:\.\d+)?)\b/i)
  if (numbered) return +(Number(numbered[1]) + offset).toFixed(2)

  for (const [name, level] of Object.entries(NAMED_DAN_LEVELS)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(text)) {
      return +(level + offset).toFixed(2)
    }
  }

  return null
}

export function isApplicableEstimate(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0 && value <= DIFFICULTY_MAX
}
