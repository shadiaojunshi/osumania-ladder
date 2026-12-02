import type { Bounds } from './ladderGeometry.ts'

type Axis = 'rf' | 'ln'
export type LadderSpacing = 'linear' | 'rate'

const BASE_RATE = 1.08
const RF_INTRO_ONE = 0.25
const RF_INTRO_SLOPE = Math.log(1.03) / Math.log(BASE_RATE) / (1 - RF_INTRO_ONE)
const LADDER_BOTTOM_DAN = 0.1
export const LADDER_TOP_DAN = 18.3
export const DEFAULT_LADDER_TOP_DAN = 16.3
export const DEFAULT_LADDER_ANCHOR = 10
const DEFAULT_LN_TOP_TICK = 16.7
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
  { from: 8, to: 10, scale: 0.65 },
  { from: 10, to: 13, scale: 0.8 },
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

function createLnDisplayPosition(basePosition: (dan: number) => number) {
  const segments = LN_DISPLAY_SEGMENTS.map(({ from, to, scale }) => ({
    start: basePosition(from),
    end: basePosition(to),
    reduction: 1 - scale,
  }))
  return (dan: number) => {
    const position = basePosition(dan)
    let displayPosition = position
    for (const { start, end, reduction } of segments) {
      displayPosition -= Math.max(0, Math.min(position, end) - start) * reduction
    }
    return displayPosition
  }
}

const lnLinearPosition = createLnDisplayPosition(dan => dan)
const lnRatePosition = createLnDisplayPosition(dan => positionAt(dan, LN_POSITIONS))

function rfRatePosition(dan: number): number {
  // Intro2 and Intro3 divide the Intro1→1 gap by their existing rank coordinates.
  return dan <= 1 ? 1 + (dan - 1) * RF_INTRO_SLOPE : positionAt(dan, RF_POSITIONS)
}

export interface LadderAxis {
  spacing: LadderSpacing
  bounds: Bounds
  project: (dan: number, axis: Axis) => number
  rfAt: (position: number) => number
}

export function createLadderAxis(spacing: LadderSpacing, rfAnchor: number, lnAnchor: number): LadderAxis {
  const topRank = Math.max(DEFAULT_LADDER_TOP_DAN, rfAnchor)
  if (spacing === 'linear') {
    const lnAnchorPosition = lnLinearPosition(lnAnchor)
    const project: LadderAxis['project'] = (dan, axis) =>
      axis === 'ln' ? rfAnchor + (lnLinearPosition(dan) - lnAnchorPosition) : dan
    return {
      spacing,
      bounds: {
        min: Math.min(LADDER_BOTTOM_DAN, project(LADDER_BOTTOM_DAN, 'ln')),
        max: Math.max(topRank, DEFAULT_LADDER_ANCHOR + (lnLinearPosition(DEFAULT_LN_TOP_TICK) - lnLinearPosition(DEFAULT_LADDER_ANCHOR))),
      },
      project,
      rfAt: position => position,
    }
  }

  const rfAnchorPosition = rfRatePosition(rfAnchor)
  const lnAnchorPosition = lnRatePosition(lnAnchor)
  const defaultLnTop = rfRatePosition(DEFAULT_LADDER_ANCHOR) + (lnRatePosition(DEFAULT_LN_TOP_TICK) - lnRatePosition(DEFAULT_LADDER_ANCHOR))
  const project: LadderAxis['project'] = (dan, axis) => (
    axis === 'ln'
      ? rfAnchorPosition + (lnRatePosition(dan) - lnAnchorPosition)
      : rfRatePosition(dan)
  )
  const rfAt: LadderAxis['rfAt'] = position => {
    if (position <= 1) return 1 + (position - 1) / RF_INTRO_SLOPE
    const upperIndex = RF_POSITIONS.findIndex(value => value >= position)
    if (upperIndex < 0) return RF_POSITIONS.length + (position - RF_POSITIONS.at(-1)!)
    const lower = RF_POSITIONS[upperIndex - 1]
    return upperIndex + (position - lower) / (RF_POSITIONS[upperIndex] - lower)
  }
  return {
    spacing,
    bounds: {
      min: Math.min(project(LADDER_BOTTOM_DAN, 'rf'), project(LADDER_BOTTOM_DAN, 'ln')),
      max: Math.max(rfRatePosition(topRank), defaultLnTop),
    },
    project,
    rfAt,
  }
}
