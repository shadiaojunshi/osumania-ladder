/**
 * 天梯视图里「图的键型/难度值判读」与「键型筛选收敛」的唯一实现。
 *
 * 为什么搬到 lib：
 *   ① 原来 `isLnBased` / `getLnDiff` 与两个键型集合都写在 `LadderView.tsx` 里，
 *      而集合是**硬编码的字符串数组** —— 与 `realTypeCatalog.ts` 重复。新增一个 LN/HB
 *      键型时如果忘了同步这里，那张图在天梯上就不会被当作 LN 系处理（静默算错高度）。
 *      现在集合从键型目录推导，只有目录一处需要维护。
 *   ② 放到 lib 之后这些规则可以被 `node --test` 直接导入，能写测试和真实的几何模拟。
 *
 * 键型筛选（activeFilter = RC / LN / HB / SV / TB 之一）：
 *   生效时几何只反映该大类的图 —— 切 RC/LN/HB/TB 时框高与标题高度都会跟着变
 *   （以前筛选只做 dimmed，框高永远用整轮算）。
 *   例外：「该轮根本没有这个大类」时原样返回整轮数据。那种轮次本来就会被 dimmed，
 *   保留整轮区间能让列的高度节奏不乱跳（否则同一列会突然少掉几段）。
 */

// 扩展名必须写全：本文件会被 node --test 静态导入（见 MEMORY 里的约定）。
import { isExMap } from './difficultyCount.ts'
import { REAL_TYPES, PENDING_REAL_TYPE_BY_CATEGORY } from './realTypeCatalog.ts'
import { normalizeRealType } from './realType.ts'
import type { LadderAxis } from './ladderAxis.ts'

export interface TypedMap {
  type: string
  slot?: string
}

/**
 * 某个大类下的**具体**键型 id（排除该大类的 Pending 占位，如 PDLN / PDHB）。
 * Pending 是"还没决定"的待办标记，不是 LN/HB 族的一员 —— 排除它是为了保持既有行为。
 */
function realTypeIdsOf(category: 'LN' | 'HB'): Set<string> {
  const pending = PENDING_REAL_TYPE_BY_CATEGORY[category]
  return new Set(REAL_TYPES[category].map((t) => t.id).filter((id) => id !== pending))
}

/** LN 系的真实键型（从键型目录推导，不硬编码）。 */
export const LN_REAL_TYPES = realTypeIdsOf('LN')
/** HB 系的真实键型（从键型目录推导，不硬编码）。 */
export const HB_REAL_TYPES = realTypeIdsOf('HB')

/** 这张图是否算 LN 系（大类是 LN/HB，或具体键型属于 LN/HB 族）。 */
export function isLnBased(m: { type: string; realType: string }): boolean {
  const realType = normalizeRealType(m.realType)
  return m.type === 'LN' || m.type === 'HB' || LN_REAL_TYPES.has(realType) || HB_REAL_TYPES.has(realType)
}

/** LN 系取用于投影到 rf 轴的难度值（LN 大类直接读 difficulty，其余读 difficultyLn 再兜底）。 */
export function getLnDiff(m: { type: string; realType: string; difficulty: number; difficultyLn?: number }): number {
  if (m.type === 'LN') return m.difficulty
  const realType = normalizeRealType(m.realType)
  if (LN_REAL_TYPES.has(realType)) return m.difficultyLn || m.difficulty
  if (m.type === 'HB' || HB_REAL_TYPES.has(realType)) return m.difficultyLn || m.difficulty
  return m.difficulty
}

/** 判断谱面是否命中顶部筛选（EX 筛选按槽位家族判定，其余按大类 type 判定）。 */
export function matchesFilter(map: TypedMap, activeFilter: string | null): boolean {
  if (!activeFilter) return true
  if (activeFilter === 'EX') return isExMap(map)
  return map.type === activeFilter
}

/**
 * @param maps 待收敛的图（算框高时传全轮 `round.maps`，算均值/标题时传 `countableMaps` 或 EX 场景传全轮）
 * @param activeFilter 当前选中的大类（含虚拟大类 `EX`），null = 不筛选
 */
export function scopeToFilter<T extends TypedMap>(maps: T[], activeFilter: string | null): T[] {
  if (!activeFilter) return maps
  const hit = maps.filter((m) => matchesFilter(m, activeFilter))
  return hit.length > 0 ? hit : maps
}

export interface ProjectableMap {
  type: string
  realType: string
  difficulty: number
  difficultyLn?: number
  slot?: string
  excludeFromDifficulty?: boolean
}

/**
 * 单张 EX 谱面按自身真实键型投影到共用坐标：
 *   · HB（含 HB 真实键型 / TB）：rf(difficulty) 与 ln(difficultyLn) 投影后按 1:2 偏 LN 加权，缺一侧用另一侧；
 *   · LN 系：取 getLnDiff 按 ln 轴投影；
 *   · 其余（RC / SV 等）：取 difficulty 按 rf 轴投影。
 */
export function projectExMap(map: ProjectableMap, axis: LadderAxis): number | null {
  const realType = normalizeRealType(map.realType)
  if (map.type === 'HB' || map.type === 'TB' || HB_REAL_TYPES.has(realType)) {
    const rf = Number.isFinite(map.difficulty) && map.difficulty > 0 ? axis.project(map.difficulty, 'rf') : null
    const ln = Number.isFinite(map.difficultyLn) && (map.difficultyLn ?? 0) > 0 ? axis.project(map.difficultyLn!, 'ln') : null
    return rf !== null && ln !== null ? rf + (ln - rf) * (2 / 3) : (rf ?? ln)
  }
  if (isLnBased(map)) {
    const raw = getLnDiff(map)
    return Number.isFinite(raw) && raw > 0 ? axis.project(raw, 'ln') : null
  }
  return Number.isFinite(map.difficulty) && map.difficulty > 0 ? axis.project(map.difficulty, 'rf') : null
}

/** 将本轮 EX 谱面按各自键型投影后取平均，生成独立 EX 框的高度坐标；无有效难度时返回 null。 */
export function computeExBoxAverage(maps: ProjectableMap[], axis: LadderAxis): number | null {
  const vals: number[] = []
  for (const m of maps) {
    const projected = projectExMap(m, axis)
    if (projected !== null) vals.push(projected)
  }
  return vals.length > 0 ? vals.reduce((sum, v) => sum + v, 0) / vals.length : null
}

/**
 * round 视图几何/统计**唯一**的取值口径：把一批图投影到 rf 轴并剔掉不该进的。
 *
 * 规则（与框高、颜色、段位共用，改这里等于三处一起改）：
 *   · TB 不进（TB 只画红条，不参与框高/颜色），显式筛选 TB 时按 1:2 偏 LN 加权投影；
 *   · 显式筛选 EX 且本轮含 EX 图时，按 projectExMap 对每张 EX 各自键型投影；
 *   · LN 系用 getLnDiff，RF 系用 difficulty，再投影到共用坐标；
 *   · 缺少有效难度的图不参与计算。
 *
 * 抽出来是为了"切 RC/LN/HB/TB/EX 时框高与标题一起变"这件事能被测试锁住 ——
 * 以前这段算在 React 组件里，node --test 完全碰不到。
 */
export function projectedDifficulties(
  maps: ProjectableMap[],
  activeFilter: string | null,
  axis: LadderAxis,
): number[] {
  const hit = activeFilter ? maps.filter((m) => matchesFilter(m, activeFilter)) : maps
  const matchedFilter = !activeFilter || hit.length > 0
  const scope = matchedFilter ? hit : maps
  const diffs: number[] = []
  if (activeFilter === 'EX' && matchedFilter) {
    for (const m of scope) {
      const projected = projectExMap(m, axis)
      if (projected !== null) diffs.push(projected)
    }
    return diffs
  }
  for (const m of scope) {
    if (m.type === 'TB') {
      if (activeFilter !== 'TB') continue
      const rf = Number.isFinite(m.difficulty) && m.difficulty > 0 ? axis.project(m.difficulty, 'rf') : null
      const ln = Number.isFinite(m.difficultyLn) && (m.difficultyLn ?? 0) > 0 ? axis.project(m.difficultyLn!, 'ln') : null
      const weighted = rf !== null && ln !== null ? rf + (ln - rf) * (2 / 3) : (rf ?? ln)
      if (weighted !== null) diffs.push(weighted)
      continue
    }
    const useLn = isLnBased(m)
    const raw = useLn ? getLnDiff(m) : m.difficulty
    if (Number.isFinite(raw) && raw > 0) diffs.push(axis.project(raw, useLn ? 'ln' : 'rf'))
  }
  return diffs
}

export interface RoundTitleSource {
  /** 存量整轮难度；`average` = 后台填的 `round.difficulty.average`。 */
  difficulty: { average: number }
  /** 存量分键型难度（后台填的 `round.typeDifficulties[大类]`）。 */
  typeDifficulties?: Record<string, { rf?: number; ln?: number }>
}

/**
 * 标题该画在哪个难度高度。**先存量平均，再逐图平均**（2026-09-19 站长定稿）。
 *
 * 两个来源都收窄到当前键型，所以切 RC/LN/HB/TB 时标题位置会跟着变：
 *   · 有键型筛选 → 存量用 `typeDifficulties[当前大类]`，按该大类的投影轴取
 *     （scope 全是 LN 系 → 用 LN 轴，否则用 RF 轴）；
 *   · 无筛选 → 存量用整轮 `average`（整轮平均就是"不筛"的口径）；
 *   · 存量为空/为 0（全库 141/385 轮如此）→ 逐图平均（与框高同一口径）。
 *
 * 返回 null = 两个来源都没有，调用方退到难度区间中点。
 * 注意：混合键型轮次用的是"整轮平均"，可能落在框外 —— 调用方负责夹进框内。
 */
export function resolveTitleAvg(
  round: RoundTitleSource,
  maps: ProjectableMap[],
  activeFilter: string | null,
  axis: LadderAxis,
): number | null {
  const scope = scopeToFilter(maps, activeFilter)
  const diffs = projectedDifficulties(maps, activeFilter, axis)
  const computedAvg = diffs.length > 0 ? diffs.reduce((sum, d) => sum + d, 0) / diffs.length : null

  const nonTb = maps.filter((m) => m.type !== 'TB')
  const roundIsLn = nonTb.length > 0 && nonTb.every((m) => isLnBased(m))
  const storedRoundAvg = round.difficulty.average > 0
    ? axis.project(round.difficulty.average, roundIsLn ? 'ln' : 'rf')
    : null

  const scopeIsLn = scope.length > 0 && scope.every((m) => isLnBased(m))
  let storedTypeAvg: number | null = null
  if (activeFilter) {
    const td = round.typeDifficulties?.[activeFilter]
    if (activeFilter === 'TB' && td) {
      const rf = td.rf && td.rf > 0 ? axis.project(td.rf, 'rf') : null
      const ln = td.ln && td.ln > 0 ? axis.project(td.ln, 'ln') : null
      storedTypeAvg = rf !== null && ln !== null ? rf + (ln - rf) * (2 / 3) : (rf ?? ln)
    } else {
      const raw = td ? (scopeIsLn ? (td.ln ?? td.rf) : (td.rf ?? td.ln)) : undefined
      if (raw && raw > 0) storedTypeAvg = axis.project(raw, scopeIsLn ? 'ln' : 'rf')
    }
  }

  return (activeFilter ? storedTypeAvg : storedRoundAvg) ?? computedAvg
}
