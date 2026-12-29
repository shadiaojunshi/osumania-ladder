'use client'

import type { Round, Tournament } from '@/lib/types'
import { useViewStore } from '@/stores/viewStore'
import { useT } from '@/lib/i18n'
import { countableMaps, isExMap } from '@/lib/difficultyCount'
import { getDifficultyColor } from '@/lib/difficulty'
import { buildDifficultyLabel, type DanLevel, type DanLevels } from '@/lib/danLabels'
import reformDanData from '@data/scales/reform-dan.json'
import lnDanData from '@data/scales/ln-dan.json'

const rfLevels = reformDanData.levels as DanLevel[]
const lnLevels = lnDanData.levels as DanLevel[]
const dans: DanLevels = { rf: rfLevels, ln: lnLevels }

function isSafeHttpUrl(url: string | undefined): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim())
}

export function HoverCard({
  round,
  tournament,
  hoveredType,
  hoveredSlot,
  x,
  y,
  onMouseEnter,
  onMouseLeave,
  onOpenDetail,
}: {
  round: Round
  tournament: Tournament
  hoveredType?: string
  hoveredSlot?: string
  x: number
  y: number
  onMouseEnter: () => void
  onMouseLeave: () => void
  onOpenDetail: (trigger?: HTMLElement | null) => void
}) {
  const { activeFilter } = useViewStore()
  const t = useT()
  const diffLabel = buildDifficultyLabel(round, { activeFilter, type: hoveredType, slot: hoveredSlot }, dans)

  const cardX = typeof window !== 'undefined' ? Math.max(8, Math.min(x + 12, window.innerWidth - 304)) : x + 12
  const cardY = typeof window !== 'undefined' ? Math.max(8, Math.min(y + 12, window.innerHeight - 260)) : y + 12

  const isExScope = hoveredType === 'EX' || (!hoveredType && activeFilter === 'EX')
  const typeMaps = isExScope
    ? round.maps.filter(isExMap)
    : countableMaps(round.maps).filter((m) => {
        if (hoveredType) {
          if (isExMap(m) || m.type !== hoveredType) return false
          return hoveredSlot ? (m.slot || m.type) === hoveredSlot : true
        }
        if (activeFilter) {
          return !isExMap(m) && (m.type === activeFilter || m.realType === activeFilter)
        }
        return m.type !== 'TB'
      })
  let minDiff: number, maxDiff: number
  const ratedVals = typeMaps.map((m) => m.difficultyLn || m.difficulty).filter((d) => d > 0)
  if (ratedVals.length > 0) {
    minDiff = Math.min(...ratedVals)
    maxDiff = Math.max(...ratedVals)
  } else if (!hoveredType && !activeFilter) {
    minDiff = round.difficulty.min
    maxDiff = round.difficulty.max
  } else {
    minDiff = 0
    maxDiff = 0
  }

  const topColor = getDifficultyColor(maxDiff || 10)
  const botColor = getDifficultyColor(minDiff || 8)

  return (
    <div
      data-ladder-hover-card
      className="fixed z-50 w-72 max-w-[calc(100vw-16px)] overflow-auto rounded-xl border border-slate-200/90 bg-white/96 shadow-[0_14px_34px_rgba(15,23,42,0.16)] backdrop-blur-xl dark:border-white/10 dark:bg-[#191f2e]/96 dark:shadow-[0_18px_42px_rgba(0,0,0,0.48)]"
      style={{ left: cardX, top: cardY, maxHeight: `calc(100vh - ${cardY + 8}px)` }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="h-1 w-full" style={{ background: `linear-gradient(90deg, ${topColor}, ${botColor})` }} />
      <div className="p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
              {tournament.abbreviation} {round.abbreviation}{hoveredType ? ` · ${hoveredType}` : ''}
            </div>
            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">{round.name}</div>
          </div>
          <button
            type="button"
            onClick={(e) => onOpenDetail(e.currentTarget)}
            className="shrink-0 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-500/20 dark:text-indigo-200 dark:hover:bg-indigo-500/30"
          >
            {t('hover.detail')}
          </button>
        </div>

        {diffLabel && (
          <div className="mt-2.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:bg-white/[0.05] dark:text-slate-200">
            {diffLabel}
          </div>
        )}

        {(isSafeHttpUrl(tournament.forumUrl) || isSafeHttpUrl(tournament.wikiUrl) || isSafeHttpUrl(tournament.sheetUrl)) && (
          <div className="mt-2.5 flex flex-wrap gap-3 text-xs">
            {isSafeHttpUrl(tournament.forumUrl) && (
              <a
                href={tournament.forumUrl.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-600 hover:underline dark:text-indigo-300"
              >
                {t('hover.forum')}
              </a>
            )}
            {isSafeHttpUrl(tournament.wikiUrl) && (
              <a
                href={tournament.wikiUrl.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-600 hover:underline dark:text-indigo-300"
              >
                {t('hover.wiki')}
              </a>
            )}
            {isSafeHttpUrl(tournament.sheetUrl) && (
              <a
                href={tournament.sheetUrl.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-600 hover:underline dark:text-indigo-300"
              >
                {t('hover.sheet')}
              </a>
            )}
          </div>
        )}

        <div className="mt-2.5 border-t border-slate-100 pt-2 font-mono text-[11px] text-slate-400 tabular-nums dark:border-white/[0.07] dark:text-slate-500">
          {t('hover.summary', { count: typeMaps.length, min: minDiff.toFixed(1), max: maxDiff.toFixed(1) })}
        </div>
      </div>
    </div>
  )
}
