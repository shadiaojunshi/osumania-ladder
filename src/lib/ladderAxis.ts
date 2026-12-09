import type { Bounds } from './ladderGeometry.ts'

type Axis = 'rf' | 'ln'
export type LadderSpacing = 'linear' | 'rate'

const BASE_RATE = 1.08
const RF_INTRO_ONE = 0.25
const RF_INTRO_SLOPE = Math.log(1.03) / Math.log(BASE_RATE) / (1 - RF_INTRO_ONE)
const LADDER_BOTTOM_DAN = 0.1
const COMPRESSION_START_DAN = 10
const BOTTOM_DISPLAY_SCALE = 0.8
export const RF_TOP_DAN = 16.3
export const LN_TOP_DAN = 18.3
export const LADDER_TOP_DAN = LN_TOP_DAN
export const RF_EPSILON_DAN = 15
export const DEFAULT_LADDER_TOP_DAN = RF_EPSILON_DAN + 0.05
export const DEFAULT_LADDER_ANCHOR = 10
export const LN_TOP_BADGE_DAN = 16.3
const LN_TOP_PADDING = 0.05
const RF_RATES = [
  1.08, 1.04, 1.135, 1.07, 1.06, 1.045, 1.08, 1.045, 1.05,
  1.065, 1.04, 1.07, 1.08, 1.12, 1.065, 1.085,
]
const LN_RATES = [
  1.08, 1.08, 1.08, 1.08,
  1.08, 1.08, 1.05, 1.08, 1.1, 1.08, 1.06, 1.08, 1.08, 1.08, 1.08, 1.08,
]
const LN_DISPLAY_SEGMENTS = [
  { from: 0, to: 4, scale: 0.95 },
  { from: 4, to: 7, scale: 0.85 },
  { from: 7, to: 8, scale: 1.1 },
  { from: 8, to: 9, scale: 0.7 },
  { from: 9, to: 10, scale: 0.65 },
  { from: 10, to: 11, scale: 0.85 },
  { from: 11, to: 12, scale: 0.8 },
  { from: 12, to: 13, scale: 0.75 },
  { from: 13, to: 14, scale: 0.8 },
  { from: 14, to: 15, scale: 0.8 },
  { from: 15, to: 16, scale: 0.75 },
  { from: 16, to: 17, scale: 0.85 },
  { from: 17, to: Infinity, scale: 0.9 },
]

function buildPositions(rates: number[]) {
  const positions = [1]
  for (const rate of rates) {
    positions.push(positions[positions.length - 1] + Math.log(rate) / Math.log(BASE_RATE))
  }
  return positions
}

const RF_POSITIONS = buildPositions(RF_RATES)
const LN_POSITIONS = buildPositions(LN_RATES)

function positionAt(dan: number, positions: number[]): number {
  const lastIndex = positions.length - 1
  if (dan <= 1) return dan
  if (dan >= positions.length) return positions[lastIndex] + (dan - positions.length)
  const lower = Math.floor(dan)
  return positions[lower - 1] + (dan - lower) * (positions[lower] - positions[lower - 1])
}

function danAtPosition(position: number, positions: number[]): number {
  if (position <= 1) return position
  const upperIndex = positions.findIndex(value => value >= position)
  if (upperIndex < 0) return positions.length + (position - positions.at(-1)!)
  const lower = positions[upperIndex - 1]
  return upperIndex + (position - lower) / (positions[upperIndex] - lower)
}

function scalePosition(position: number, segments: { start: number; end: number; scale: number }[]) {
  return segments.reduce((result, { start, end, scale }) =>
    result + Math.max(0, Math.min(position, end) - start) * (scale - 1), position)
}

function createLnDisplayScale(basePosition: (dan: number) => number, baseDanAt: (position: number) => number) {
  const segments = LN_DISPLAY_SEGMENTS.map(({ from, to, scale }) => ({
    start: basePosition(from),
    end: basePosition(to),
    scale,
  }))
  let offset = 0
  const inverseSegments = segments.map(({ start, end, scale }) => {
    const displayStart = start + offset
    const span = end - start
    offset += span * (scale - 1)
    return { start: displayStart, end: displayStart + span * scale, scale: 1 / scale }
  })
  return {
    project: (dan: number) => scalePosition(basePosition(dan), segments),
    danAt: (position: number) => baseDanAt(scalePosition(position, inverseSegments)),
  }
}

const lnLinearScale = createLnDisplayScale(dan => dan, position => position)
const lnRateScale = createLnDisplayScale(dan => positionAt(dan, LN_POSITIONS), position => danAtPosition(position, LN_POSITIONS))

function rfRatePosition(dan: number): number {
  // Intro2 and Intro3 divide the Intro1→1 gap by their existing rank coordinates.
  return dan <= 1 ? 1 + (dan - 1) * RF_INTRO_SLOPE : positionAt(dan, RF_POSITIONS)
}

export interface LadderAxis {
  spacing: LadderSpacing
  bounds: Bounds
  standardTop: number
  project: (dan: number, axis: Axis) => number
  rfAt: (position: number) => number
  lnAt: (position: number) => number
}

export function createLadderAxis(spacing: LadderSpacing, rfAnchor: number, lnAnchor: number, showHighRanks = false): LadderAxis {
  const isLinear = spacing === 'linear'
  const rfPosition = isLinear ? (dan: number) => dan : rfRatePosition
  const { project: lnPosition, danAt } = isLinear ? lnLinearScale : lnRateScale
  const rfAnchorPosition = rfPosition(rfAnchor)
  const lnAnchorPosition = lnPosition(lnAnchor)
  const project: LadderAxis['project'] = (dan, axis) => (
    axis === 'ln'
      ? rfAnchorPosition + (lnPosition(dan) - lnAnchorPosition)
      : rfPosition(dan)
  )
  const rfAt: LadderAxis['rfAt'] = position => {
    if (isLinear) return position
    if (position <= 1) return 1 + (position - 1) / RF_INTRO_SLOPE
    return danAtPosition(position, RF_POSITIONS)
  }
  const standardTop = Math.max(rfPosition(DEFAULT_LADDER_TOP_DAN), project(LN_TOP_BADGE_DAN + LN_TOP_PADDING, 'ln'))
  return {
    spacing,
    bounds: {
      min: Math.min(project(LADDER_BOTTOM_DAN, 'rf'), project(LADDER_BOTTOM_DAN, 'ln')),
      max: showHighRanks ? Math.max(project(RF_TOP_DAN, 'rf'), project(LN_TOP_DAN, 'ln')) : standardTop,
      compression: { start: rfPosition(COMPRESSION_START_DAN), bottomScale: BOTTOM_DISPLAY_SCALE },
    },
    standardTop,
    project,
    rfAt,
    lnAt: position => danAt((position - rfAnchorPosition) + lnAnchorPosition),
  }
}
