import assert from 'node:assert/strict'
import test from 'node:test'

import { createLadderAxis } from '../src/lib/ladderAxis.ts'
import { computeTournamentSortMetric, sortTournamentsForLadder } from '../src/lib/ladderSort.ts'
import { computeRoundStacking, pickRoundAtColumnY } from '../src/lib/roundStacking.ts'

function makeTournament(id, rounds) {
  return {
    id,
    name: id,
    abbreviation: id,
    rounds,
  }
}

test('sort ignores zero-difficulty unrated maps and falls back to stored round averages', () => {
  const axis = createLadderAxis('rate', 10, 10, false)
  // 模拟 TTI：大部分图未填难度(0)，仅几张填了高难 12.5
  const partialHigh = makeTournament('TTI', [
    {
      id: 'r1', name: 'GF', abbreviation: 'GF', order: 1,
      difficulty: { min: 0, max: 0, average: 0 },
      maps: [
        { slot: 'RC1', type: 'RC', difficulty: 12.5 },
        { slot: 'RC2', type: 'RC', difficulty: 0 },
        { slot: 'RC3', type: 'RC', difficulty: 0 },
        { slot: 'RC4', type: 'RC', difficulty: 0 },
      ],
    },
  ])
  // 模拟仅填整轮平均的比赛
  const storedOnly = makeTournament('STORED', [
    {
      id: 'r1', name: 'F', abbreviation: 'F', order: 1,
      difficulty: { min: 9, max: 11, average: 10 },
      maps: [{ slot: 'RC1', type: 'RC', difficulty: 0 }],
    },
  ])
  // 常规低难比赛
  const lowRated = makeTournament('LOW', [
    {
      id: 'r1', name: 'QF', abbreviation: 'QF', order: 1,
      difficulty: { min: 4, max: 6, average: 5 },
      maps: [{ slot: 'RC1', type: 'RC', difficulty: 5 }],
    },
  ])
  // 完全无难度数据的比赛
  const unrated = makeTournament('EMPTY', [
    {
      id: 'r1', name: 'QF', abbreviation: 'QF', order: 1,
      difficulty: { min: 0, max: 0, average: 0 },
      maps: [{ slot: 'RC1', type: 'RC', difficulty: 0 }],
    },
  ])

  const opts = { activeFilter: null, hideQualifiers: false, roundFilter: null, axis }

  const desc = sortTournamentsForLadder([lowRated, unrated, storedOnly, partialHigh], { ...opts, sortMode: 'difficulty-desc' })
  assert.deepEqual(desc.map(t => t.id), ['TTI', 'STORED', 'LOW', 'EMPTY'])

  const asc = sortTournamentsForLadder([partialHigh, unrated, storedOnly, lowRated], { ...opts, sortMode: 'difficulty-asc' })
  // 升序时无难度数据的比赛仍然沉底，不污染最左端
  assert.deepEqual(asc.map(t => t.id), ['LOW', 'STORED', 'TTI', 'EMPTY'])
})

test('sort respects activeFilter, hideQualifiers, and max-desc ceiling sorting', () => {
  const axis = createLadderAxis('rate', 10, 10, false)
  const highCeilingWide = makeTournament('WIDE', [
    {
      id: 'q', name: 'Qual', abbreviation: 'Qual', order: 0, isQualifier: true,
      difficulty: { min: 3, max: 5, average: 4 },
      maps: [{ slot: 'RC1', type: 'RC', difficulty: 4 }],
    },
    {
      id: 'gf', name: 'GF', abbreviation: 'GF', order: 1,
      difficulty: { min: 13, max: 14, average: 13.5 },
      maps: [{ slot: 'RC1', type: 'RC', difficulty: 14 }],
    },
  ])
  const steadyMid = makeTournament('MID', [
    {
      id: 'gf', name: 'GF', abbreviation: 'GF', order: 1,
      difficulty: { min: 10, max: 11, average: 10.5 },
      maps: [{ slot: 'RC1', type: 'RC', difficulty: 11 }],
    },
  ])

  const maxDesc = sortTournamentsForLadder([steadyMid, highCeilingWide], {
    sortMode: 'difficulty-max-desc',
    activeFilter: null,
    hideQualifiers: false,
    roundFilter: null,
    axis,
  })
  assert.deepEqual(maxDesc.map(t => t.id), ['WIDE', 'MID'])

  // 隐藏资格赛后，WIDE 均值只算 GF(14)，反超 MID(11)
  const noQualDesc = sortTournamentsForLadder([steadyMid, highCeilingWide], {
    sortMode: 'difficulty-desc',
    activeFilter: null,
    hideQualifiers: true,
    roundFilter: null,
    axis,
  })
  assert.deepEqual(noQualDesc.map(t => t.id), ['WIDE', 'MID'])

  // 切到 LN 筛选时，纯 RC 比赛无指标返回 null
  assert.equal(
    computeTournamentSortMetric(steadyMid, { activeFilter: 'LN', hideQualifiers: false, roundFilter: null, axis }),
    null,
  )

  // 切到 TB 筛选时，按 TB 谱面本身（含双值 1:2 加权）排序，而不是退回非 TB 的整轮平均
  const tbHigh = makeTournament('TB_HIGH', [{
    id: 'gf', name: 'GF', abbreviation: 'GF', order: 1,
    difficulty: { min: 6, max: 7, average: 6.5 },
    maps: [
      { slot: 'RC1', type: 'RC', difficulty: 6.5 },
      { slot: 'TB', type: 'TB', difficulty: 13, difficultyLn: 14 },
    ],
  }])
  const tbLow = makeTournament('TB_LOW', [{
    id: 'gf', name: 'GF', abbreviation: 'GF', order: 1,
    difficulty: { min: 11, max: 12, average: 11.5 },
    maps: [
      { slot: 'RC1', type: 'RC', difficulty: 11.5 },
      { slot: 'TB', type: 'TB', difficulty: 9 },
    ],
  }])
  const tbSorted = sortTournamentsForLadder([tbLow, tbHigh], {
    sortMode: 'difficulty-desc',
    activeFilter: 'TB',
    hideQualifiers: false,
    roundFilter: null,
    axis,
  })
  assert.deepEqual(tbSorted.map((t) => t.id), ['TB_HIGH', 'TB_LOW'])
})

test('sort keeps excluded EX/AC in min/max bounds while excluding them from avg, and supports EX filter', () => {
  const axis = createLadderAxis('linear', 10, 10, false)
  const withEx = makeTournament('WITH_EX', [{
    id: 'gf', name: 'GF', abbreviation: 'GF', order: 1,
    difficulty: { min: 10, max: 12, average: 11 },
    maps: [
      { slot: 'RC1', type: 'RC', realType: 'SS', difficulty: 10 },
      { slot: 'RC2', type: 'RC', realType: 'JS', difficulty: 12 },
      { slot: 'AC1', type: 'RC', realType: 'SS', difficulty: 8, excludeFromDifficulty: true },
      { slot: 'EX1', type: 'RC', realType: 'JS', difficulty: 16, excludeFromDifficulty: true },
    ],
  }])
  const higherEx = makeTournament('HIGHER_EX', [{
    id: 'gf', name: 'GF', abbreviation: 'GF', order: 1,
    difficulty: { min: 9, max: 9, average: 9 },
    maps: [
      { slot: 'RC1', type: 'RC', realType: 'SS', difficulty: 9 },
      { slot: 'LNX', type: 'LN', realType: 'RE', difficulty: 18, excludeFromDifficulty: true },
    ],
  }])
  const noEx = makeTournament('NO_EX', [{
    id: 'gf', name: 'GF', abbreviation: 'GF', order: 1,
    difficulty: { min: 13, max: 13, average: 13 },
    maps: [{ slot: 'RC1', type: 'RC', realType: 'SS', difficulty: 13 }],
  }])

  // 默认口径：min/max 含 AC/EX（与框高一致），avg 只算可统计谱面（10/12 → 11）
  const metric = computeTournamentSortMetric(withEx, { activeFilter: null, hideQualifiers: false, roundFilter: null, axis })
  assert.deepEqual(metric, { min: 8, max: 16, mid: 12, avg: 11 })

  // EX 筛选：仅按 EX 谱面排序，无 EX 比赛沉底
  assert.equal(
    computeTournamentSortMetric(noEx, { activeFilter: 'EX', hideQualifiers: false, roundFilter: null, axis }),
    null,
  )
  const exSorted = sortTournamentsForLadder([noEx, withEx, higherEx], {
    sortMode: 'difficulty-desc',
    activeFilter: 'EX',
    hideQualifiers: false,
    roundFilter: null,
    axis,
  })
  assert.deepEqual(exSorted.map((t) => t.id), ['HIGHER_EX', 'WITH_EX', 'NO_EX'])
})

test('round stacking separates close labels symmetrically and nearest-label hit splits midpoint evenly', () => {
  const placed = computeRoundStacking(
    [
      { key: 'qual', top: 100, bottom: 500, desiredLabelY: 300, order: 0, dimmed: false },
      { key: 'ro16', top: 200, bottom: 320, desiredLabelY: 300, order: 1, dimmed: false },
      { key: 'qf', top: 220, bottom: 310, desiredLabelY: 300, order: 2, dimmed: false },
    ],
    { minY: 80, maxY: 600 },
  )

  const qual = placed.get('qual')
  const ro16 = placed.get('ro16')
  const qf = placed.get('qf')

  // 窄跨度 zIndex 严格高于宽跨度
  assert.ok(qual.zIndex < ro16.zIndex)
  assert.ok(ro16.zIndex < qf.zIndex)

  // 三个原本撞在 Y=300 的文字围绕重心对称推开，间距至少 18px
  const ys = [qual.labelY, ro16.labelY, qf.labelY].sort((a, b) => a - b)
  assert.ok(ys[1] - ys[0] >= 18)
  assert.ok(ys[2] - ys[1] >= 18)
  assert.equal(ys[1], 300)

  // 就近文字行命中：Qual 包住 RO16 与 QF，鼠标靠近谁的文字行就命中谁，两轮之间按中点均分
  const candidates = [
    { key: 'qual', top: 100, bottom: 500, labelY: 200, order: 0 },
    { key: 'ro16', top: 180, bottom: 280, labelY: 240, order: 1 },
    { key: 'ro32', top: 320, bottom: 420, labelY: 370, order: 2 },
  ]
  // 中点 (200+240)/2 = 220：上方归 qual，下方归 ro16
  assert.equal(pickRoundAtColumnY(candidates, 210)?.key, 'qual')
  assert.equal(pickRoundAtColumnY(candidates, 230)?.key, 'ro16')
  // 离开 ro16 后回到只有 qual 覆盖的区域
  assert.equal(pickRoundAtColumnY(candidates, 295)?.key, 'qual')
  // 靠近 ro32 文字行命中 ro32（即使被 qual 完全包住）
  assert.equal(pickRoundAtColumnY(candidates, 360)?.key, 'ro32')
  // 空白区域不命中
  assert.equal(pickRoundAtColumnY(candidates, 50), null)

  // 极端情况：两轮文字位置完全相同，按公共重叠区间等分为两段横带
  const tied = [
    { key: 'a', top: 200, bottom: 260, labelY: 230, order: 0 },
    { key: 'b', top: 200, bottom: 260, labelY: 230, order: 1 },
  ]
  assert.equal(pickRoundAtColumnY(tied, 210)?.key, 'a')
  assert.equal(pickRoundAtColumnY(tied, 250)?.key, 'b')
})
