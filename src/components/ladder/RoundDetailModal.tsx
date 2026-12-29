'use client'

// 轮次图池详情弹窗:框体左键 / 悬浮卡"详细信息" / 搜索结果共用同一详情入口。
// 每张图按槽位排列(RC1 / RC2 / LN1 / TB ...),有 BID 的链到 osu! 谱面页。
// 纯静态数据渲染,零请求 —— 不会碰 Cloudflare 免费额度。

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import type { AnimationEvent as ReactAnimationEvent } from 'react'
import {
  FloatingFocusManager,
  FloatingNode,
  FloatingOverlay,
  FloatingPortal,
  FloatingTree,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useInteractions,
} from '@floating-ui/react'
import type { BeatmapMeta, Round, Tournament } from '@/lib/types'
import { useT } from '@/lib/i18n'
import { getDifficultyColor } from '@/lib/difficulty'
import { getPatternFamilyTheme } from '@/lib/patternTheme'
import { ManiaChartButton } from '@/components/chart/ManiaChartButton'
import { ExternalLinkIcon, XIcon } from '@/components/ui/Icons'
import { normalizeRealType, isPendingRealType } from '@/lib/realType'
import { REAL_TYPES } from '@/lib/realTypeCatalog'
import { isUsableBeatmapId } from '@/lib/beatmapIds'
import { parseMapNameParts, resolveMapperCredit, type MapperCreditsConfig } from '@/lib/mapperCredits'
import mapperCreditsData from '@data/mapper-credits.json'

const mapperCredits = mapperCreditsData as MapperCreditsConfig

const realTypeNames = new Map(Object.values(REAL_TYPES).flat().map(({ id, name }) => [id, name]))

const TYPE_ORDER: Record<string, number> = { RC: 0, SV: 1, HB: 2, LN: 3, TB: 9 }
function slotSortKey(slot: string, type: string): number {
  const typeKey = TYPE_ORDER[type] ?? 5
  const num = parseInt(slot.replace(/^.*?(\d+)$/, '$1'), 10)
  return typeKey * 1000 + (Number.isFinite(num) ? num : 99)
}

const EXIT_ANIMATION_NAMES = new Set(['ladder-fade-out', 'ladder-dismiss'])

export function RoundDetailModal(props: {
  round: Round
  tournament: Tournament
  onClose: () => void
}) {
  return (
    <FloatingTree>
      <RoundDetailModalInner {...props} />
    </FloatingTree>
  )
}

function RoundDetailModalInner({
  round,
  tournament,
  onClose,
}: {
  round: Round
  tournament: Tournament
  onClose: () => void
}) {
  const t = useT()
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const titleId = useId()

  const requestClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onClose()
      return
    }
    setClosing(true)
    fallbackTimerRef.current = setTimeout(onClose, 200)
  }, [onClose])

  const handleAnimationEnd = useCallback((e: ReactAnimationEvent<HTMLDivElement>) => {
    if (!closingRef.current || !EXIT_ANIMATION_NAMES.has(e.animationName)) return
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current)
      fallbackTimerRef.current = null
    }
    onClose()
  }, [onClose])

  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current)
    }
  }, [])

  const nodeId = useFloatingNodeId()
  const { refs, context } = useFloating({
    nodeId,
    open: true,
    onOpenChange: (open) => {
      if (!open) requestClose()
    },
  })
  const dismiss = useDismiss(context, {
    escapeKey: true,
    outsidePress: true,
    outsidePressEvent: 'mousedown',
  })
  const { getFloatingProps } = useInteractions([dismiss])

  const sortedMaps = useMemo(
    () =>
      [...round.maps].sort((a, b) => {
        const ka = slotSortKey(a.slot, a.type)
        const kb = slotSortKey(b.slot, b.type)
        return ka !== kb ? ka - kb : a.slot.localeCompare(b.slot)
      }),
    [round.maps],
  )

  return (
    <FloatingNode id={nodeId}>
      <FloatingPortal>
      <FloatingOverlay
        lockScroll
        className={`ladder-detail-backdrop flex items-center justify-center backdrop-blur-[2px] ${closing ? 'ladder-detail-closing' : ''}`}
        style={{ backgroundColor: 'rgba(15, 23, 42, 0.48)', zIndex: 100 }}
        onAnimationEnd={handleAnimationEnd}
      >
        <FloatingFocusManager context={context} initialFocus={closeBtnRef} returnFocus={false} modal>
          <div
            // eslint-disable-next-line react-hooks/refs
            ref={refs.setFloating}
            {...getFloatingProps()}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="ladder-detail-panel flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-white/10 dark:bg-[#171c29]"
          >
            <div
              className="h-1 w-full shrink-0"
              style={{
                background: `linear-gradient(90deg, ${getDifficultyColor(round.difficulty.max || 10)}, ${getDifficultyColor(round.difficulty.min || 7)})`,
              }}
            />

            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-3.5 dark:border-white/[0.07]">
              <div className="min-w-0">
                <div id={titleId} className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
                  {tournament.abbreviation} {round.abbreviation} · {round.name}
                </div>
                <div className="mt-0.5 font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">
                  {round.difficulty.min > 0 || round.difficulty.max > 0
                    ? t('roundDetail.summary', { count: round.maps.length, min: round.difficulty.min.toFixed(1), max: round.difficulty.max.toFixed(1) })
                    : t('roundDetail.summaryUnrated', { count: round.maps.length })}
                </div>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={requestClose}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/10 dark:hover:text-white"
                aria-label={t('roundDetail.close')}
              >
                <XIcon size={16} />
              </button>
            </div>

            <div className="divide-y divide-slate-100 overflow-y-auto px-5 py-2 dark:divide-white/[0.06]">
              {sortedMaps.map((m, i) => (
                <MapRow
                  key={`${m.slot}-${i}`}
                  map={m}
                  tournamentId={tournament.id}
                  roundId={round.id}
                  heading={`${tournament.abbreviation} ${round.abbreviation} ${m.slot}`}
                />
              ))}
            </div>
          </div>
        </FloatingFocusManager>
      </FloatingOverlay>
    </FloatingPortal>
    </FloatingNode>
  )
}

function MapRow({
  map,
  tournamentId,
  roundId,
  heading,
}: {
  map: BeatmapMeta
  tournamentId: string
  roundId: string
  heading: string
}) {
  const t = useT()
  const fam = getPatternFamilyTheme(map.type)
  const label = map.name || map.slot
  const realType = normalizeRealType(map.realType)
  const patternLabel = !realType || isPendingRealType(realType) ? t('roundDetail.pendingType') : realType
  const parsedName = parseMapNameParts(map.name)
  const credit = resolveMapperCredit(
    {
      creator: map.creator,
      version: parsedName.version,
      mapperOverride: map.mapper,
      beatmapId: map.beatmapId,
      slotKey: `${tournamentId}/${roundId}/${map.slot}`,
    },
    mapperCredits,
  )
  const mapperTitle = credit.mapper && map.creator && map.creator.toLowerCase() !== credit.mapper.toLowerCase()
    ? t('roundDetail.mapperUploadedBy', { mapper: credit.mapper, creator: map.creator })
    : undefined
  const pattern = (
    <span className="mt-1 inline-flex flex-wrap items-center gap-1.5">
      <span
        title={`${t('roundDetail.realType')}: ${realTypeNames.get(realType) ?? patternLabel}`}
        className="inline-block max-w-full rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:bg-white/[0.07] dark:text-slate-300"
      >
        {patternLabel}
      </span>
      {credit.mapper && (
        <span
          title={mapperTitle}
          className="inline-block max-w-full truncate text-[11px] text-slate-500 dark:text-slate-400"
        >
          {t('search.byMapper', { mapper: credit.mapper })}
        </span>
      )}
    </span>
  )
  const hasBID = isUsableBeatmapId(map.beatmapId)
  const slot = (
    <span className={`inline-flex w-14 shrink-0 items-center justify-center rounded-md border py-0.5 font-mono text-[11px] font-semibold ${fam.badgeClass}`}>
      {map.slot}
    </span>
  )
  const hasRf = map.difficulty > 0
  const hasLn = (map.difficultyLn ?? 0) > 0
  const dotVal = hasRf && hasLn
    ? map.difficulty + (map.difficultyLn! - map.difficulty) * (2 / 3)
    : (hasRf ? map.difficulty : (map.difficultyLn ?? 0))
  const diff = (hasRf || hasLn) ? (
    <span
      title={hasRf && hasLn ? `RC ${map.difficulty.toFixed(1)} / LN ${map.difficultyLn!.toFixed(1)}` : undefined}
      className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300"
    >
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: getDifficultyColor(dotVal) }} />
      {hasRf && hasLn
        ? `${map.difficulty.toFixed(1)} / ${map.difficultyLn!.toFixed(1)}`
        : dotVal.toFixed(1)}
    </span>
  ) : null

  const feedbackUrl = '/feedback?' + new URLSearchParams({ tournamentId, roundId, slot: map.slot, ...(hasBID ? { beatmapId: String(map.beatmapId) } : {}) })
  const feedbackButton = (
    <Link
      href={feedbackUrl}
      prefetch={false}
      className="shrink-0 rounded-md px-1.5 py-1 text-[11px] text-slate-400 transition hover:text-indigo-600 dark:hover:text-indigo-300"
    >
      {t('header.nav.feedback')}
    </Link>
  )
  const chartButton = (
    <ManiaChartButton
      target={{ beatmapId: map.beatmapId, tournamentId, roundId, slot: map.slot }}
      heading={heading}
      className="shrink-0 rounded-md bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
    />
  )

  if (!hasBID) {
    return (
      <div className="flex items-center gap-2.5 py-2">
        {slot}
        <div className="min-w-0 flex-1 text-slate-800 dark:text-slate-200">
          <span className="block break-words text-sm font-medium line-clamp-2">{label}</span>
          {pattern}
        </div>
        {diff}
        {chartButton}
        {feedbackButton}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2.5 py-2">
      <a
        href={`https://osu.ppy.sh/b/${map.beatmapId}`}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${label} · ${t('roundDetail.openOsu')}`}
        title={t('roundDetail.openOsu')}
        className="group flex min-w-0 flex-1 items-center gap-2.5 rounded text-slate-800 transition hover:text-indigo-600 focus-visible:text-indigo-600 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-slate-200 dark:hover:text-indigo-300 dark:focus-visible:text-indigo-300"
      >
        {slot}
        <span className="min-w-0 flex-1">
          <span className="inline-flex max-w-full items-center gap-1 text-sm font-medium">
            <span className="break-words line-clamp-2 underline decoration-slate-300 decoration-1 underline-offset-4 group-hover:decoration-current group-hover:decoration-2 group-focus-visible:decoration-2 dark:decoration-white/25">
              {label}
            </span>
            <ExternalLinkIcon size={12} className="shrink-0 opacity-40 transition group-hover:opacity-100" />
          </span>
          <span className="block">{pattern}</span>
        </span>
        {diff}
      </a>
      {chartButton}
      {feedbackButton}
    </div>
  )
}
