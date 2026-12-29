import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ORIGIN_Y,
  COLUMN_HEADER_HEIGHT,
  OVERFLOW_BAND_HEIGHT,
  yForDifficulty,
  plotOffsetY,
  plotSpan,
  computeRangeGeometry,
  computeScalarGeometry,
} from '../src/lib/ladderGeometry.ts'
import { scopeToFilter, isLnBased, getLnDiff, LN_REAL_TYPES, HB_REAL_TYPES } from '../src/lib/ladderScope.ts'
import { REAL_TYPES, PENDING_REAL_TYPE_BY_CATEGORY } from '../src/lib/realTypeCatalog.ts'
import { createLadderAxis, DEFAULT_LADDER_TOP_DAN, LN_TOP_DAN, RF_TOP_DAN } from '../src/lib/ladderAxis.ts'
import {
  createReferencePreviewBounds,
  layoutReferencePoints,
  layoutReferencePreviewPoints,
  measureReferenceLabel,
  REFERENCE_LABEL_HEIGHT,
  REFERENCE_PREVIEW_MAX_DAN,
  REFERENCE_PREVIEW_MIN_DAN,
  REFERENCE_WRAP_CHAR_LIMIT,
  REFERENCE_WRAPPED_LINE_HEIGHT,
} from '../src/lib/referencePointLayout.ts'

// 与 src/lib/difficulty.ts 的 difficultyToY 相同的公式(该文件因 @data 别名无法在
// node --test 下导入,这里锁定两处实现一致;改动 difficultyToY 必须同步)。
function referenceDifficultyToY(difficulty, containerHeight, range) {
  const ratio = (range.max - difficulty) / (range.max - range.min)
  return ratio * containerHeight
}

const RANGE = { min: 0.5, max: 16.5 }
const PLOT = 3200

test('rate spacing uses one old row for 1.08 and adds consecutive log intervals', () => {
  const { project, rfAt } = createLadderAxis('rate', 10, 10)
  assert.ok(Math.abs(project(14, 'rf') - project(13, 'rf') - 1) < 1e-10)
  const combined = Math.log(1.04 * 1.135) / Math.log(1.08)
  assert.ok(Math.abs(project(4, 'rf') - project(2, 'rf') - combined) < 1e-10)
  assert.ok(Math.abs(project(1, 'rf') - project(0.25, 'rf') - Math.log(1.03) / Math.log(1.08)) < 1e-10)
  assert.ok(Math.abs(rfAt(project(0.25, 'rf')) - 0.25) < 1e-10)
  assert.ok(Math.abs(rfAt(project(3.7, 'rf')) - 3.7) < 1e-10)
})

test('LN applies each configured display segment in both spacing modes', () => {
  const rates = [1.08, 1.08, 1.08, 1.08, 1.08, 1.08, 1.05, 1.08, 1.1, 1.08, 1.06, 1.08, 1.08, 1.08, 1.08, 1.08]
  const displayScales = [0.95, 0.95, 0.95, 0.85, 0.85, 0.85, 1.1, 0.7, 0.65, 0.85, 0.8, 0.75, 0.8, 0.8, 0.75, 0.85]
  for (const spacing of ['rate', 'linear']) {
    const { project } = createLadderAxis(spacing, 10, 10)
    assert.equal(project(10, 'ln'), project(10, 'rf'))
    for (const [index, rate] of rates.entries()) {
      const lower = index + 1
      const baseGap = spacing === 'rate' ? Math.log(rate) / Math.log(1.08) : 1
      assert.ok(Math.abs(project(lower + 1, 'ln') - project(lower, 'ln') - baseGap * displayScales[index]) < 1e-10)
    }
  }
})

test('LN display positions round-trip through the selected spacing and alignment', () => {
  for (const spacing of ['rate', 'linear']) {
    const { project, lnAt } = createLadderAxis(spacing, 11, 12.5)
    for (const dan of [-1, 0, 0.3, 1, 4, 7, 7.5, 8, 10.3, 11.7, 12, 15.75, 16.7, 17, 18.3, 20]) {
      assert.ok(Math.abs(lnAt(project(dan, 'ln')) - dan) < 1e-10, `${spacing}: LN${dan}`)
    }
  }
})

test('both axes share the visual taper from RF10 to the bottom after alignment', () => {
  for (const spacing of ['rate', 'linear']) {
    const { bounds, project } = createLadderAxis(spacing, 6, 7.5)
    const start = project(10, 'rf')
    const bottom = bounds.min
    const span = start - bottom
    const height = plotSpan(bounds)
    const y = (position) => yForDifficulty(position, height, bounds)
    assert.ok(Math.abs(y(start) - y(start + 1) - 1) < 1e-10)
    assert.ok(Math.abs(y(bottom) - y(start) - 0.9 * span) < 1e-10)
    const gap = span / 1000
    assert.ok(Math.abs((y(start - gap) - y(start)) / gap - 0.9999) < 1e-10)
    assert.ok(Math.abs((y(bottom) - y(bottom + gap)) / gap - 0.8001) < 1e-10)
    assert.equal(y(project(6, 'rf')), y(project(7.5, 'ln')))
    const geometry = computeRangeGeometry(start, bottom, height, bounds)
    assert.equal(geometry.paintTop, y(start))
    assert.equal(geometry.paintBottom, y(bottom))
  }
})

test('RC and LN anchor ranks occupy exactly the same Y after changing alignment', () => {
  const original = createLadderAxis('rate', 10, 10)
  const aligned = createLadderAxis('rate', 11, 12)
  const { bounds, project } = aligned
  assert.equal(project(11, 'rf'), original.project(11, 'rf'))
  assert.equal(yForDifficulty(project(11, 'rf'), PLOT, bounds), yForDifficulty(project(12, 'ln'), PLOT, bounds))
  assert.notEqual(project(11, 'ln'), project(11, 'rf'))
})

test('the high-rank switch expands RC up to zeta+ (16.3) and LN up to LN18+ (18.3)', () => {
  for (const spacing of ['rate', 'linear']) {
    const { bounds, standardTop, project } = createLadderAxis(spacing, 10, 10)
    assert.equal(bounds.max, standardTop)
    assert.ok(project(15, 'rf') < bounds.max)
    assert.ok(project(16.3, 'ln') < bounds.max)
    assert.ok(project(15.3, 'rf') > bounds.max)
    assert.ok(project(16.7, 'ln') > bounds.max)
    const expanded = createLadderAxis(spacing, 10, 10, true)
    assert.equal(expanded.standardTop, standardTop)
    assert.ok(project(RF_TOP_DAN, 'rf') <= expanded.bounds.max)
    assert.ok(project(LN_TOP_DAN, 'ln') <= expanded.bounds.max)
    // eta- ~ theta+ 不再撑高展开后的标尺上界（RC 停在 zeta+ = 16.3 与 LN 18+ 对齐）
    assert.ok(project(18.3, 'rf') > expanded.bounds.max)
  }
})

test('the top follows RF and LN alignment in both spacing modes', () => {
  for (const spacing of ['rate', 'linear']) {
    for (const [rf, ln] of [[11, 10], [10, 11], [15.3, 14.5], [RF_TOP_DAN, 1], [1, LN_TOP_DAN]]) {
      const { bounds, standardTop, project } = createLadderAxis(spacing, rf, ln, true)
      assert.ok(bounds.max >= project(RF_TOP_DAN, 'rf'))
      assert.ok(bounds.max >= project(LN_TOP_DAN, 'ln'))
      assert.ok(standardTop >= project(DEFAULT_LADDER_TOP_DAN, 'rf'))
      assert.ok(standardTop > project(16.3, 'ln'))
      assert.ok(bounds.max >= project(rf, 'rf'))
      assert.equal(project(rf, 'rf'), project(ln, 'ln'))
    }
    const shifted = createLadderAxis(spacing, 10, 13)
    assert.equal(shifted.bounds.max, shifted.project(DEFAULT_LADDER_TOP_DAN, 'rf'))

    const { bounds, project } = createLadderAxis(spacing, RF_TOP_DAN, LN_TOP_DAN, true)
    assert.equal(yForDifficulty(project(RF_TOP_DAN, 'rf'), PLOT, bounds), ORIGIN_Y)
    assert.equal(yForDifficulty(project(LN_TOP_DAN, 'ln'), PLOT, bounds), ORIGIN_Y)
    assert.equal(computeRangeGeometry(project(RF_TOP_DAN + 0.01, 'rf'), project(16, 'rf'), PLOT, bounds).above, true)
    assert.equal(computeRangeGeometry(project(LN_TOP_DAN + 0.01, 'ln'), project(18, 'ln'), PLOT, bounds).above, true)
  }
})

test('reference rows share RF/LN alignment, visual compression and visible bounds', () => {
  for (const spacing of ['rate', 'linear']) {
    const axis = createLadderAxis(spacing, 9, 10)
    const points = [
      { label: 'Below the plot', difficulty: axis.rfAt(axis.bounds.min) - 1 },
      { label: 'LN anchor', difficulty: 10, type: 'ln' },
      { label: 'Above the plot', difficulty: axis.rfAt(axis.bounds.max) + 1 },
      { label: 'RF anchor', difficulty: 9 },
      { label: 'Bottom', difficulty: 0.1, type: 'ln' },
    ]
    for (const height of [500, PLOT]) {
      const rows = layoutReferencePoints(points, axis, height)
      assert.deepEqual(rows.map(row => row.point.label), ['LN anchor', 'RF anchor', 'Bottom'])
      const center = plotOffsetY(axis.project(9, 'rf'), height, axis.bounds)
      assert.equal(rows[0].y, center)
      assert.equal(rows[1].y, center + REFERENCE_LABEL_HEIGHT)
      const bottomY = plotOffsetY(axis.project(0.1, 'ln'), height, axis.bounds)
      assert.equal(rows[2].y, Math.min(bottomY, height - REFERENCE_LABEL_HEIGHT / 2))
    }
  }
})

test('reference labels > 20 chars wrap with multi-line collision spacing while <= 20 stay single line', () => {
  assert.equal('about MWC GF+4 LN???'.length, REFERENCE_WRAP_CHAR_LIMIT)
  assert.deepEqual(measureReferenceLabel('about MWC GF+4 LN???'), {
    wrapped: false,
    lines: 1,
    height: REFERENCE_LABEL_HEIGHT,
  })
  assert.deepEqual(measureReferenceLabel('Someday, Beyond the Horizon'), {
    wrapped: true,
    lines: 2,
    height: REFERENCE_WRAPPED_LINE_HEIGHT * 2,
  })

  const axis = createLadderAxis('rate', 10, 10, true)
  const rows = layoutReferencePoints(
    [
      { label: 'Someday, Beyond the Horizon', difficulty: 16.5 },
      { label: 'about MWC GF+4 RC???', difficulty: 16.5 },
    ],
    axis,
    1200,
  )
  assert.equal(rows.length, 2)
  assert.equal(rows[0].wrapped, true)
  assert.equal(rows[1].wrapped, false)
  // 2 行 (28px) 与 1 行 (16px) 的中心间距至少为 (28 + 16) / 2 = 22px，绝不互相重叠
  assert.ok(rows[1].y - rows[0].y >= (rows[0].height + rows[1].height) / 2 - 1e-9)
})

test('admin reference preview spans 1 to eta (17) and allows exact-Y overlap without pushing', () => {
  const axis = createLadderAxis('rate', 10, 10, true)
  const previewBounds = createReferencePreviewBounds(axis)
  assert.equal(previewBounds.min, axis.project(REFERENCE_PREVIEW_MIN_DAN, 'rf'))
  assert.equal(previewBounds.max, axis.project(REFERENCE_PREVIEW_MAX_DAN, 'rf'))

  const preview = layoutReferencePreviewPoints(
    [
      { label: 'Below 1', difficulty: 0.8 },
      { label: 'Exact A', difficulty: 10.2 },
      { label: 'Exact B', difficulty: 10.2 },
      { label: 'Someday, Beyond the Horizon', difficulty: 17 },
      { label: 'Above eta', difficulty: 17.5 },
    ],
    axis,
    640,
  )
  const byLabel = new Map(preview.map((row) => [row.point.label, row]))
  // 两个同难度参考点保持完全相同的真实 Y，不被防重叠推开
  assert.equal(byLabel.get('Exact A').y, byLabel.get('Exact B').y)
  assert.equal(byLabel.get('Exact A').outOfRange, null)
  // 17 (eta) 落在最顶部 y = 0，且长标题保留换行标记
  assert.equal(byLabel.get('Someday, Beyond the Horizon').y, 0)
  assert.equal(byLabel.get('Someday, Beyond the Horizon').wrapped, true)
  assert.equal(byLabel.get('Someday, Beyond the Horizon').outOfRange, null)
  // 低于 1 和高于 eta 贴边并标注 outOfRange
  assert.equal(byLabel.get('Below 1').y, 640)
  assert.equal(byLabel.get('Below 1').outOfRange, 'below')
  assert.equal(byLabel.get('Above eta').y, 0)
  assert.equal(byLabel.get('Above eta').outOfRange, 'above')
})

test('layout partitions: origin equals header 32px + overflow band 32px', () => {
  assert.equal(COLUMN_HEADER_HEIGHT, 32)
  assert.equal(OVERFLOW_BAND_HEIGHT, 32)
  assert.equal(ORIGIN_Y, 64)
})

test('yForDifficulty matches the shared linear mapping and the origin offset', () => {
  for (const d of [0.5, 4, 8.5, 12, 16.5]) {
    const expected = ORIGIN_Y + referenceDifficultyToY(d, PLOT, RANGE)
    assert.equal(yForDifficulty(d, PLOT, RANGE), expected)
  }
  // 上界落在原点,下界落在绘图区底。
  assert.equal(yForDifficulty(16.5, PLOT, RANGE), ORIGIN_Y)
  assert.equal(yForDifficulty(0.5, PLOT, RANGE), ORIGIN_Y + PLOT)
  assert.equal(plotOffsetY(16.5, PLOT, RANGE), 0)
})

test('in-range geometry: raw equals paint, no above/below', () => {
  const g = computeRangeGeometry(15, 8, PLOT, RANGE)
  assert.ok(g)
  assert.equal(g.above, false)
  assert.equal(g.below, false)
  assert.equal(g.rawTop, g.paintTop)
  assert.equal(g.rawBottom, g.paintBottom)
  assert.ok(g.paintBottom - g.paintTop >= 0)
})

test('exactly 16.5 is not overflow; 16.51 is', () => {
  const exact = computeRangeGeometry(16.5, 10, PLOT, RANGE)
  assert.ok(exact)
  assert.equal(exact.above, false)
  assert.equal(exact.rawTop, ORIGIN_Y)

  const over = computeRangeGeometry(16.51, 10, PLOT, RANGE)
  assert.ok(over)
  assert.equal(over.above, true)
  assert.ok(over.rawTop < ORIGIN_Y)
  assert.equal(over.paintTop, ORIGIN_Y)
})

test('max above the bound keeps the raw value and clips the paint area', () => {
  const g = computeRangeGeometry(17, 14, PLOT, RANGE)
  assert.ok(g)
  assert.equal(g.above, true)
  // 真实数值保留(不 clamp)。
  assert.equal(g.rawTop, ORIGIN_Y + referenceDifficultyToY(17, PLOT, RANGE))
  assert.ok(g.rawTop < ORIGIN_Y)
  // 绘制区裁到原点。
  assert.equal(g.paintTop, ORIGIN_Y)
  assert.ok(g.paintBottom > ORIGIN_Y)
})

test('a range entirely above the bound paints nothing (height 0) but stays marked', () => {
  const g = computeRangeGeometry(17.5, 17.2, PLOT, RANGE)
  assert.ok(g)
  assert.equal(g.above, true)
  assert.equal(g.paintTop, ORIGIN_Y)
  assert.equal(g.paintBottom, ORIGIN_Y)
  assert.equal(g.paintBottom - g.paintTop, 0)
})

test('below-bound ranges clip at the plot bottom and set the below flag', () => {
  const g = computeRangeGeometry(3, 0.3, PLOT, RANGE)
  assert.ok(g)
  assert.equal(g.below, true)
  assert.equal(g.paintBottom, ORIGIN_Y + PLOT)
  assert.ok(g.rawBottom > ORIGIN_Y + PLOT)
})

test('invalid (non-finite) input returns null instead of NaN', () => {
  assert.equal(computeRangeGeometry(NaN, 5, PLOT, RANGE), null)
  assert.equal(computeRangeGeometry(10, Infinity, PLOT, RANGE), null)
  assert.equal(computeRangeGeometry(10, 5, NaN, RANGE), null)
})

test('scalar geometry: in-range center is untouched', () => {
  const anchor = yForDifficulty(10, PLOT, RANGE)
  const s = computeScalarGeometry(anchor, 28, PLOT)
  assert.equal(s.paintTop, anchor - 14)
  assert.equal(s.paintBottom, anchor + 14)
  assert.equal(s.fullyOutside, false)
})

test('scalar geometry: a center slightly above the bound clips at the origin', () => {
  // 16.55 → 锚点在原点上方 10px,28px 的框下半截仍落在绘图区内(部分可见)。
  const anchor = yForDifficulty(16.55, PLOT, RANGE)
  assert.ok(anchor < ORIGIN_Y)
  const s = computeScalarGeometry(anchor, 28, PLOT)
  assert.equal(s.paintTop, ORIGIN_Y)
  assert.ok(s.paintBottom > ORIGIN_Y)
  assert.equal(s.fullyOutside, false)
})

test('scalar geometry: the CET TB weighted value 16.8667 is fully outside at default size', () => {
  // 现有 TB 算法 16.2 + (17.2-16.2)*2/3 = 16.8667(偏移 0)。
  // 锚点 y = 64 + (16.5-16.8667)/16*3200 ≈ -9.3,框底仍在原点上方 → 无普通框体,
  // 只渲染超界带按钮(与规格"完全在上界外时可以没有普通框体,但必须有边界按钮"一致)。
  const anchor = yForDifficulty(16.8667, PLOT, RANGE)
  assert.ok(anchor < ORIGIN_Y)
  const s = computeScalarGeometry(anchor, 28, PLOT)
  assert.equal(s.fullyOutside, true)
  assert.equal(s.paintTop, ORIGIN_Y)
  assert.equal(s.paintBottom, ORIGIN_Y)
})

test('scalar geometry: fully above the bound reports fullyOutside', () => {
  const anchor = yForDifficulty(17.2, PLOT, RANGE)
  const s = computeScalarGeometry(anchor, 28, PLOT)
  assert.ok(s.paintBottom <= ORIGIN_Y + 2)
  assert.equal(s.fullyOutside, true)
})

test('scalar geometry: a center exactly at the boundary keeps a clickable area', () => {
  const anchor = yForDifficulty(16.5, PLOT, RANGE)
  const s = computeScalarGeometry(anchor, 28, PLOT)
  assert.equal(s.paintTop, ORIGIN_Y)
  assert.equal(s.fullyOutside, false)
  assert.ok(s.paintBottom - s.paintTop >= 14)
})

// ---------- 键型筛选收敛（切 RC/LN/HB/TB 时框高要跟着变）----------

const maps = [
  { type: 'RC', difficulty: 12 },
  { type: 'RC', difficulty: 14 },
  { type: 'LN', difficulty: 9 },
  { type: 'TB', difficulty: 11 },
]

test('筛选收敛：不筛选时原样返回（连数组都不换）', () => {
  assert.equal(scopeToFilter(maps, null), maps)
})

test('筛选收敛：有该大类的图时只返回它们（框高/标题高度据此计算）', () => {
  assert.deepEqual(scopeToFilter(maps, 'RC'), [maps[0], maps[1]])
  assert.deepEqual(scopeToFilter(maps, 'LN'), [maps[2]])
  assert.deepEqual(scopeToFilter(maps, 'TB'), [maps[3]])
})

test('筛选收敛：该轮没有这个大类时原样返回整轮（该轮本就会 dimmed，别让列的高度乱跳）', () => {
  assert.equal(scopeToFilter(maps, 'HB'), maps, '没有 HB 的轮次保留整轮区间')
  assert.equal(scopeToFilter([], 'RC').length, 0, '空列表不能炸')
})

test('筛选收敛：不修改入参', () => {
  const snapshot = maps.map((m) => m.type).join(',')
  scopeToFilter(maps, 'RC')
  assert.equal(maps.map((m) => m.type).join(','), snapshot)
})
