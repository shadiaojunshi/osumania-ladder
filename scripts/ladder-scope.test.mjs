import assert from 'node:assert/strict'
import test from 'node:test'

// 天梯视图"哪些图进几何"与"标题画在哪个难度高度"的唯一实现。
//
// 为什么有这个文件：这两件事过去直接写在 `LadderView.tsx` 里（React 组件），
// node --test 完全碰不到 —— 而它们恰好是站长反复问的两条行为：
//   ① 标题高度要用平均难度、并且**切 RC/LN/HB/TB 时要跟着变**；
//   ② 切键型时每轮图池/整轮比赛的框高也要跟着变。
// 现在判读与取值都收敛到 `src/lib/ladderScope.ts`，这里用真实几何模拟锁住它。
//
// 显示名必须带 `.ts`：本文件被 node --test 静态导入（见 MEMORY 里的约定）。

import {
  scopeToFilter,
  matchesFilter,
  projectedDifficulties,
  projectExMap,
  computeExBoxAverage,
  resolveTitleAvg,
  isLnBased,
  getLnDiff,
  LN_REAL_TYPES,
  HB_REAL_TYPES,
} from '../src/lib/ladderScope.ts'
import { countableMaps } from '../src/lib/difficultyCount.ts'

import { createLadderAxis } from '../src/lib/ladderAxis.ts'

const axis = createLadderAxis('linear', 10, 13)
const lnPosition = axis.project(11, 'ln')
const hbPosition = axis.project(10, 'ln')
const mixedAverage = (9 + lnPosition + hbPosition) / 3

test('LN map validity uses the raw value even when display coordinates cross zero', () => {
  const maps = [
    { type: 'LN', realType: 'RE', difficulty: 4 },
    { type: 'LN', realType: 'RE', difficulty: 0 },
  ]
  for (const spacing of ['rate', 'linear']) {
    const shifted = createLadderAxis(spacing, 1, 16.3)
    assert.ok(shifted.project(4, 'ln') < 0)
    assert.deepEqual(projectedDifficulties(maps, null, shifted), [shifted.project(4, 'ln')])
    const raised = createLadderAxis(spacing, 13, 5)
    assert.ok(raised.project(0, 'ln') > 0)
    assert.deepEqual(projectedDifficulties(maps, null, raised), [raised.project(4, 'ln')])
  }
})

/** 一个混合键型的轮次：RC 9 / LN 11 / HB(rf 7, ln 10) / TB 12。 */
const roundFixture = {
  difficulty: { min: 5, max: 12, average: 8.5 },
  typeDifficulties: { RC: { rf: 9 }, LN: { ln: 11 }, HB: { rf: 7, ln: 10 } },
  maps: [
    { type: 'RC', realType: 'SS', difficulty: 9, slot: 'RC1' },
    { type: 'LN', realType: 'RE', difficulty: 11, slot: 'LN1' },
    { type: 'HB', realType: 'HB1', difficulty: 7, difficultyLn: 10, slot: 'HB1' },
    { type: 'TB', realType: 'TB', difficulty: 12, slot: 'TB' },
  ],
}

test('键型集合从键型目录推导，不是硬编码的字符串数组', () => {
  // 硬编码的旧写法在新增键型时会静默漏判（那张图就不会被当 LN 系算高度）。
  assert.ok(LN_REAL_TYPES.has('RE'), 'LN 族的真实键型要在集合里')
  assert.ok(HB_REAL_TYPES.has('HB1'), 'HB 族的真实键型要在集合里')
  assert.equal(LN_REAL_TYPES.has('PDLN'), false, 'Pending 占位不算 LN 族的一员')
  assert.equal(HB_REAL_TYPES.has('PDHB'), false, 'Pending 占位不算 HB 族的一员')

  assert.equal(isLnBased({ type: 'LN', realType: 'PDRC' }), true, '大类是 LN 就算 LN 系')
  assert.equal(isLnBased({ type: 'HB', realType: 'PDRC' }), true, '大类是 HB 就算 LN 系')
  assert.equal(isLnBased({ type: 'RC', realType: 'HB2' }), true, '真实键型属于 HB 族也算')
  assert.equal(isLnBased({ type: 'RC', realType: 'SS' }), false)
})

test('LN 系难度投影：LN 大类读 difficulty，HB 读 difficultyLn 再兜底', () => {
  assert.equal(getLnDiff({ type: 'LN', realType: 'RE', difficulty: 10, difficultyLn: 99 }), 10)
  assert.equal(getLnDiff({ type: 'HB', realType: 'HB1', difficulty: 7, difficultyLn: 10 }), 10)
  assert.equal(getLnDiff({ type: 'HB', realType: 'HB1', difficulty: 7 }), 7, '没有 ln 值就退到 rf')
})

test('筛选收敛：该轮没有这个大类时原样返回整轮（避免同列高度节奏乱跳）', () => {
  const maps = roundFixture.maps
  assert.equal(scopeToFilter(maps, null), maps, '不筛选就是原样')
  assert.equal(scopeToFilter(maps, 'RC').length, 1)
  assert.equal(scopeToFilter(maps, 'SV').length, maps.length, '该轮没有 SV → 退回整轮')
})

test('参与几何的难度值：剔除TB，投影LN坐标，丢弃原始值<=0的图', () => {
  const maps = roundFixture.maps
  assert.deepEqual(projectedDifficulties(maps, null, axis), [9, lnPosition, hbPosition])

  // ↓ 这一组就是"切 RC/LN/HB/TB 时框高会变"的根据：每种键型的值集合不同。
  assert.deepEqual(projectedDifficulties(maps, 'RC', axis), [9])
  assert.deepEqual(projectedDifficulties(maps, 'LN', axis), [lnPosition])
  assert.deepEqual(projectedDifficulties(maps, 'HB', axis), [hbPosition])
  assert.deepEqual(projectedDifficulties(maps, 'TB', axis), [12], '显式筛选 TB 时投影 TB 难度')
  assert.deepEqual(projectedDifficulties(maps, 'SV', axis), [9, lnPosition, hbPosition], '该轮没有 SV → 退回整轮口径')

  const dualTb = [{ type: 'TB', realType: 'TB', difficulty: 10, difficultyLn: 13, slot: 'TB' }]
  const expectedDualTb = 10 + (axis.project(13, 'ln') - 10) * (2 / 3)
  assert.deepEqual(projectedDifficulties(dualTb, 'TB', axis), [expectedDualTb], '双值 TB 按 1:2 偏 LN 加权投影')
  assert.deepEqual(projectedDifficulties(dualTb, null, axis), [], '未筛选时仍剔除 TB')

  // 0 / 负值不算"有难度"，不能把框高拖到地上。
  const withZeros = [
    { type: 'RC', realType: 'SS', difficulty: 0, slot: 'RC1' },
    { type: 'RC', realType: 'SS', difficulty: -1, slot: 'RC2' },
    { type: 'RC', realType: 'SS', difficulty: 6, slot: 'RC3' },
  ]
  assert.deepEqual(projectedDifficulties(withZeros, null, axis), [6])
})

test('标题高度：不筛选时优先整轮存量 average，再退到逐图平均', () => {
  const maps = roundFixture.maps
  assert.equal(resolveTitleAvg(roundFixture, maps, null, axis), 8.5, '用后台填的整轮 average')

  const noStoredAvg = { ...roundFixture, difficulty: { min: 0, max: 0, average: 0 } }
  assert.equal(resolveTitleAvg(noStoredAvg, maps, null, axis), mixedAverage)

  // 整轮全是LN系时，存量average也按LN轴投影。
  const lnOnly = {
    difficulty: { min: 0, max: 0, average: 12 },
    typeDifficulties: { LN: { ln: 12 } },
    maps: [{ type: 'LN', realType: 'RE', difficulty: 12, slot: 'LN1' }],
  }
  assert.equal(resolveTitleAvg(lnOnly, lnOnly.maps, null, axis), axis.project(12, 'ln'))
})

test('标题高度：筛选时优先该键型的存量平均，按该键型的投影轴取', () => {
  const maps = roundFixture.maps
  assert.equal(resolveTitleAvg(roundFixture, maps, 'RC', axis), 9, 'RC 用 typeDifficulties.RC.rf')
  assert.equal(resolveTitleAvg(roundFixture, maps, 'LN', axis), lnPosition)
  assert.equal(resolveTitleAvg(roundFixture, maps, 'HB', axis), hbPosition)
})

test('★ 切 RC/LN/HB/TB 时标题高度会真的变（三种键型给出三个不同高度）', () => {
  const maps = roundFixture.maps
  const heights = ['RC', 'LN', 'HB'].map((f) => resolveTitleAvg(roundFixture, maps, f, axis))
  assert.deepEqual(heights, [9, lnPosition, hbPosition])
  assert.equal(new Set(heights).size, heights.length, '三个高度必须互不相同，否则切 tab 看不出变化')
})

test('标题高度：该键型没有存量平均时，退到"只有该键型的图"的逐图平均', () => {
  const noTypeStored = { ...roundFixture, typeDifficulties: undefined }
  const maps = roundFixture.maps
  // LN筛选只取LN图的投影值。
  assert.equal(resolveTitleAvg(noTypeStored, maps, 'LN', axis), lnPosition)
  assert.equal(resolveTitleAvg(noTypeStored, maps, 'RC', axis), 9)
  // 该轮没有 SV → 退回整轮口径 → 逐图平均。
  assert.equal(resolveTitleAvg(noTypeStored, maps, 'SV', axis), mixedAverage)
})

test('标题高度：两个来源都没有时返回 null（调用方退到难度区间中点）', () => {
  const empty = {
    difficulty: { min: 0, max: 0, average: 0 },
    typeDifficulties: undefined,
    maps: [{ type: 'RC', realType: 'SS', difficulty: 0, slot: 'RC1' }],
  }
  assert.equal(resolveTitleAvg(empty, empty.maps, null, axis), null)
  assert.equal(resolveTitleAvg(empty, empty.maps, 'RC', axis), null)
})

test('勾选排除图的框高与文字位置分离：框体上下界不变，每轮文字位置排除 EX/AC', () => {
  const baseMaps = [
    { type: 'RC', realType: 'SS', difficulty: 10, slot: 'RC1' },
    { type: 'RC', realType: 'JS', difficulty: 12, slot: 'RC2' },
    { type: 'RC', realType: 'SS', difficulty: 8, slot: 'AC1' },
    { type: 'RC', realType: 'JS', difficulty: 16, slot: 'EX1' },
  ]
  const flaggedMaps = [
    { type: 'RC', realType: 'SS', difficulty: 10, slot: 'RC1' },
    { type: 'RC', realType: 'JS', difficulty: 12, slot: 'RC2' },
    { type: 'RC', realType: 'SS', difficulty: 8, slot: 'AC1', excludeFromDifficulty: true },
    { type: 'RC', realType: 'JS', difficulty: 16, slot: 'EX1', excludeFromDifficulty: true },
  ]

  // 框体上下界传整轮 maps：勾选前后完全一致（[8, 16]）
  const beforeBox = projectedDifficulties(baseMaps, null, axis)
  const afterBox = projectedDifficulties(flaggedMaps, null, axis)
  assert.deepEqual([Math.min(...afterBox), Math.max(...afterBox)], [Math.min(...beforeBox), Math.max(...beforeBox)])
  assert.deepEqual([Math.min(...afterBox), Math.max(...afterBox)], [8, 16])

  // 文字位置传 countableMaps：勾选后从 11.5 变为 11（无论 stored average 是否为 0）
  const unstored = { difficulty: { min: 0, max: 0, average: 0 } }
  assert.equal(resolveTitleAvg(unstored, baseMaps, null, axis), 11.5)
  assert.equal(resolveTitleAvg(unstored, countableMaps(flaggedMaps), null, axis), 11)

  const stored = { difficulty: { min: 10, max: 12, average: 11 } }
  assert.equal(resolveTitleAvg(stored, countableMaps(flaggedMaps), null, axis), 11)
})

test('EX 独立框与 EX 筛选：每张 EX 按各自键型投影（RC→rf / LN→ln / HB→1:2偏ln）后取平均', () => {
  const maps = [
    { type: 'RC', realType: 'SS', difficulty: 10, slot: 'RC1' },
    { type: 'RC', realType: 'JS', difficulty: 14, slot: 'EX1', excludeFromDifficulty: true },
    { type: 'LN', realType: 'RE', difficulty: 15, slot: 'LNX', excludeFromDifficulty: true },
    { type: 'HB', realType: 'HB1', difficulty: 12, difficultyLn: 15, slot: 'HB-EX', excludeFromDifficulty: true },
    { type: 'RC', realType: 'SS', difficulty: 0, slot: 'EX2', excludeFromDifficulty: true },
  ]

  assert.equal(matchesFilter(maps[0], 'EX'), false)
  assert.equal(matchesFilter(maps[1], 'EX'), true)
  assert.equal(matchesFilter(maps[2], 'EX'), true)
  assert.equal(matchesFilter(maps[3], 'EX'), true)

  const exRc = 14
  const exLn = axis.project(15, 'ln')
  const exHb = 12 + (axis.project(15, 'ln') - 12) * (2 / 3)
  assert.equal(projectExMap(maps[1], axis), exRc)
  assert.equal(projectExMap(maps[2], axis), exLn)
  assert.equal(projectExMap(maps[3], axis), exHb)
  assert.equal(projectExMap(maps[4], axis), null)

  const expectedAvg = (exRc + exLn + exHb) / 3
  assert.equal(computeExBoxAverage(maps.slice(1), axis), expectedAvg)
  assert.deepEqual(projectedDifficulties(maps, 'EX', axis), [exRc, exLn, exHb])

  const exRound = {
    difficulty: { min: 10, max: 10, average: 10 },
    typeDifficulties: { RC: { rf: 10 } },
  }
  assert.equal(resolveTitleAvg(exRound, maps, 'EX', axis), expectedAvg)

  // 无 EX 的轮次：scopeToFilter 退回整轮（保持 dimmed 列高度节奏）
  const noEx = [maps[0]]
  assert.equal(scopeToFilter(noEx, 'EX'), noEx)
  assert.deepEqual(projectedDifficulties(noEx, 'EX', axis), [10])
})
