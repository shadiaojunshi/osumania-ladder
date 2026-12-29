'use client'

import { DEFAULT_LADDER_ZOOM, useViewStore } from '@/stores/viewStore'
import { getDifficultyColor } from '@/lib/difficulty'
import type { Tournament, Round, ReferencePoint } from '@/lib/types'
import { tournaments } from '@/generated/tournaments'
import { memo, useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo } from 'react'
import type { WheelEvent } from 'react'
import { HoverCard } from './HoverCard'
import { RoundDetailModal } from './RoundDetailModal'
import { countableMaps, isExMap } from '@/lib/difficultyCount'
// 键型判读与筛选收敛的唯一实现在 lib（集合从键型目录推导，不再硬编码）
import { computeExBoxAverage, isLnBased, getLnDiff, matchesFilter, projectedDifficulties, resolveTitleAvg } from '@/lib/ladderScope'
import { createTournamentSearchIndex, searchTournaments } from '@/lib/tournamentSearch'
import type { MapperCreditsConfig } from '@/lib/mapperCredits'
import mapperCreditsData from '@data/mapper-credits.json'
import { LadderSearchResults } from './LadderSearchResults'
import { useT } from '@/lib/i18n'
import type { RoundLayout } from '@/lib/roundLabelLayout'
import { COLUMN_HEADER_HEIGHT, ORIGIN_Y, plotSpan, yForDifficulty, computeRangeGeometry, computeScalarGeometry } from '@/lib/ladderGeometry'
import { createLadderAxis, LN_TOP_DAN, LN_TOP_BADGE_DAN, RF_EPSILON_DAN, RF_TOP_DAN, type LadderAxis } from '@/lib/ladderAxis'
import { sortTournamentsForLadder } from '@/lib/ladderSort'
import { computeRoundStacking, pickRoundAtColumnY } from '@/lib/roundStacking'
import { layoutReferencePoints } from '@/lib/referencePointLayout'
import { roundAtBoxHeight, updateLadderHover, type LadderHover } from '@/lib/ladderHover'
import { ladderRangeGradient, RangeDecoration, rangeSurface } from './RangeSurface'
import { TournamentIdentity } from './TournamentIdentity'
import { tournamentIcons } from '@/generated/tournamentIcons'

const searchIndex = createTournamentSearchIndex(tournaments, mapperCreditsData as MapperCreditsConfig)

const BOX_HEIGHT_TYPE = 28
type RegisterRangeHover = (element: HTMLButtonElement, update: (x: number, y: number) => void) => () => void

export function LadderView() {
  const { mode, zoom, columnWidth, rowHeight, spacing, rfAnchor, lnAnchor, showHighRanks, activeFilter, searchQuery, sortMode, customOrder, hideQualifiers, yearFilter, roundFilter, roundBorderAlways } = useViewStore()
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const leftRef = useRef<HTMLDivElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)
  const rangeHoverRef = useRef(new WeakMap<Element, (x: number, y: number) => void>())
  const scrollFrameRef = useRef<number | null>(null)

  const registerRangeHover: RegisterRangeHover = useCallback((element, update) => {
    rangeHoverRef.current.set(element, update)
    return () => { rangeHoverRef.current.delete(element) }
  }, [])

  // slot = 被悬浮的那个框的槽位名(多 TB/HB 拆框时才有);有它才能按"那张图的实际难度"出段位。
  const [hoveredRound, setHoveredRound] = useState<LadderHover | null>(null)
  const [detailRound, setDetailRound] = useState<{ round: Round; tournament: Tournament } | null>(null)
  const [hoveredColId, setHoveredColId] = useState<string | null>(null)
  const hideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const detailTriggerRef = useRef<HTMLElement | null>(null)

  const axis = useMemo(() => createLadderAxis(spacing, rfAnchor, lnAnchor, showHighRanks), [spacing, rfAnchor, lnAnchor, showHighRanks])
  const gradient = useMemo(() => ladderRangeGradient(axis), [axis])
  const zoomScale = zoom / DEFAULT_LADDER_ZOOM
  const scaledColumnWidth = columnWidth * zoomScale
  const columnGap = 10 * zoomScale
  const plotHeight = plotSpan(axis.bounds) * rowHeight * zoom
  const contentHeight = ORIGIN_Y + plotHeight
  const alignmentY = yForDifficulty(axis.project(rfAnchor, 'rf'), plotHeight, axis.bounds)
  const previousLayout = useRef({ zoom, rowHeight, axis, plotHeight, rfAnchor, lnAnchor, showHighRanks })
  const lastScrollTop = useRef(0)

  const searchResults = useMemo(() => searchTournaments(searchIndex, searchQuery).filter(({ tournament }) => {
    if (yearFilter !== null && tournament.year !== yearFilter) return false
    return !roundFilter || tournament.rounds.some((round) => round.abbreviation === roundFilter)
  }), [searchQuery, yearFilter, roundFilter])
  const filteredTournaments = useMemo(() => searchResults.map(({ tournament }) => tournament), [searchResults])

  const sortedTournaments = useMemo(
    () =>
      sortTournamentsForLadder(filteredTournaments, {
        sortMode,
        customOrder,
        activeFilter,
        hideQualifiers,
        roundFilter,
        axis,
      }),
    [filteredTournaments, sortMode, customOrder, activeFilter, hideQualifiers, roundFilter, axis],
  )

  const majorGridLines = useMemo(() => {
    return reformLevels
      .filter((l) => GRID_RF_IDS.has(l.id))
      .map((l) => {
        const pos = axis.project(l.numericValue, 'rf')
        if (pos > axis.bounds.max || pos < axis.bounds.min) return null
        return { id: l.id, y: yForDifficulty(pos, plotHeight, axis.bounds) }
      })
      .filter((item): item is { id: string; y: number } => item !== null)
  }, [axis, plotHeight])

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const scrollTop = el.scrollTop
    lastScrollTop.current = scrollTop
    if (leftRef.current) leftRef.current.scrollTop = scrollTop
    if (rightRef.current) rightRef.current.scrollTop = scrollTop
    if (mode !== 'tournament' || scrollFrameRef.current !== null) return
    // 滚动不会触发 mousemove；用静止指针和最新布局重新命中框及轮次。
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null
      const pointer = pointerRef.current
      if (!pointer) return
      const hit = document.elementFromPoint(pointer.x, pointer.y)
      if (hit?.closest('[data-ladder-hover-card]')) return
      const target = hit?.closest('[data-range-hover]')
      const update = target && el.contains(target) ? rangeHoverRef.current.get(target) : undefined
      if (update) update(pointer.x, pointer.y)
      else setHoveredRound(null)
    })
  }, [mode])

  const scrollFromSidebar = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const el = scrollContainerRef.current
    if (!el || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1
    el.scrollTop += event.deltaY * unit
  }, [])

  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const previous = previousLayout.current
    previousLayout.current = { zoom, rowHeight, axis, plotHeight, rfAnchor, lnAnchor, showHighRanks }
    const anchorsChanged = rfAnchor !== previous.rfAnchor || lnAnchor !== previous.lnAnchor
    const zoomRatio = zoom / previous.zoom
    if (zoomRatio !== 1) el.scrollLeft += (el.scrollLeft + el.clientWidth / 2) * (zoomRatio - 1)
    if (anchorsChanged && showHighRanks && (rfAnchor > RF_EPSILON_DAN || lnAnchor > LN_TOP_BADGE_DAN)) {
      const visibleHeight = Math.max(0, el.clientHeight - COLUMN_HEADER_HEIGHT)
      el.scrollTop = alignmentY - COLUMN_HEADER_HEIGHT - visibleHeight / 3
    } else if (showHighRanks !== previous.showHighRanks || lastScrollTop.current > 0) {
      // Use the offset before the DOM resized: the browser may already have clamped scrollTop.
      const scale = zoomRatio * rowHeight / previous.rowHeight
      const center = (el.clientHeight + COLUMN_HEADER_HEIGHT) / 2
      const oldTop = yForDifficulty(previous.axis.standardTop, previous.plotHeight, previous.axis.bounds)
      const newTop = yForDifficulty(axis.standardTop, plotHeight, axis.bounds)
      el.scrollTop = newTop + (lastScrollTop.current + center - oldTop) * scale - center
    }
    handleScroll()
  }, [zoom, rowHeight, axis, plotHeight, rfAnchor, lnAnchor, alignmentY, showHighRanks, handleScroll])

  const showHover = useCallback((round: Round, tournament: Tournament, x: number, y: number, type?: string, slot?: string) => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current)
      hideTimeoutRef.current = null
    }
    setHoveredRound((current) => {
      // round 视图下同一轮次内移动鼠标时锁定卡片锚点：避免卡片追逃鼠标导致点不到详情，
      // 同时消除 mousemove 触发的 60~120fps 根组件重渲染。切换轮次时重新定位。
      if (mode === 'round'
        && current?.tournament === tournament
        && current.round === round
        && current.type === type
        && current.slot === slot) {
        return current
      }
      return updateLadderHover(current, { round, tournament, x, y, type, slot }, mode === 'tournament')
    })
  }, [mode])

  const handleColumnEnter = useCallback((tournamentId: string) => {
    setHoveredColId(tournamentId)
  }, [])

  const scheduleHide = useCallback(() => {
    if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current)
    hideTimeoutRef.current = setTimeout(() => {
      setHoveredRound(null)
    }, 150)
  }, [])

  const cancelHide = useCallback(() => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current)
      hideTimeoutRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      if (hideTimeoutRef.current) clearTimeout(hideTimeoutRef.current)
      if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
    }
  }, [])

  // 详情统一入口:框体左键、悬浮卡"详细信息"、搜索结果都走这里。
  // 集中清理待执行的 hover 定时器、清除悬浮态、记录触发控件以便关闭后还原焦点。
  const openRoundDetail = useCallback((tournament: Tournament, round: Round, trigger?: HTMLElement | null) => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current)
      hideTimeoutRef.current = null
    }
    setHoveredRound(null)
    if (trigger) {
      detailTriggerRef.current = trigger
    } else {
      const active = typeof document !== 'undefined' ? document.activeElement : null
      detailTriggerRef.current = active instanceof HTMLElement ? active : null
    }
    setDetailRound({ tournament, round })
  }, [])

  // 详情退场动画结束后由 RoundDetailModal 调用:卸载弹窗并还原触发控件焦点。
  const closeDetailRound = useCallback(() => {
    setDetailRound(null)
    const trigger = detailTriggerRef.current
    detailTriggerRef.current = null
    if (trigger) {
      // 等弹窗卸载提交完成再还原焦点。
      requestAnimationFrame(() => {
        if (trigger.isConnected) trigger.focus()
      })
    }
  }, [])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f5f7fb] dark:bg-[#10131c]">
      {searchQuery.trim() && (
        <LadderSearchResults
          key={`${searchQuery}/${yearFilter}/${roundFilter}/${hideQualifiers}`}
          results={searchResults}
          hideQualifiers={hideQualifiers}
          roundFilter={roundFilter}
          onSelect={openRoundDetail}
        />
      )}
      <div className="flex-1 flex overflow-hidden">
        <LeftScaleInner ref={leftRef} plotHeight={plotHeight} axis={axis} onWheel={scrollFromSidebar} />

        <div
          data-ladder-scroll
          className="flex-1 overflow-auto [overflow-anchor:none]"
          ref={scrollContainerRef}
          onScroll={handleScroll}
          onMouseMove={(e) => { pointerRef.current = { x: e.clientX, y: e.clientY } }}
          onMouseLeave={() => {
            pointerRef.current = null
            setHoveredColId(null)
          }}
        >
          <div
            className="relative flex"
            style={{
              height: contentHeight,
              minWidth: sortedTournaments.length * (scaledColumnWidth + columnGap) + columnGap * 2,
              gap: columnGap,
              paddingInline: columnGap,
            }}
          >
            {/* 极淡主段位水平参考线 */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0">
              {majorGridLines.map((line) => (
                <div
                  key={line.id}
                  className="absolute inset-x-0 border-t border-slate-300/45 dark:border-slate-400/[0.07]"
                  style={{ top: line.y }}
                />
              ))}
            </div>

            {alignmentY >= ORIGIN_Y && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-indigo-400/55" style={{ top: alignmentY }} />
            )}
            {sortedTournaments.map((tournament) => (
              <TournamentColumn
                key={tournament.id}
                tournament={tournament}
                mode={mode}
                plotHeight={plotHeight}
                columnWidth={scaledColumnWidth}
                activeFilter={activeFilter}
                axis={axis}
                gradient={gradient}
                hideQualifiers={hideQualifiers}
                roundFilter={roundFilter}
                roundBorderAlways={roundBorderAlways}
                isHoveredColumn={hoveredColId === tournament.id}
                onColumnEnter={handleColumnEnter}
                registerRangeHover={registerRangeHover}
                onHover={showHover}
                onLeave={scheduleHide}
                onOpenDetail={openRoundDetail}
              />
            ))}
          </div>
        </div>

        <RightRefInner ref={rightRef} plotHeight={plotHeight} axis={axis} onWheel={scrollFromSidebar} />

        {hoveredRound && (
          <HoverCard
            round={hoveredRound.round}
            tournament={hoveredRound.tournament}
            hoveredType={hoveredRound.type}
            hoveredSlot={hoveredRound.slot}
            x={hoveredRound.x}
            y={hoveredRound.y}
            onMouseEnter={cancelHide}
            onMouseLeave={() => setHoveredRound(null)}
            onOpenDetail={(trigger) => {
              if (hoveredRound) openRoundDetail(hoveredRound.tournament, hoveredRound.round, trigger)
            }}
          />
        )}

        {detailRound && (
          <RoundDetailModal
            // 换轮重开时强制重新挂载:旧实例的退场计时器随卸载清理,不会误关新弹窗。
            key={`${detailRound.tournament.id}/${detailRound.round.id}`}
            round={detailRound.round}
            tournament={detailRound.tournament}
            onClose={closeDetailRound}
          />
        )}
      </div>
    </div>
  )
}

/* Inline left scale that scrolls in sync */
import { forwardRef } from 'react'
import reformDanData from '@data/scales/reform-dan.json'
import lnDanData from '@data/scales/ln-dan.json'
import type { DanLevel } from '@/lib/types'
import { adjustScaleColorForTheme } from '@/lib/scaleColor'
import { usePrefsStore } from '@/stores/prefsStore'

const reformLevels = (reformDanData.levels as DanLevel[]).filter(level => level.numericValue <= RF_TOP_DAN)
const lnLevels = (lnDanData.levels as DanLevel[]).filter(level => level.numericValue <= LN_TOP_DAN)

const MAJOR_RF = new Set([
  'zeta', 'epsilon', 'delta', 'gamma', 'beta', 'alpha',
  'rf10', 'rf9', 'rf8', 'rf7', 'rf6', 'rf5', 'rf4', 'rf3', 'rf2', 'rf1',
  'intro3', 'intro2', 'intro1',
])

const GRID_RF_IDS = new Set([
  'zeta', 'epsilon', 'delta', 'gamma', 'beta', 'alpha',
  'rf10', 'rf9', 'rf8', 'rf7', 'rf6', 'rf5', 'rf4', 'rf3', 'rf2', 'rf1',
])

const MAJOR_LN = new Set(
  lnLevels.filter((l) => !l.id.includes('+') && !l.id.includes('-')).map((l) => l.id)
)

const BADGE_SIZE_MULTIPLIERS: Readonly<Record<string, number>> = {
  alpha: 0.85,
  epsilon: 0.95,
  tachyon: 1.1,
}

function DanBadge({ rank, name, side, major, size }: {
  rank: string
  name: string
  side: 'rc' | 'ln'
  major: boolean
  size: number
}) {
  const asset = rank.replace(/^(rf|ln)/, '').replace(/-$/, '-minus').replace(/\+$/, '-plus')
  const label = rank === 'tachyon' ? 'Tachyon' : `${side.toUpperCase()} ${name}`
  const displaySize = size * (BADGE_SIZE_MULTIPLIERS[rank.replace(/[+-]$/, '')] ?? 1)
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/dan-badges/${side}/${asset}.png`}
      alt={label}
      title={label}
      loading="lazy"
      decoding="async"
      draggable={false}
      className="object-contain"
      style={{ width: displaySize * 1.4, height: displaySize, opacity: major ? 1 : 0.44 }}
    />
  )
}

// 检测视口宽度档位。'wide' = >=768,'narrow' = 480-767,'tiny' = <480。
// SSR 时返回 'wide',挂载后即纠正。tiny 给左栏再瘦一档。
type ViewportTier = 'wide' | 'narrow' | 'tiny'
function useViewportTier(): ViewportTier {
  const [tier, setTier] = useState<ViewportTier>('wide')
  useEffect(() => {
    if (typeof window === 'undefined') return
    const tinyMq = window.matchMedia('(max-width: 479px)')
    const narrowMq = window.matchMedia('(max-width: 767px)')
    const handler = () => {
      if (tinyMq.matches) setTier('tiny')
      else if (narrowMq.matches) setTier('narrow')
      else setTier('wide')
    }
    handler()
    tinyMq.addEventListener('change', handler)
    narrowMq.addEventListener('change', handler)
    return () => {
      tinyMq.removeEventListener('change', handler)
      narrowMq.removeEventListener('change', handler)
    }
  }, [])
  return tier
}

type LadderSidebarProps = { plotHeight: number; axis: LadderAxis; onWheel: (event: WheelEvent<HTMLDivElement>) => void }

const LeftScaleInner = memo(forwardRef<HTMLDivElement, LadderSidebarProps>(
  function LeftScaleInner({ plotHeight, axis, onWheel }, ref) {
    const { activeFilter, rfAnchor, lnAnchor } = useViewStore()
    const theme = usePrefsStore((s) => s.theme)
    const showOnlyLn = activeFilter === 'LN'
    const showOnlyRf = activeFilter === 'RC' || activeFilter === 'SV'
    const showBoth = !showOnlyLn && !showOnlyRf
    const tier = useViewportTier()
    const tiny = tier === 'tiny'
    const narrow = tier !== 'wide'

    // 窄屏收紧标尺宽度，双轴各占一半。
    const totalWidth = tiny
      ? (showBoth ? 50 : 32)
      : narrow
      ? (showBoth ? 66 : 42)
      : (showBoth ? 102 : 70)
    const rfWidth = showBoth ? Math.ceil(totalWidth / 2) : totalWidth
    const lnWidth = showBoth ? Math.floor(totalWidth / 2) : totalWidth
    const innerPadding = !showBoth || tiny ? 0 : narrow ? 2 : 4

    // 任务 D:与三视图共用同一原点。标尺顶部同样预留列头+超界带 64px。
    const contentHeight = ORIGIN_Y + plotHeight
    const pixelsPerRow = plotHeight / plotSpan(axis.bounds)
    const compact = pixelsPerRow < 70
    const majorBadgeSize = Math.min(tiny ? 15 : narrow ? 18 : 21, pixelsPerRow * 0.32)
    const minorBadgeSize = majorBadgeSize * 0.72
    // The top tick is centered on the plot origin, so leave room for its upper half.
    const scaleClipTop = ORIGIN_Y - majorBadgeSize / 2 - 1
    const tachyonY = yForDifficulty(axis.project(13.5, 'rf'), plotHeight, axis.bounds)
    const alignedY = yForDifficulty(axis.project(rfAnchor, 'rf'), plotHeight, axis.bounds)

    return (
      <div className="border-r border-gray-200 dark:border-neutral-800 overflow-hidden shrink-0" style={{ width: totalWidth }} ref={ref} onWheel={onWheel}>
        <div className="sticky top-0 z-20 h-0">
          <div className="flex h-8 items-center bg-[#f5f7fb]/90 text-center text-[10px] font-semibold text-gray-500 backdrop-blur-md dark:bg-[#10131c]/90 dark:text-neutral-400">
            {!showOnlyLn && <span style={{ width: rfWidth }}>RC</span>}
            {!showOnlyRf && <span style={{ width: lnWidth }}>LN</span>}
          </div>
        </div>
        <div
          data-ladder-scale
          className="relative"
          style={{ height: contentHeight, clipPath: `inset(${scaleClipTop}px 0 0)` }}
        >
          {/* RF scale - show when not filtering LN/HB only */}
          {!showOnlyLn && reformLevels.map((level) => {
            const position = axis.project(level.numericValue, 'rf')
            const y = yForDifficulty(position, plotHeight, axis.bounds)
            const isMajor = MAJOR_RF.has(level.id)
            const aligned = level.numericValue === rfAnchor
            const visible = position <= axis.bounds.max && (isMajor || aligned || position >= axis.standardTop || !compact)
            const fontMajor = tiny ? '9px' : narrow ? '10px' : '12px'
            const fontMinor = tiny ? '7px' : narrow ? '8px' : '9px'
            return (
              <div
                key={level.id}
                data-rf-rank={level.id}
                data-aligned={aligned || undefined}
                className={`absolute flex -translate-y-1/2 items-center justify-center ${aligned ? 'border-y border-indigo-400/40 bg-indigo-500/10' : ''}`}
                style={{ top: y, left: 0, width: rfWidth, paddingRight: innerPadding, visibility: visible ? undefined : 'hidden' }}
              >
                {level.id.startsWith('intro') ? (
                  <span className="scale-label" style={{
                    color: adjustScaleColorForTheme(level.color, theme),
                    fontSize: isMajor ? fontMajor : fontMinor,
                    opacity: isMajor ? 1 : 0.4,
                  }}>{level.name}</span>
                ) : (
                  <DanBadge rank={level.id} name={level.name} side="rc" major={isMajor || aligned} size={isMajor || aligned ? majorBadgeSize : minorBadgeSize} />
                )}
              </div>
            )
          })}

          {!showOnlyLn && (
            <div
              data-rf-rank="tachyon"
              data-aligned={rfAnchor === 13.5 || undefined}
              className={`absolute flex -translate-y-1/2 items-center justify-center ${rfAnchor === 13.5 ? 'border-y border-indigo-400/40 bg-indigo-500/10' : ''}`}
              style={{ top: tachyonY, left: 0, width: rfWidth, paddingRight: innerPadding }}
            >
              <DanBadge rank="tachyon" name="T" side="rc" major size={minorBadgeSize} />
            </div>
          )}

          {/* LN scale - show when not filtering RC/SV only */}
          {!showOnlyRf && lnLevels.map((level) => {
            const position = axis.project(level.numericValue, 'ln')
            const lnY = yForDifficulty(position, plotHeight, axis.bounds)
            const isMajor = MAJOR_LN.has(level.id)
            const aligned = level.numericValue === lnAnchor
            const prominent = isMajor || aligned
            const visible = position <= axis.bounds.max && (isMajor || aligned || level.numericValue >= LN_TOP_BADGE_DAN || !compact)
            return (
              <div
                key={level.id}
                data-ln-rank={level.id}
                data-aligned={aligned || undefined}
                className={`absolute flex -translate-y-1/2 items-center justify-center ${aligned ? 'border-y border-indigo-400/40 bg-indigo-500/10' : ''}`}
                style={{ top: lnY, right: 0, width: lnWidth, paddingLeft: innerPadding, visibility: visible ? undefined : 'hidden' }}
              >
                <DanBadge rank={level.id} name={level.name} side="ln" major={prominent} size={prominent ? majorBadgeSize : minorBadgeSize} />
              </div>
            )
          })}
          {(['rf', 'ln'] as const).map(side => {
            const isRf = side === 'rf'
            const anchor = isRf ? rfAnchor : lnAnchor
            if ((isRf ? showOnlyLn : showOnlyRf) || anchor % 1 !== 0.5 || (isRf && anchor === 13.5) || alignedY < ORIGIN_Y) return null
            const base = (isRf ? reformLevels : lnLevels).find(level => level.numericValue === Math.floor(anchor))
            return (
              <span key={side} data-aligned="true"
                className="absolute -translate-y-1/2 border-y border-indigo-400/40 bg-indigo-500/10 text-center text-[10px] font-semibold leading-tight text-indigo-700 dark:text-indigo-300"
                style={{ top: alignedY, [isRf ? 'left' : 'right']: 0, width: isRf ? rfWidth : lnWidth }}>
                {base?.name}.5
              </span>
            )
          })}
        </div>
      </div>
    )
  }
))

import referencesData from '@data/references.json'

const RightRefInner = memo(forwardRef<HTMLDivElement, LadderSidebarProps>(
  function RightRefInner({ plotHeight, axis, onWheel }, ref) {
    // 任务 D:与三视图共用同一原点与内容高度。
    const contentHeight = ORIGIN_Y + plotHeight

    const positioned = layoutReferencePoints(referencesData.points as ReferencePoint[], axis, plotHeight)

    return (
      <div className="w-[88px] md:w-[160px] border-l border-gray-200 dark:border-neutral-800 overflow-hidden shrink-0" ref={ref} onWheel={onWheel}>
        <div data-ladder-references className="relative" style={{ height: contentHeight }}>
          {positioned.map(({ point, y, height, wrapped }, i) => (
            <div
              key={`${point.label}-${i}`}
              className="absolute left-0 right-0 flex items-center pr-1"
              style={{ top: ORIGIN_Y + y - height / 2, height }}
            >
              <div className={`w-2 md:w-3 h-px mr-1 shrink-0 ${point.type === 'ln' ? 'bg-indigo-400' : 'bg-purple-300 dark:bg-purple-400'}`} />
              <span
                title={point.label}
                className={`text-[10px] md:text-xs ${
                  wrapped
                    ? 'leading-[13px] whitespace-normal break-words line-clamp-3'
                    : 'truncate'
                } ${point.type === 'ln' ? 'text-indigo-600 dark:text-indigo-300' : 'text-gray-600 dark:text-neutral-300'}`}
              >
                {point.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    )
  }
))

// 超界带条目(任务 D):每列收集超出绘图区上界的项,渲染成暗红边界按钮。
interface BandItem {
  key: string
  round: Round
  type?: string
  // 多 TB 拆框时的槽位显示名(如 SHOWTB);缺省回退到 type。
  label?: string
  // 排序用真实难度(降序);标量是 adjustedAvg,范围是 maxDifficulty。
  sortValue: number
  // 标量在按钮文本里显示数值;范围只显示轮次名。
  displayValue: number | null
  dimmed: boolean
}

// 任务 D:列顶超界带内容。单条 → 直接按钮;多条 → "↑ 超界 N" 集合按钮 + 降序列表。
// 每一项点击都走 A 的统一详情入口;hover/focus 显示完整信息(悬浮卡),不只靠红色。
// bordered:跟随"框体常驻边框"开关,给熔岩牌同款白描边,保证与框体接缝白线连续。
function OverflowBand({ items, bordered, onHover, onLeave, onOpenDetail }: {
  items: BandItem[]
  bordered?: boolean
  onHover: (round: Round, x: number, y: number, type?: string, slot?: string) => void
  onLeave: () => void
  onOpenDetail: (round: Round, trigger?: HTMLElement | null) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  if (items.length === 0) return null

  const sorted = [...items].sort((a, b) => {
    if (b.sortValue !== a.sortValue) return b.sortValue - a.sortValue
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  })
  // 箭头由 JSX 的 .overflow-marker-arrow 元素提供(带闪烁动画);展开列表项用纯文本 "↑ "。
  // 视觉文本不显示"超出标尺"(用户要求):标量项显示数值,范围项只显示轮次名;
  // 完整语义保留在 aria-label 里。
  const describe = (item: BandItem) =>
    item.type
      ? `${item.round.abbreviation} ${item.label ?? item.type} · ${item.displayValue?.toFixed(2)}`
      : item.round.abbreviation
  const ariaOf = (item: BandItem) =>
    `${item.round.name}${item.type ? ` ${item.label ?? item.type}` : ''} · ${t('ladder.overflow.beyond')}${
      item.displayValue !== null ? ` (${item.displayValue.toFixed(2)})` : ''
    }`
  const activate = (item: BandItem, x: number, y: number) => onHover(item.round, x, y, item.type, item.label && item.label !== item.type ? item.label : undefined)

  if (items.length === 1) {
    const item = sorted[0]
    return (
      <button
        type="button"
        className={`overflow-marker pointer-events-auto absolute ${bordered ? 'always-border' : ''} ${item.dimmed ? 'marker-dimmed' : ''}`}
        style={{ left: 4, right: 4 }}
        aria-label={ariaOf(item)}
        onMouseEnter={(e) => activate(item, e.clientX, e.clientY)}
        onMouseLeave={onLeave}
        onFocus={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          activate(item, r.left + r.width / 2, r.bottom)
        }}
        onBlur={onLeave}
        onClick={(e) => onOpenDetail(item.round, e.currentTarget)}
      >
        <span aria-hidden className="overflow-marker-arrow">↑</span>
        {describe(item)}
      </button>
    )
  }

  return (
    <div ref={containerRef} className="relative h-full w-full">
      <button
        type="button"
        className={`overflow-marker overflow-marker-summary pointer-events-auto absolute ${bordered ? 'always-border' : ''}`}
        style={{ left: 4, right: 4 }}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden className="overflow-marker-arrow">↑</span>
        {t('ladder.overflow.count', { n: items.length })}
      </button>
      {open && (
        <div className="pointer-events-auto absolute left-1 right-1 top-full mt-1 z-50 max-h-48 overflow-auto rounded-md border border-gray-200 bg-white shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          {sorted.map((item) => (
            <button
              key={item.key}
              type="button"
              className="block w-full px-2 py-1.5 text-left text-[11px] text-gray-800 dark:text-neutral-200 hover:bg-gray-100 dark:hover:bg-neutral-800"
              onClick={(e) => {
                setOpen(false)
                onOpenDetail(item.round, e.currentTarget)
              }}
            >
              ↑ {describe(item)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const TournamentColumn = memo(function TournamentColumn({
  tournament,
  mode,
  plotHeight,
  columnWidth,
  activeFilter,
  axis,
  gradient,
  hideQualifiers,
  roundFilter,
  roundBorderAlways,
  isHoveredColumn,
  onColumnEnter,
  registerRangeHover,
  onHover,
  onLeave,
  onOpenDetail,
}: {
  tournament: Tournament
  mode: string
  plotHeight: number
  columnWidth: number
  activeFilter: string | null
  axis: LadderAxis
  gradient: string
  hideQualifiers: boolean
  roundFilter: string | null
  roundBorderAlways: boolean
  isHoveredColumn: boolean
  onColumnEnter: (tournamentId: string) => void
  registerRangeHover: RegisterRangeHover
  onHover: (round: Round, tournament: Tournament, x: number, y: number, type?: string, slot?: string) => void
  onLeave: () => void
  onOpenDetail: (tournament: Tournament, round: Round, trigger?: HTMLElement | null) => void
}) {
  const { bounds, project } = axis
  const [promotedRoundKey, setPromotedRoundKey] = useState<string | null>(null)
  const handleEnterColumn = useCallback(() => onColumnEnter(tournament.id), [onColumnEnter, tournament.id])
  const handleHover = useCallback(
    (round: Round, x: number, y: number, type?: string, slot?: string) => onHover(round, tournament, x, y, type, slot),
    [onHover, tournament],
  )
  const handleOpenDetail = useCallback(
    (round: Round, trigger?: HTMLElement | null) => onOpenDetail(tournament, round, trigger),
    [onOpenDetail, tournament],
  )

  const visibleRounds = useMemo(() => {
    let rs = hideQualifiers ? tournament.rounds.filter((r) => !r.isQualifier) : tournament.rounds
    if (roundFilter) rs = rs.filter((r) => r.abbreviation === roundFilter)
    return rs
  }, [tournament, hideQualifiers, roundFilter])

  // round 分支一次算好几何(坐标取自 ladderGeometry 唯一权威),渲染直接读 rawTop/rawBottom,
  // 避免出现第二处难度→y 映射。用户已拍板:本视图不做独立标题层。
  const roundLayouts = useMemo<RoundLayout[]>(() => {
    if (mode !== 'round') return []
    const layouts: RoundLayout[] = []
    visibleRounds.forEach((round, idx) => {
      // TB 不参与 round 框的高度/颜色/段位统计(仅红条另外画)。
      // 勾了"不参与难度统计"的图仍参与框体上下界(保持主页框高不变),
      // 但不参与本轮文字位置(titleAvg)的计算。
      // 键型筛选生效时再收窄到该大类 —— 切 RC/LN/HB/TB/EX 时框高与标题高度都会跟着变。
      // 取值口径的唯一实现在 lib/ladderScope(判读集合从键型目录推导,不再硬编码)。
      const countable = countableMaps(round.maps)
      const adjustedDiffs = projectedDifficulties(round.maps, activeFilter, axis)
      const computedMin = adjustedDiffs.length > 0 ? Math.min(...adjustedDiffs) : Infinity
      const computedMax = adjustedDiffs.length > 0 ? Math.max(...adjustedDiffs) : -Infinity
      const nonTb = round.maps.filter((m) => m.type !== 'TB')
      const storedAxis = nonTb.length > 0 && nonTb.every(isLnBased) ? 'ln' : 'rf'
      const storedMin = round.difficulty.min > 0 ? project(round.difficulty.min, storedAxis) : Infinity
      const storedMax = round.difficulty.max > 0 ? project(round.difficulty.max, storedAxis) : -Infinity
      const storedAvg = round.difficulty.average > 0 ? project(round.difficulty.average, storedAxis) : null
      // computed 有值就完全信任(逐图难度是权威),stored 只作 fallback。
      // 避免 stored 存量脏数据(如把 round.difficulty.min 手工写成 8.5 后没重算)
      // 反过来污染前端显示。
      let minDiff = isFinite(computedMin) ? computedMin : storedMin
      let maxDiff = isFinite(computedMax) ? computedMax : storedMax
      // 用户只填平均、没填 min/max,也没逐图填难度时,用 average 撑出一个单点小框
      if ((!isFinite(minDiff) || !isFinite(maxDiff)) && storedAvg !== null) {
        minDiff = storedAvg
        maxDiff = storedAvg
      }
      if (!isFinite(minDiff) || !isFinite(maxDiff)) return
      // 只填平均 / 方差很小时框太窄不好看:跨度 <0.7 就以中心撑到 ±0.35。
      // 启用筛选或存在排除图时以区间中点撑开,避免被整轮 storedAvg 拽偏。纯视觉,不改数据。
      const hasExcluded = countable.length !== round.maps.length
      if (maxDiff - minDiff < 0.7) {
        const center = !activeFilter && !hasExcluded && storedAvg !== null ? storedAvg : (minDiff + maxDiff) / 2
        minDiff = Math.min(minDiff, center - 0.35)
        maxDiff = Math.max(maxDiff, center + 0.35)
      }
      // 任务 D:不 clamp 真实难度,先判超界再裁切绘制区。
      const geometry = computeRangeGeometry(maxDiff, minDiff, plotHeight, bounds)
      if (!geometry) return
      // 标题高度口径见 lib/ladderScope.resolveTitleAvg(先存量平均、再逐图平均，
      // 两个来源都收窄到当前键型 → 切 RC/LN/HB/TB/EX 时标题位置会跟着变)。
      // 勾了 excludeFromDifficulty 的图不进 titleMaps(EX 筛选时则只看本轮 EX 图)。
      // 注意这对混合键型轮次是"整轮平均"，若落在框外会被下面的 minY/maxY 夹住。
      const titleMaps = activeFilter === 'EX' ? round.maps : countable
      const titleAvg = resolveTitleAvg(round, titleMaps, activeFilter, axis)
      layouts.push({
        key: `${round.id}-${idx}`,
        round,
        rawTop: geometry.rawTop,
        rawBottom: geometry.rawBottom,
        paintTop: geometry.paintTop,
        paintHeight: geometry.paintBottom - geometry.paintTop,
        minDifficulty: minDiff,
        maxDifficulty: maxDiff,
        avgDifficulty: titleAvg ?? (minDiff + maxDiff) / 2,
        dimmed: !!(activeFilter && !round.maps.some((m) => matchesFilter(m, activeFilter))),
      })
    })
    return layouts
  }, [mode, visibleRounds, axis, project, bounds, plotHeight, activeFilter])

  if (visibleRounds.length === 0) return null

  const laneHoverClass = isHoveredColumn
    ? 'rounded-lg bg-indigo-500/[0.04] dark:bg-indigo-400/[0.05]'
    : ''

  // 每列共用:列头 z-40(固定预留 32px),毛玻璃吸顶过渡。
  const columnHeader = (
    <div
      title={tournament.name}
      className={`sticky top-0 z-40 flex h-8 items-center justify-center border-b px-1.5 text-[11px] font-semibold backdrop-blur-md transition-colors ${
        isHoveredColumn
          ? 'border-indigo-400/70 bg-white/95 text-indigo-600 dark:border-indigo-400/50 dark:bg-[#1a2033]/95 dark:text-indigo-300'
          : 'border-slate-200/70 bg-[#f5f7fb]/85 text-slate-600 dark:border-white/[0.06] dark:bg-[#10131c]/85 dark:text-slate-300'
      }`}
    >
      <span className="truncate">{tournament.abbreviation}</span>
    </div>
  )

  if (mode === 'tournament') {
    const matchingRounds = activeFilter
      ? visibleRounds.filter((r) => r.maps.some((m) => matchesFilter(m, activeFilter)))
      : visibleRounds
    const hasMatchingFilter = !activeFilter || matchingRounds.length > 0
    const roundsForBox = hasMatchingFilter ? matchingRounds : visibleRounds
    const byRound = roundsForBox.map((round) => {
      // 整场框上下界保留勾了「不参与难度统计」的图（主页框高不变）；
      // 框内各轮排序仍按可统计谱面均值（EX 筛选时按 EX 谱面均值）决定。
      const diffs = projectedDifficulties(round.maps, activeFilter, axis)
      const avgMaps = activeFilter === 'EX' ? round.maps : countableMaps(round.maps)
      const avgDiffs = projectedDifficulties(avgMaps, activeFilter, axis)
      const nonTb = avgMaps.filter((map) => map.type !== 'TB')
      const storedAxis = nonTb.length > 0 && nonTb.every(isLnBased) ? 'ln' : 'rf'
      const storedAverage = round.difficulty.average > 0 ? project(round.difficulty.average, storedAxis) : null
      const average = avgDiffs.length > 0
        ? avgDiffs.reduce((sum, difficulty) => sum + difficulty, 0) / avgDiffs.length
        : (activeFilter === 'EX' ? null : storedAverage)
      return { round, diffs, average, storedAverage }
    })
    const allDiffs = byRound.flatMap(({ diffs }) => diffs)
    // maps 都是 0 时 fallback 到每轮 difficulty.average
    const pool = allDiffs.length > 0
      ? allDiffs
      : byRound.flatMap(({ storedAverage }) => storedAverage === null ? [] : [storedAverage])
    if (pool.length === 0) return null
    const minDiff = Math.min(...pool)
    const maxDiff = Math.max(...pool)
    // 任务 D:统一几何,去掉旧 `top + 20` 专用偏移;超界时裁切并给红边。
    const geometry = computeRangeGeometry(maxDiff, minDiff, plotHeight, bounds)
    if (!geometry) return null
    const lastRound = roundsForBox[roundsForBox.length - 1]
    const surface = rangeSurface(geometry, plotHeight, minDiff, axis, gradient)
    // 整场框按实际绘制高度均分，难度只决定轮次的顺序。
    const orderedRounds = byRound
      .sort((a, b) => (b.average ?? -Infinity) - (a.average ?? -Infinity))
      .map(({ round }) => round)
    const pickRoundAtPointer = (clientY: number, rectTop: number, rectHeight: number) =>
      roundAtBoxHeight(orderedRounds, clientY - rectTop, rectHeight) ?? lastRound

    return (
      <div className={`relative shrink-0 transition-colors duration-150 ${laneHoverClass}`} style={{ width: columnWidth }} onMouseEnter={handleEnterColumn}>
        {columnHeader}
        {/* 熔岩头和范围框共用一个按钮、背景和外边框，避免接缝及两套 hover。 */}
        <div className="absolute inset-0" style={{ zIndex: 10 }}>
          {surface.visible && (
            <button
              type="button"
              className={`round-box absolute left-0.5 right-0.5 ${surface.className} ${!hasMatchingFilter ? 'dimmed' : ''} ${roundBorderAlways ? 'always-border' : ''}`}
              aria-label={tournament.name}
              title={tournament.name}
              data-range-hover
              ref={(element) => {
                if (!element) return
                return registerRangeHover(element, (x, y) => {
                  const rect = element.getBoundingClientRect()
                  handleHover(pickRoundAtPointer(y, rect.top, rect.height), x, y)
                })
              }}
              style={surface.style}
              onMouseEnter={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                handleHover(pickRoundAtPointer(e.clientY, rect.top, rect.height), e.clientX, e.clientY)
              }}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                handleHover(pickRoundAtPointer(e.clientY, rect.top, rect.height), e.clientX, e.clientY)
              }}
              onMouseLeave={onLeave}
              onFocus={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                handleHover(lastRound, rect.left + rect.width / 2, rect.bottom)
              }}
              onBlur={onLeave}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                handleOpenDetail(e.detail === 0 ? lastRound : pickRoundAtPointer(e.clientY, rect.top, rect.height), e.currentTarget)
              }}
            >
              <RangeDecoration above={geometry.above} below={geometry.below} />
              <TournamentIdentity key={tournament.id} name={tournament.name} icon={tournamentIcons[tournament.id]} above={geometry.above} />
            </button>
          )}
        </div>
      </div>
    )
  }

  if (mode === 'round') {
    const renderedRounds = roundLayouts
      .map((l, order) => {
        const geometry = computeRangeGeometry(l.maxDifficulty, l.minDifficulty, plotHeight, bounds)!
        const surface = rangeSurface(geometry, plotHeight, l.minDifficulty, axis, gradient)
        if (!surface.visible) return null
        const desired = yForDifficulty(l.avgDifficulty, plotHeight, bounds)
        const minY = surface.style.top + 16
        const maxY = Math.max(surface.style.top + surface.style.height - 16, minY)
        const desiredLabelY = Math.min(Math.max(desired, minY), maxY)
        return { layout: l, order, geometry, surface, desiredLabelY }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)

    const placements = computeRoundStacking(
      renderedRounds.map((item) => ({
        key: item.layout.key,
        top: item.surface.style.top,
        bottom: item.surface.style.top + item.surface.style.height,
        desiredLabelY: item.desiredLabelY,
        order: item.order,
        dimmed: item.layout.dimmed,
      })),
      { minY: COLUMN_HEADER_HEIGHT + 14, maxY: ORIGIN_Y + plotHeight - 14 },
    )

    const byKey = new Map(renderedRounds.map((item) => [item.layout.key, item]))
    const hitCandidates = renderedRounds
      .filter((item) => !item.layout.dimmed)
      .map((item) => ({
        key: item.layout.key,
        top: item.surface.style.top,
        bottom: item.surface.style.top + item.surface.style.height,
        labelY: placements.get(item.layout.key)?.labelY ?? item.desiredLabelY,
        order: item.order,
      }))

    const resolveRoundAtClientY = (container: HTMLElement, clientY: number) => {
      const rect = container.getBoundingClientRect()
      const hit = pickRoundAtColumnY(hitCandidates, clientY - rect.top)
      return hit ? byKey.get(hit.key) ?? null : null
    }

    return (
      <div
        className={`relative shrink-0 transition-colors duration-150 ${laneHoverClass}`}
        style={{ width: columnWidth }}
        onMouseEnter={handleEnterColumn}
        onMouseLeave={() => {
          setPromotedRoundKey(null)
          onLeave()
        }}
      >
        {columnHeader}
        {/* 框体层：全宽对齐不内缩；鼠标移动/点击按「就近文字行区间均分」动态命中重叠或被包住的轮次 */}
        <div
          className="absolute inset-0"
          style={{ zIndex: 10 }}
          onMouseMove={(e) => {
            const matched = resolveRoundAtClientY(e.currentTarget, e.clientY)
            if (matched) {
              setPromotedRoundKey(matched.layout.key)
              handleHover(matched.layout.round, e.clientX, e.clientY)
            } else {
              setPromotedRoundKey(null)
              onLeave()
            }
          }}
        >
          {renderedRounds.map(({ layout: l, geometry, surface }) => {
            const p = placements.get(l.key)
            const isPromoted = promotedRoundKey === l.key
            return (
              <button
                type="button"
                key={l.key}
                className={`round-box round-managed-hover absolute left-1 right-1 ${surface.className} ${l.dimmed ? 'dimmed' : ''} ${roundBorderAlways ? 'always-border' : ''} ${isPromoted ? 'round-promoted' : ''}`}
                style={{
                  ...surface.style,
                  zIndex: p?.zIndex ?? 1,
                }}
                onFocus={(e) => {
                  setPromotedRoundKey(l.key)
                  const rect = e.currentTarget.getBoundingClientRect()
                  handleHover(l.round, rect.left + rect.width / 2, rect.top)
                }}
                onBlur={() => {
                  setPromotedRoundKey(null)
                  onLeave()
                }}
                onClick={(e) => {
                  // 键盘激活(e.detail === 0)打开焦点所在轮；鼠标点击按就近文字行命中目标轮。
                  const container = e.currentTarget.parentElement
                  const matched = e.detail !== 0 && container ? resolveRoundAtClientY(container, e.clientY) : null
                  handleOpenDetail(matched ? matched.layout.round : l.round, e.currentTarget)
                }}
              >
                <RangeDecoration above={geometry.above} below={geometry.below} />
                <span className="sr-only">{tournament.abbreviation} {l.round.abbreviation}</span>
              </button>
            )
          })}
        </div>
        {/* 标题层(z-30)：纯白字 + 投影 + 自动换行，无灰底，指针穿透到下方就近命中逻辑 */}
        <div className="pointer-events-none absolute inset-0" style={{ zIndex: 30 }}>
          {renderedRounds.map(({ layout: l, geometry }) => {
            if (l.dimmed) return null
            const p = placements.get(l.key)
            const labelY = p?.labelY ?? l.paintTop + 16
            const isPromoted = promotedRoundKey === l.key
            return (
              <span
                key={l.key}
                className={`round-box-text absolute left-1 right-1 ${isPromoted ? 'is-active' : ''}`}
                style={{ top: labelY, transform: 'translateY(-50%)' }}
              >
                {geometry.above && <span aria-hidden className="overflow-marker-arrow mr-1">↑</span>}
                {tournament.abbreviation} {l.round.abbreviation}
              </span>
            )
          })}
        </div>
      </div>
    )
  }

  // mode === 'type'
  const weighted = (rfAvg: number | null, lnAvg: number | null): number | null => {
    const rf = rfAvg !== null ? project(rfAvg, 'rf') : null
    const ln = lnAvg !== null ? project(lnAvg, 'ln') : null
    return rf !== null && ln !== null ? rf + (ln - rf) * (2 / 3) : rf ?? ln
  }
  // label 是框面显示名:多 TB 轮按 slot 拆框时为槽位名(SHOWTB 等),其余等于 type。
  const allTypeBoxes: { round: Round; type: string; label: string; adjustedAvg: number; roundKey: string; displayValue?: number }[] = []
  for (const [roundIdx, round] of visibleRounds.entries()) {
    const roundKey = `${round.id}-${roundIdx}`
    const types = getUniqueTypes(round)
    for (const type of types) {
      if (type === 'EX') continue
      const typeMaps = countableMaps(round.maps).filter((m) => m.type === type && !isExMap(m))
      if (typeMaps.length === 0) continue
      // TB 的 RF 和 LN 投影后按 1:2 加权。
      // 缺 LN 值时退化到 RF only;站长填 typeDifficulties 时同理两侧平均。
      // 一轮多张 TB 型图(如 TB + SHOWTB)时按 slot 各自成框,沿用同一加权(用户要求);
      // 单张时保持聚合显示 "TB"。全部无有效值才退化到 typeDifficulties 单框。
      if (type === 'TB') {
        const avgOf = (maps: typeof typeMaps): number | null => {
          const rfVals = maps.map((m) => m.difficulty).filter((d) => d > 0)
          const lnVals = maps.map((m) => m.difficultyLn ?? 0).filter((d) => d > 0)
          const rfAvg = rfVals.length > 0 ? rfVals.reduce((s, d) => s + d, 0) / rfVals.length : null
          const lnAvg = lnVals.length > 0 ? lnVals.reduce((s, d) => s + d, 0) / lnVals.length : null
          return weighted(rfAvg, lnAvg)
        }
        let pushed = 0
        if (typeMaps.length > 1) {
          const bySlot = new Map<string, typeof typeMaps>()
          for (const m of typeMaps) {
            const slot = m.slot || 'TB'
            const arr = bySlot.get(slot)
            if (arr) arr.push(m)
            else bySlot.set(slot, [m])
          }
          for (const [slot, maps] of bySlot) {
            const adjustedAvg = avgOf(maps)
            if (adjustedAvg === null) continue
            allTypeBoxes.push({ round, type, label: slot, adjustedAvg, roundKey })
            pushed++
          }
        } else {
          const adjustedAvg = avgOf(typeMaps)
          if (adjustedAvg !== null) {
            allTypeBoxes.push({ round, type, label: type, adjustedAvg, roundKey })
            pushed++
          }
        }
        if (pushed === 0) {
          const td = round.typeDifficulties?.[type]
          const rfAvg = td?.rf && td.rf > 0 ? td.rf : null
          const lnAvg = td?.ln && td.ln > 0 ? td.ln : null
          const adjustedAvg = weighted(rfAvg, lnAvg)
          if (adjustedAvg !== null) allTypeBoxes.push({ round, type, label: type, adjustedAvg, roundKey })
        }
        continue
      }

      // HB 特判:与 TB 同样 rf(difficulty) / ln(difficultyLn) 两侧,偏 ln 2/3。
      // 缺 ln 就退化到纯 rf。fallback 到 typeDifficulties.HB。
      if (type === 'HB') {
        const rfVals = typeMaps.map((m) => m.difficulty).filter((d) => d > 0)
        const lnVals = typeMaps.map((m) => m.difficultyLn ?? 0).filter((d) => d > 0)
        let rfAvg: number | null = null
        let lnAvg: number | null = null
        if (rfVals.length > 0) rfAvg = rfVals.reduce((s, d) => s + d, 0) / rfVals.length
        if (lnVals.length > 0) lnAvg = lnVals.reduce((s, d) => s + d, 0) / lnVals.length
        if (rfAvg === null && lnAvg === null) {
          const td = round.typeDifficulties?.[type]
          if (td?.rf && td.rf > 0) rfAvg = td.rf
          if (td?.ln && td.ln > 0) lnAvg = td.ln
        }
        const adjustedAvg = weighted(rfAvg, lnAvg)
        if (adjustedAvg === null) continue
        allTypeBoxes.push({ round, type, label: type, adjustedAvg, roundKey })
        continue
      }

      const diffs = typeMaps.map((m) => (isLnBased(m) ? getLnDiff(m) : m.difficulty)).filter((d) => d > 0)
      const typeIsLn = typeMaps.some((m) => isLnBased(m))
      let typeAvg: number | null = null
      if (diffs.length > 0) {
        typeAvg = diffs.reduce((s, d) => s + d, 0) / diffs.length
      } else {
        // 谱面难度全是 0,fallback 到 round.typeDifficulties 站长填的值
        const td = round.typeDifficulties?.[type]
        const stored = typeIsLn ? (td?.ln ?? td?.rf) : (td?.rf ?? td?.ln)
        if (stored && stored > 0) typeAvg = stored
      }
      if (typeAvg === null) continue
      const adjustedAvg = project(typeAvg, typeIsLn ? 'ln' : 'rf')
      allTypeBoxes.push({ round, type, label: type, adjustedAvg, roundKey, displayValue: typeAvg })
    }

    // EX 独立成框：本轮所有 EX 槽位（底层为 RC/LN/HB）按各自键型投影后合并取平均，
    // 与常规键型框分开计算并独立渲染为 "{tournament} {round} EX"。
    const exMaps = round.maps.filter(isExMap)
    if (exMaps.length > 0) {
      const exAvg = computeExBoxAverage(exMaps, axis)
      if (exAvg !== null) {
        allTypeBoxes.push({ round, type: 'EX', label: 'EX', adjustedAvg: exAvg, roundKey })
      }
    }
  }

  // N-way 重叠分组:把 |adjustedAvg 差| < 0.05 的相邻 box 连成一组,组内每个 box
  // 拿到 (idx, size),渲染时按 idx/size 等分列宽。这样 3/4-way 也不会互相吞键。
  // 旧实现是 2-way pair-wise,3 个挤一起会有两个 idx=1 互相覆盖,hover 显示错的那个。
  const overlapInfo = new Map<string, { idx: number; size: number }>()
  {
    const sorted = allTypeBoxes
      .map((b, i) => ({ ...b, _i: i }))
      .sort((a, b) => a.adjustedAvg - b.adjustedAvg)
    let i = 0
    while (i < sorted.length) {
      let j = i + 1
      while (j < sorted.length && Math.abs(sorted[j].adjustedAvg - sorted[i].adjustedAvg) < 0.05) j++
      const size = j - i
      if (size > 1) {
        for (let k = i; k < j; k++) {
          const key = `${sorted[k].roundKey}-${sorted[k].label}`
          overlapInfo.set(key, { idx: k - i, size })
        }
      }
      i = j
    }
  }

  // 按投影后的坐标判断超界，保留原位置用于排序。
  const bandItems: BandItem[] = []
  for (const b of allTypeBoxes) {
    if (b.adjustedAvg > bounds.max) {
      bandItems.push({
        key: `${b.roundKey}-${b.label}-band`,
        round: b.round,
        type: b.type,
        label: b.label,
        sortValue: b.adjustedAvg,
        displayValue: b.displayValue ?? axis.rfAt(b.adjustedAvg),
        dimmed: !!(activeFilter && activeFilter !== b.type),
      })
    }
  }

  return (
    <div className={`relative shrink-0 transition-colors duration-150 ${laneHoverClass}`} style={{ width: columnWidth }} onMouseEnter={handleEnterColumn}>
      {columnHeader}
      {/* 超界带:与 tournament 分支一致——随内容滚动不 sticky,z-35 低于列头,滚过头被列头盖住。 */}
      <div className="absolute top-8 left-0 right-0 h-8 pointer-events-none" style={{ zIndex: 35 }}>
        <OverflowBand items={bandItems} bordered={roundBorderAlways} onHover={handleHover} onLeave={onLeave} onOpenDetail={handleOpenDetail} />
      </div>
      {/* 框体层:z-10 独立层叠上下文。 */}
      <div className="absolute inset-0" style={{ zIndex: 10 }}>
        {allTypeBoxes.map(({ round, type, label, adjustedAvg, roundKey }) => {
          // 超界标量完全由顶部熔岩按钮承担；裁切后的残片会被 min-height 撑成第二个框。
          if (adjustedAvg > bounds.max) return null
          const anchorY = yForDifficulty(adjustedAvg, plotHeight, bounds)
          const boxH = BOX_HEIGHT_TYPE
          const scalar = computeScalarGeometry(anchorY, boxH, plotHeight)
          const isDimmed = activeFilter && activeFilter !== type
          const color = getDifficultyColor(axis.rfAt(adjustedAvg))
          const key = `${roundKey}-${label}`
          const info = overlapInfo.get(key)
          // 重叠时把可用区间(cellWidth - 8px,两侧各留 4px)等分 N,box 变窄不撑总宽。
          const left = info
            ? `calc(4px + (100% - 8px) * ${info.idx / info.size})`
            : '4px'
          const right = info
            ? `calc(4px + (100% - 8px) * ${(info.size - info.idx - 1) / info.size})`
            : '4px'
          // 完全在绘图区外:不渲染普通框体,只留超界带按钮(above 时)。
          if (scalar.fullyOutside) return null
          const paintHeight = scalar.paintBottom - scalar.paintTop

          return (
            <button
              type="button"
              key={key}
              className={`round-box absolute ${isDimmed ? 'dimmed' : ''} ${roundBorderAlways ? 'always-border' : ''} ${adjustedAvg < bounds.min ? 'overflow-cropped-bottom' : ''}`}
              style={{
                top: scalar.paintTop,
                // 最小点击高度只改绘制外观,不改变锚点。
                height: Math.max(paintHeight, boxH),
                background: color,
                fontSize: '10px',
                left,
                right,
              }}
              onMouseEnter={(e) => handleHover(round, e.clientX, e.clientY, type, label && label !== type ? label : undefined)}
              onMouseLeave={onLeave}
              // type 分支左键打开该框所属轮次的详情(不改变原始数据)。
              onClick={(e) => handleOpenDetail(round, e.currentTarget)}
            >
              <span className="truncate block w-full text-center">
                {tournament.abbreviation} {round.abbreviation} {label}
              </span>
              {adjustedAvg < bounds.min && <span aria-hidden className="overflow-edge-bottom" />}
            </button>
          )
        })}
      </div>
    </div>
  )
})

function getUniqueTypes(round: Round): string[] {
  const seen = new Set<string>()
  return round.maps
    .filter((m) => !isExMap(m))
    .map((m) => m.type)
    .filter((t) => {
      if (seen.has(t)) return false
      seen.add(t)
      return true
    })
}
