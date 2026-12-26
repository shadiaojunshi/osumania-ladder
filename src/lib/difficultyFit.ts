import type { Round, Tournament } from './types'
import type { LadderEntry } from './referenceData'
import { readMapDifficulty } from './mapDifficultyReading.ts'
import { countableMaps } from './difficultyCount.ts'
import { createLadderAxis, DEFAULT_LADDER_ANCHOR, type LadderSpacing } from './ladderAxis.ts'

export type DifficultyDimensionId =
  | 'rc-rf'
  | 'ln-ln'
  | 'hb-rf'
  | 'hb-ln'
  | 'tb-rf'
  | 'tb-ln'

export interface DifficultyDimension {
  id: DifficultyDimensionId
  type: 'RC' | 'LN' | 'HB' | 'TB'
  field: 'rf' | 'ln'
}

export const DIFFICULTY_DIMENSIONS: DifficultyDimension[] = [
  { id: 'rc-rf', type: 'RC', field: 'rf' },
  { id: 'ln-ln', type: 'LN', field: 'ln' },
  { id: 'hb-rf', type: 'HB', field: 'rf' },
  { id: 'hb-ln', type: 'HB', field: 'ln' },
  { id: 'tb-rf', type: 'TB', field: 'rf' },
  { id: 'tb-ln', type: 'TB', field: 'ln' },
]

export interface DifficultyReading {
  value: number
  source: 'typeDifficulty' | 'mapAverage'
  sampleCount: number
}

export interface FitPoint {
  x: number
  y: number
}

export interface DifficultyGapCalibration {
  lower: number
  upper: number
  multiplier: number
}

export interface LinearFit {
  slope: number
  intercept: number
  /**
   * 决定系数。样本 y 全相等(总方差为 0)时 R² 在数学上未定义,此时为 null
   * (UI 显示 N/A)。不做 max(0, ·) 截断:负值代表该固定斜率比"直接用均值预测"更差,
   * 是有意义的信号,应如实展示。
   */
  rSquared: number | null
  rmse: number
  sampleCount: number
  predict: (x: number) => number
}

export interface KnownRound {
  key: string
  tournament: Tournament
  round: Round
  reading: DifficultyReading
  difference: number
}

export function isValidGapCalibration(
  calibration: DifficultyGapCalibration | null,
): calibration is DifficultyGapCalibration {
  return !!calibration
    && Number.isFinite(calibration.lower)
    && Number.isFinite(calibration.upper)
    && Number.isFinite(calibration.multiplier)
    && calibration.upper > calibration.lower
    && calibration.multiplier > 0
}

// Converts the displayed dan scale into an equivalent-distance scale for fitting.
// Example: with 14 -> 15 at 1.5x, 15 becomes 15.5 and every higher value keeps
// that extra 0.5 distance. The inverse keeps predictions on the original scale.
export function applyDifficultyGapCalibration(
  value: number,
  calibration: DifficultyGapCalibration | null,
): number {
  if (!isValidGapCalibration(calibration) || value <= calibration.lower) return value
  const span = calibration.upper - calibration.lower
  if (value < calibration.upper) {
    return calibration.lower + (value - calibration.lower) * calibration.multiplier
  }
  return value + span * (calibration.multiplier - 1)
}

export function removeDifficultyGapCalibration(
  value: number,
  calibration: DifficultyGapCalibration | null,
): number {
  if (!isValidGapCalibration(calibration) || value <= calibration.lower) return value
  const span = calibration.upper - calibration.lower
  const calibratedUpper = calibration.lower + span * calibration.multiplier
  if (value < calibratedUpper) {
    return calibration.lower + (value - calibration.lower) / calibration.multiplier
  }
  return value - span * (calibration.multiplier - 1)
}

function dimensionConfig(id: DifficultyDimensionId): DifficultyDimension {
  return DIFFICULTY_DIMENSIONS.find((item) => item.id === id) ?? DIFFICULTY_DIMENSIONS[0]
}

export function createDifficultyFitScale(
  dimensionId: DifficultyDimensionId,
  spacing: LadderSpacing,
  calibration: DifficultyGapCalibration | null = null,
) {
  const isLn = dimensionConfig(dimensionId).field === 'ln'
  const axis = isLn ? createLadderAxis(spacing, DEFAULT_LADDER_ANCHOR, DEFAULT_LADDER_ANCHOR) : null
  const project = (dan: number) => axis ? axis.project(dan, 'ln') : dan
  const projectedCalibration = isValidGapCalibration(calibration) ? {
    lower: project(calibration.lower),
    upper: project(calibration.upper),
    multiplier: calibration.multiplier,
  } : null
  return {
    calibrated: isLn || projectedCalibration !== null,
    toFit: (dan: number) => applyDifficultyGapCalibration(project(dan), projectedCalibration),
    toDan: (value: number) => {
      const position = removeDifficultyGapCalibration(value, projectedCalibration)
      return axis ? axis.lnAt(position) : position
    },
  }
}

export function roundKey(tournamentId: string, roundId: string): string {
  return `${tournamentId}::${roundId}`
}

export function getRoundDifficulty(
  round: Round,
  dimensionId: DifficultyDimensionId,
): DifficultyReading | null {
  const dimension = dimensionConfig(dimensionId)
  const explicit = round.typeDifficulties?.[dimension.type]?.[dimension.field]

  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return { value: explicit, source: 'typeDifficulty', sampleCount: 1 }
  }

  const values = countableMaps(round.maps)
    .filter((map) => map.type === dimension.type)
    .map((map) => readMapDifficulty(map, dimension.type, dimension.field))
    .filter((value): value is number => value !== null)

  if (values.length === 0) return null

  return {
    value: values.reduce((sum, value) => sum + value, 0) / values.length,
    source: 'mapAverage',
    sampleCount: values.length,
  }
}

export function buildLadderPositionMap(
  tournaments: Tournament[],
  entries: LadderEntry[],
): Map<string, number> {
  const positions = new Map<string, number>()
  let position = 0
  let first = true

  for (const entry of entries) {
    const tournament = tournaments.find((item) => item.id === entry.tournamentId)
    const round = tournament?.rounds.find((item) => item.id === entry.roundId)
    if (!tournament || !round) continue

    if (!first) {
      const step = typeof entry.step === 'number' && Number.isFinite(entry.step) && entry.step > 0
        ? entry.step
        : 1
      position += step
    }

    first = false
    positions.set(roundKey(entry.tournamentId, entry.roundId), position)
  }

  return positions
}

export function linearRegression(points: FitPoint[]): LinearFit | null {
  const valid = points.filter((point) =>
    Number.isFinite(point.x) && Number.isFinite(point.y)
  )
  if (valid.length < 2 || new Set(valid.map((point) => point.x)).size < 2) return null

  const meanX = valid.reduce((sum, point) => sum + point.x, 0) / valid.length
  const meanY = valid.reduce((sum, point) => sum + point.y, 0) / valid.length
  const denominator = valid.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0)
  if (denominator <= Number.EPSILON) return null

  const numerator = valid.reduce(
    (sum, point) => sum + (point.x - meanX) * (point.y - meanY),
    0,
  )
  const slope = numerator / denominator
  const intercept = meanY - slope * meanX
  const predict = (x: number) => slope * x + intercept

  const residualSum = valid.reduce((sum, point) => sum + (point.y - predict(point.x)) ** 2, 0)
  const totalSum = valid.reduce((sum, point) => sum + (point.y - meanY) ** 2, 0)

  return {
    slope,
    intercept,
    rSquared: totalSum <= Number.EPSILON ? null : 1 - residualSum / totalSum,
    rmse: Math.sqrt(residualSum / valid.length),
    sampleCount: valid.length,
    predict,
  }
}

export function linearRegressionWithSlope(
  points: FitPoint[],
  slope: number,
): LinearFit | null {
  const valid = points.filter((point) =>
    Number.isFinite(point.x) && Number.isFinite(point.y)
  )
  if (
    !Number.isFinite(slope)
    || valid.length < 2
    || new Set(valid.map((point) => point.x)).size < 2
  ) return null

  const meanX = valid.reduce((sum, point) => sum + point.x, 0) / valid.length
  const meanY = valid.reduce((sum, point) => sum + point.y, 0) / valid.length
  const intercept = meanY - slope * meanX
  const predict = (x: number) => slope * x + intercept
  const residualSum = valid.reduce((sum, point) => sum + (point.y - predict(point.x)) ** 2, 0)
  const totalSum = valid.reduce((sum, point) => sum + (point.y - meanY) ** 2, 0)

  return {
    slope,
    intercept,
    rSquared: totalSum <= Number.EPSILON ? null : 1 - residualSum / totalSum,
    rmse: Math.sqrt(residualSum / valid.length),
    sampleCount: valid.length,
    predict,
  }
}

export function findNearestKnownRounds(
  tournaments: Tournament[],
  dimensionId: DifficultyDimensionId,
  targetDifficulty: number,
  excludedKeys: Set<string> = new Set(),
  limit = 5,
): KnownRound[] {
  if (!Number.isFinite(targetDifficulty)) return []

  const known: KnownRound[] = []
  for (const tournament of tournaments) {
    for (const round of tournament.rounds) {
      const key = roundKey(tournament.id, round.id)
      if (excludedKeys.has(key)) continue
      const reading = getRoundDifficulty(round, dimensionId)
      if (!reading) continue
      known.push({
        key,
        tournament,
        round,
        reading,
        difference: Math.abs(reading.value - targetDifficulty),
      })
    }
  }

  return known
    .sort((a, b) => a.difference - b.difference || b.tournament.year - a.tournament.year)
    .slice(0, limit)
}
