import type { LadderAxis } from './ladderAxis.ts'
import { plotOffsetY } from './ladderGeometry.ts'
import type { ReferencePoint } from './types.ts'

export const REFERENCE_LABEL_HEIGHT = 16

export function layoutReferencePoints(points: readonly ReferencePoint[], axis: LadderAxis, height: number) {
  const { bounds } = axis
  const rows = points.flatMap(point => {
    const position = axis.project(point.difficulty, point.type === 'ln' ? 'ln' : 'rf')
    if (!Number.isFinite(position) || position < bounds.min || position > bounds.max) return []
    return [{ point, y: plotOffsetY(position, height, bounds) }]
  }).sort((a, b) => a.y - b.y)

  const halfLabel = REFERENCE_LABEL_HEIGHT / 2
  const lastCenter = height - halfLabel
  const gap = Math.min(REFERENCE_LABEL_HEIGHT, (lastCenter - halfLabel) / Math.max(1, rows.length - 1))
  let previousY = halfLabel - gap
  for (const row of rows) {
    row.y = Math.max(row.y, previousY + gap)
    previousY = row.y
  }
  let nextY = lastCenter + gap
  for (let i = rows.length - 1; i >= 0; i--) {
    rows[i].y = Math.min(rows[i].y, nextY - gap)
    nextY = rows[i].y
  }
  return rows
}
