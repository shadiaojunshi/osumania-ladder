export interface RoundStackInput {
  key: string
  top: number
  bottom: number
  desiredLabelY: number
  order: number
  dimmed: boolean
}

export interface RoundStackPlacement {
  key: string
  zIndex: number
  labelY: number
}

export interface RoundHitCandidate {
  key: string
  top: number
  bottom: number
  labelY: number
  order: number
}

const LABEL_MIN_GAP_PX = 18

/**
 * 「每轮图池」的纯布局与文字防重叠计算（绝不改变任何框体的纵向或横向坐标）：
 * 1. 窄跨度自然排在宽跨度之上（zIndex 更大），同跨度让靠后的轮次在上；
 * 2. 若两轮文字原位过于接近（< 18px），只对文字层做轻微纵向错开（优先对称微调），
 *    保证两行纯文字互不糊在一起，同时不加灰底、不裁断自动换行。
 */
export function computeRoundStacking(
  items: readonly RoundStackInput[],
  bounds?: { minY: number; maxY: number },
): Map<string, RoundStackPlacement> {
  const result = new Map<string, RoundStackPlacement>()
  if (items.length === 0) return result

  // 1. 宽跨度在前（低 zIndex），窄跨度在后（高 zIndex）；跨度相近时靠后的轮次在上。
  const bySpan = [...items].sort((a, b) => {
    const spanA = a.bottom - a.top
    const spanB = b.bottom - b.top
    if (Math.abs(spanB - spanA) > 1) return spanB - spanA
    return a.order - b.order
  })

  const zIndexByKey = new Map<string, number>()
  bySpan.forEach((item, idx) => {
    zIndexByKey.set(item.key, idx + 1)
  })

  // 2. 仅对非置灰项做文字层防重叠；重叠组绕重心对称展开，避免单向越推越远。
  const active = items
    .filter((item) => !item.dimmed)
    .sort((a, b) => {
      if (a.desiredLabelY !== b.desiredLabelY) return a.desiredLabelY - b.desiredLabelY
      if (a.top !== b.top) return a.top - b.top
      return a.order - b.order
    })

  // Pool-Adjacent-Violators 式分组对称推开：把互相撞在一起的连续标签作为一个簇，
  // 按等距 LABEL_MIN_GAP_PX 围绕簇原始重心对称排开，再迭代合并新产生的碰撞。
  type Cluster = { indices: number[]; sumDesired: number; top: number; bottom: number }
  const clusters: Cluster[] = []
  for (let i = 0; i < active.length; i++) {
    const y = active[i].desiredLabelY
    let curr: Cluster = { indices: [i], sumDesired: y, top: y, bottom: y }
    while (clusters.length > 0 && clusters[clusters.length - 1].bottom + LABEL_MIN_GAP_PX > curr.top) {
      const prev = clusters.pop()!
      const mergedIndices = [...prev.indices, ...curr.indices]
      const sumDesired = prev.sumDesired + curr.sumDesired
      const center = sumDesired / mergedIndices.length
      const halfSpan = ((mergedIndices.length - 1) * LABEL_MIN_GAP_PX) / 2
      curr = {
        indices: mergedIndices,
        sumDesired,
        top: center - halfSpan,
        bottom: center + halfSpan,
      }
    }
    clusters.push(curr)
  }

  const ys = new Array<number>(active.length)
  for (const c of clusters) {
    c.indices.forEach((itemIdx, offset) => {
      ys[itemIdx] = c.top + offset * LABEL_MIN_GAP_PX
    })
  }

  // 夹紧到安全视域区间
  if (bounds && ys.length > 0) {
    for (let i = 0; i < ys.length; i++) {
      if (ys[i] < bounds.minY) ys[i] = bounds.minY
      if (i > 0 && ys[i] < ys[i - 1] + LABEL_MIN_GAP_PX) ys[i] = ys[i - 1] + LABEL_MIN_GAP_PX
    }
    if (ys[ys.length - 1] > bounds.maxY) {
      ys[ys.length - 1] = bounds.maxY
      for (let i = ys.length - 2; i >= 0; i--) {
        if (ys[i] > ys[i + 1] - LABEL_MIN_GAP_PX) ys[i] = ys[i + 1] - LABEL_MIN_GAP_PX
      }
    }
    for (let i = 0; i < ys.length; i++) {
      ys[i] = Math.max(bounds.minY, Math.min(bounds.maxY, ys[i]))
    }
  }

  const labelYByKey = new Map<string, number>()
  active.forEach((item, idx) => {
    labelYByKey.set(item.key, ys[idx])
  })

  for (const item of items) {
    result.set(item.key, {
      key: item.key,
      zIndex: zIndexByKey.get(item.key) ?? 1,
      labelY: labelYByKey.get(item.key) ?? item.desiredLabelY,
    })
  }

  return result
}

/**
 * 按鼠标在当前列中的纵向坐标 pointerY 决定命中的轮次（用于悬停预览与点击打开详情）：
 * 1. 先找出所有真实框体覆盖 pointerY 的可见轮次；
 * 2. 若仅一轮覆盖，直接命中；
 * 3. 若多轮重叠/嵌套（如宽跨度 Qual 包住 RO16 / QF）：
 *    按各候选轮次文字位置 labelY 与 pointerY 的距离取最近者 ——
 *    数学上等价于在相邻两轮文字行之间以中点均分悬停区间；
 * 4. 若极端情况下多轮文字位置完全重合，则把它们的公共重叠区间等分为 N 条横带，
 *    保证每一轮都 100% 可悬停、可点击。
 */
export function pickRoundAtColumnY(
  candidates: readonly RoundHitCandidate[],
  pointerY: number,
): RoundHitCandidate | null {
  const covering = candidates.filter((c) => pointerY >= c.top && pointerY <= c.bottom)
  if (covering.length === 0) return null
  if (covering.length === 1) return covering[0]

  let minDist = Infinity
  for (const c of covering) {
    const d = Math.abs(pointerY - c.labelY)
    if (d < minDist) minDist = d
  }

  const nearest = covering.filter((c) => Math.abs(Math.abs(pointerY - c.labelY) - minDist) <= 0.5)
  if (nearest.length === 1) return nearest[0]

  // 检查是否属于「文字位置本身完全重合」
  const minLabel = Math.min(...nearest.map((c) => c.labelY))
  const maxLabel = Math.max(...nearest.map((c) => c.labelY))
  if (maxLabel - minLabel <= 0.5) {
    const ordered = [...nearest].sort((a, b) => {
      const spanA = a.bottom - a.top
      const spanB = b.bottom - b.top
      if (Math.abs(spanA - spanB) > 1) return spanA - spanB
      return a.order - b.order
    })
    const sharedTop = Math.max(...ordered.map((c) => c.top))
    const sharedBottom = Math.min(...ordered.map((c) => c.bottom))
    const span = sharedBottom - sharedTop
    if (span <= 0) return ordered[0]
    const ratio = Math.max(0, Math.min(0.999999, (pointerY - sharedTop) / span))
    return ordered[Math.floor(ratio * ordered.length)]
  }

  // 恰好落在两轮文字正中点时，优先窄跨度 / 较晚轮次。
  return [...nearest].sort((a, b) => {
    const spanA = a.bottom - a.top
    const spanB = b.bottom - b.top
    if (Math.abs(spanA - spanB) > 1) return spanA - spanB
    return b.order - a.order
  })[0]
}
