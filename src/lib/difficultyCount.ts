// "不参与难度统计"与 EX 槽位判定的唯一判断处。
//
// 背景:
//   - 2026-09-15:每轮编辑页的每个槽位行可勾选 map.excludeFromDifficulty。
//   - 2026-12-29:勾选「不参与难度统计」的谱面(如 EX 图、非 JHC 的 AC 准度图):
//     ① 不计入本轮 / 常规键型的平均值、段位标签与每轮图池文字位置;
//     ② 仍参与主页整场/每轮框体的上下界(保持主页框高不变);
//     ③ EX 槽位在「每轮键型」视图里作为独立 EX 框按各自键型投影后取平均展示。
//
// 约定:**默认参与**。字段缺席或 false 都算参与,只有显式 true 才排除 ——
// 这样老数据不用迁移,取消勾选时把字段清成 undefined 即可(JSON 里不落脏值)。

export interface DifficultyCountable {
  excludeFromDifficulty?: boolean
}

export function countsForDifficulty(map: DifficultyCountable): boolean {
  return map.excludeFromDifficulty !== true
}

/** 取参与统计的谱面(顺序不变)。求平均值/段位/标题位置时应先过这一层。 */
export function countableMaps<T extends DifficultyCountable>(maps: readonly T[]): T[] {
  return maps.filter(countsForDifficulty)
}

/**
 * 判断槽位名是否属于 EX（Extra / 附加难曲）家族：
 *   - `EX` / `EX1` / `EX2` / `EX3` ...
 *   - `RC-EX` / `LN-EX` / `HB-EX`（及其带编号变体）
 *   - `RCX` / `RCX-1` / `RCX-2` / `LNX` / `HBX`
 * 不会把 `STEX`（SV 槽位）、`MX#`（JHC 混合槽位）误判成 EX。
 */
export function isExSlot(slot: unknown): boolean {
  if (typeof slot !== 'string') return false
  const s = slot.trim().toUpperCase()
  return /^EX\d*$/.test(s)
    || /^(?:RC|LN|HB)-EX\d*$/.test(s)
    || /^(?:RC|LN|HB)X(?:-\d+)?$/.test(s)
}

/** 判断谱面是否应归入独立 EX 框（槽位命中 EX 家族，或显式 type === 'EX'）。 */
export function isExMap(map: { slot?: unknown; type?: unknown }): boolean {
  return map.type === 'EX' || isExSlot(map.slot)
}
