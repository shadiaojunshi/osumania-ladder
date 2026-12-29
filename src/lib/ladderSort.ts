import { countableMaps } from './difficultyCount.ts'
import { isLnBased, matchesFilter, projectedDifficulties } from './ladderScope.ts'
import type { LadderAxis } from './ladderAxis.ts'
import type { Tournament } from './types.ts'

export type SortMode = 'default' | 'difficulty-max-desc' | 'difficulty-desc' | 'difficulty-asc'

export interface TournamentSortMetric {
  min: number
  max: number
  mid: number
  avg: number
}

export interface LadderSortOptions {
  sortMode: SortMode
  customOrder?: string[] | null
  activeFilter: string | null
  hideQualifiers: boolean
  roundFilter: string | null
  axis: LadderAxis
}

/**
 * 计算单场比赛在当前筛选与双轴对齐下的可见难度统计：
 * - 尊重 hideQualifiers / roundFilter / activeFilter；
 * - 跳过 difficulty <= 0 的未评分谱面（不再把未填难度当 0 拉低整场均值）；
 * - 逐图无有效难度时回退到 round.difficulty.average（按轮次投影），避免整场归零；
 * - 统一投影到当前双轴坐标，保证 LN 与 RC 在同一尺度比较；
 * - avg 采用「各可见轮次平均难度的均值」，避免一场资格赛 30 张低难图压垮正赛权重。
 */
export function computeTournamentSortMetric(
  tournament: Tournament,
  { activeFilter, hideQualifiers, roundFilter, axis }: Omit<LadderSortOptions, 'sortMode' | 'customOrder'>,
): TournamentSortMetric | null {
  let rounds = hideQualifiers ? tournament.rounds.filter((r) => !r.isQualifier) : tournament.rounds
  if (roundFilter) rounds = rounds.filter((r) => r.abbreviation === roundFilter)
  if (rounds.length === 0) return null

  const allValues: number[] = []
  const roundAverages: number[] = []

  for (const round of rounds) {
    // 启用键型筛选且本轮完全不含该键型时跳过（避免 scopeToFilter 的视觉保高回退污染排序）。
    if (activeFilter && !round.maps.some((m) => matchesFilter(m, activeFilter))) continue

    if (activeFilter === 'EX') {
      const diffs = projectedDifficulties(round.maps, 'EX', axis)
      if (diffs.length > 0) {
        allValues.push(...diffs)
        roundAverages.push(diffs.reduce((sum, v) => sum + v, 0) / diffs.length)
      }
      continue
    }

    // 极值(min/max)与主页框体上下界一致，保留勾了 excludeFromDifficulty 的谱面；
    // 均分(avg)按可统计谱面计算，与每轮文字位置/平均口径一致。
    const boxDiffs = projectedDifficulties(round.maps, activeFilter, axis)
    const maps = countableMaps(round.maps)
    const avgDiffs = projectedDifficulties(maps, activeFilter, axis)
    if (boxDiffs.length > 0 || avgDiffs.length > 0) {
      allValues.push(...(boxDiffs.length > 0 ? boxDiffs : avgDiffs))
      if (avgDiffs.length > 0) {
        roundAverages.push(avgDiffs.reduce((sum, v) => sum + v, 0) / avgDiffs.length)
      } else if (!activeFilter && round.difficulty.average > 0) {
        const nonTb = round.maps.filter((m) => m.type !== 'TB')
        const storedAxis = nonTb.length > 0 && nonTb.every(isLnBased) ? 'ln' : 'rf'
        roundAverages.push(axis.project(round.difficulty.average, storedAxis))
      } else if (boxDiffs.length > 0) {
        roundAverages.push(boxDiffs.reduce((sum, v) => sum + v, 0) / boxDiffs.length)
      }
      continue
    }

    const nonTb = maps.filter((m) => m.type !== 'TB')
    const storedAxis = nonTb.length > 0 && nonTb.every(isLnBased) ? 'ln' : 'rf'
    const storedAvg = round.difficulty.average > 0 ? axis.project(round.difficulty.average, storedAxis) : null
    const storedMin = round.difficulty.min > 0 ? axis.project(round.difficulty.min, storedAxis) : null
    const storedMax = round.difficulty.max > 0 ? axis.project(round.difficulty.max, storedAxis) : null

    if (storedMin !== null) allValues.push(storedMin)
    if (storedMax !== null) allValues.push(storedMax)
    if (storedAvg !== null) {
      allValues.push(storedAvg)
      roundAverages.push(storedAvg)
    } else if (storedMin !== null && storedMax !== null) {
      roundAverages.push((storedMin + storedMax) / 2)
    }
  }

  if (allValues.length === 0 || roundAverages.length === 0) return null

  const min = Math.min(...allValues)
  const max = Math.max(...allValues)
  const mid = (min + max) / 2
  const avg = roundAverages.reduce((sum, v) => sum + v, 0) / roundAverages.length
  return { min, max, mid, avg }
}

export function sortTournamentsForLadder(
  tournaments: readonly Tournament[],
  options: LadderSortOptions,
): Tournament[] {
  const { sortMode, customOrder } = options
  if (customOrder) {
    return [...tournaments].sort((a, b) => {
      const ai = customOrder.indexOf(a.id)
      const bi = customOrder.indexOf(b.id)
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
    })
  }
  if (sortMode === 'default') return [...tournaments]

  const metrics = new Map<string, TournamentSortMetric | null>()
  for (const t of tournaments) {
    metrics.set(t.id, computeTournamentSortMetric(t, options))
  }

  return [...tournaments].sort((a, b) => {
    const ma = metrics.get(a.id) ?? null
    const mb = metrics.get(b.id) ?? null
    // 无有效难度的比赛在升序/降序下都统一沉底，不污染前排。
    if (!ma && !mb) return 0
    if (!ma) return 1
    if (!mb) return -1

    if (sortMode === 'difficulty-max-desc') {
      if (mb.max !== ma.max) return mb.max - ma.max
      if (mb.mid !== ma.mid) return mb.mid - ma.mid
      return mb.avg - ma.avg
    }
    if (sortMode === 'difficulty-desc') {
      if (mb.avg !== ma.avg) return mb.avg - ma.avg
      return mb.max - ma.max
    }
    // difficulty-asc
    if (ma.avg !== mb.avg) return ma.avg - mb.avg
    return ma.min - mb.min
  })
}
