import type { LadderAxis } from './ladderAxis.ts'
import { plotOffsetY, type Bounds } from './ladderGeometry.ts'
import type { ReferencePoint } from './types.ts'

export const REFERENCE_LABEL_HEIGHT = 16
/** 超过该字符数（目前最长单行 `about MWC GF+4 LN???` 为 20 字符）时允许自动换行。 */
export const REFERENCE_WRAP_CHAR_LIMIT = 20
export const REFERENCE_WRAPPED_LINE_HEIGHT = 14
export const REFERENCE_PREVIEW_MIN_DAN = 1
export const REFERENCE_PREVIEW_MAX_DAN = 17

export interface ReferenceLabelMetrics {
  wrapped: boolean
  lines: number
  height: number
}

export interface PositionedReferencePoint {
  point: ReferencePoint
  y: number
  height: number
  wrapped: boolean
  lines: number
}

export interface PreviewReferencePoint {
  point: ReferencePoint
  y: number
  height: number
  wrapped: boolean
  lines: number
  outOfRange: 'below' | 'above' | null
}

export function measureReferenceLabel(label: string): ReferenceLabelMetrics {
  const len = label.trim().length
  if (len <= REFERENCE_WRAP_CHAR_LIMIT) {
    return { wrapped: false, lines: 1, height: REFERENCE_LABEL_HEIGHT }
  }
  const lines = Math.min(3, Math.ceil(len / REFERENCE_WRAP_CHAR_LIMIT))
  return { wrapped: true, lines, height: lines * REFERENCE_WRAPPED_LINE_HEIGHT }
}

export function layoutReferencePoints(
  points: readonly ReferencePoint[],
  axis: LadderAxis,
  height: number,
): PositionedReferencePoint[] {
  const { bounds } = axis
  const rows: PositionedReferencePoint[] = points.flatMap(point => {
    const position = axis.project(point.difficulty, point.type === 'ln' ? 'ln' : 'rf')
    if (!Number.isFinite(position) || position < bounds.min || position > bounds.max) return []
    const metrics = measureReferenceLabel(point.label)
    return [{ point, y: plotOffsetY(position, height, bounds), ...metrics }]
  }).sort((a, b) => a.y - b.y)

  if (rows.length === 0) return rows

  const totalHeight = rows.reduce((sum, row) => sum + row.height, 0)
  const scale = totalHeight > height && totalHeight > 0 ? height / totalHeight : 1

  rows[0].y = Math.max(rows[0].y, (rows[0].height * scale) / 2)
  for (let i = 1; i < rows.length; i++) {
    const minDist = ((rows[i - 1].height + rows[i].height) * scale) / 2
    rows[i].y = Math.max(rows[i].y, rows[i - 1].y + minDist)
  }

  const last = rows.length - 1
  rows[last].y = Math.min(rows[last].y, height - (rows[last].height * scale) / 2)
  for (let i = last - 1; i >= 0; i--) {
    const minDist = ((rows[i + 1].height + rows[i].height) * scale) / 2
    rows[i].y = Math.min(rows[i].y, rows[i + 1].y - minDist)
  }
  return rows
}

/** 后台参考点预览专用边界：固定 1 到 η（RF 17），保留当前轴的压缩曲线。 */
export function createReferencePreviewBounds(axis: LadderAxis): Bounds {
  return {
    min: axis.project(REFERENCE_PREVIEW_MIN_DAN, 'rf'),
    max: axis.project(REFERENCE_PREVIEW_MAX_DAN, 'rf'),
    compression: axis.bounds.compression,
  }
}

/**
 * 后台参考点预览布局：严格按 1–η 真实投影坐标落位、不做防重叠推开（允许重叠），
 * 超出 1–η 的点贴边并标注 outOfRange，方便直观核对各参考点的真实间距。
 */
export function layoutReferencePreviewPoints(
  points: readonly ReferencePoint[],
  axis: LadderAxis,
  height: number,
): PreviewReferencePoint[] {
  const previewBounds = createReferencePreviewBounds(axis)
  return points.flatMap(point => {
    const position = axis.project(point.difficulty, point.type === 'ln' ? 'ln' : 'rf')
    if (!Number.isFinite(position)) return []
    const outOfRange: 'below' | 'above' | null =
      position < previewBounds.min ? 'below' : position > previewBounds.max ? 'above' : null
    const clamped = Math.min(previewBounds.max, Math.max(previewBounds.min, position))
    const metrics = measureReferenceLabel(point.label)
    return [{ point, y: plotOffsetY(clamped, height, previewBounds), outOfRange, ...metrics }]
  }).sort((a, b) => a.y - b.y)
}
