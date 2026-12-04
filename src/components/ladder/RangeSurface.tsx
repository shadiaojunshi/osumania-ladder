import { getDifficultyColor, getGradientForRange } from '@/lib/difficulty'
import { computeRangeSurface, ORIGIN_Y, OVERFLOW_BAND_HEIGHT, plotOffsetY, type RangeGeometry } from '@/lib/ladderGeometry'
import type { LadderAxis } from '@/lib/ladderAxis'
import reformDanData from '@data/scales/reform-dan.json'

export function ladderRangeGradient(axis: LadderAxis) {
  const { min, max } = axis.bounds
  if (axis.spacing === 'linear') return getGradientForRange(axis.bounds)
  const stops = reformDanData.levels.flatMap(level => {
    const pos = axis.project(level.numericValue, 'rf')
    return pos > min && pos < max ? [`${level.color} ${plotOffsetY(pos, 100, axis.bounds)}%`] : []
  })
  return `linear-gradient(to bottom, ${getDifficultyColor(axis.rfAt(max))} 0%, ${stops.join(', ')}, ${getDifficultyColor(axis.rfAt(min))} 100%)`
}

export function rangeSurface(geometry: RangeGeometry, plotHeight: number, minDifficulty: number, axis: LadderAxis, gradient: string) {
  const surface = computeRangeSurface(geometry)
  return {
    visible: surface.visible,
    className: `${geometry.above ? 'overflow-range' : ''} ${geometry.below ? 'overflow-cropped-bottom' : ''}`,
    style: {
      top: surface.top,
      height: surface.height,
      paddingTop: geometry.above && surface.bodyVisible ? OVERFLOW_BAND_HEIGHT : undefined,
      backgroundColor: getDifficultyColor(axis.rfAt(geometry.above ? axis.bounds.max : minDifficulty)),
      backgroundImage: gradient,
      backgroundSize: `100% ${plotHeight}px`,
      backgroundPosition: `0 ${ORIGIN_Y - surface.top}px`,
      backgroundRepeat: 'no-repeat',
    },
  }
}

export function RangeDecoration({ above, below }: { above: boolean; below: boolean }) {
  return <>
    {above && <span aria-hidden className="overflow-range-heat" />}
    {below && <span aria-hidden className="overflow-edge-bottom" />}
  </>
}
