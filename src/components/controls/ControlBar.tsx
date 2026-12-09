'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useViewStore } from '@/stores/viewStore'
import type { SortMode } from '@/stores/viewStore'
import { usePrefsStore } from '@/stores/prefsStore'
import { tournaments } from '@/generated/tournaments'
import { useT } from '@/lib/i18n'
import { LN_TOP_DAN, RF_TOP_DAN } from '@/lib/ladderAxis'
import { ArrowUpDownIcon, SlidersIcon, XIcon } from '@/components/ui/Icons'
import reformDanData from '@data/scales/reform-dan.json'
import lnDanData from '@data/scales/ln-dan.json'

const COMMON_ROUNDS = ['Qual', 'RO32', 'RO16', 'QF', 'SF', 'F', 'GF']
const isAnchor = ({ id, numericValue }: { id: string; numericValue: number }) =>
  id === 'zeta+' || id === 'ln16+' || numericValue === LADDER_TOP_DAN
  || (numericValue >= 1 && numericValue <= LADDER_TOP_DAN && Number.isInteger(numericValue))
const rfAnchors = reformDanData.levels.filter(isAnchor).reverse()
const lnAnchors = lnDanData.levels.filter(isAnchor).reverse()
function fineAnchors(levels: typeof rfAnchors) {
  const variants = levels.filter(level => level.numericValue >= 1 && !isAnchor(level))
  const halfSteps = levels.filter(level => Number.isInteger(level.numericValue) && level.numericValue + 0.5 <= LADDER_TOP_DAN)
    .map(level => ({ id: `${level.id}-half`, name: `${level.name}.5`, numericValue: level.numericValue + 0.5 }))
  return [...variants, ...halfSteps].sort((a, b) => a.numericValue - b.numericValue)
}
const rfFineAnchors = fineAnchors(reformDanData.levels)
const lnFineAnchors = fineAnchors(lnDanData.levels)
const axisSelectClass = 'rounded border border-gray-300 bg-white px-1 py-1 text-xs text-indigo-700 dark:border-neutral-700 dark:bg-neutral-800 dark:text-indigo-300'

function buildAnchors(levels: { id: string; name: string; numericValue: number }[], maxDan: number) {
  const isMajor = ({ id, numericValue }: { id: string; numericValue: number }) =>
    numericValue <= maxDan &&
    (id === 'zeta+' || id === 'ln16+' || numericValue === maxDan || (numericValue >= 1 && Number.isInteger(numericValue)))

  const majors = levels.filter(isMajor).reverse()
  const variants = levels.filter((level) => level.numericValue >= 1 && level.numericValue <= maxDan && !isMajor(level))
  const halfSteps = levels
    .filter((level) => Number.isInteger(level.numericValue) && level.numericValue + 0.5 <= maxDan)
    .map((level) => ({ id: `${level.id}-half`, name: `${level.name}.5`, numericValue: level.numericValue + 0.5 }))
  const fines = [...variants, ...halfSteps].sort((a, b) => a.numericValue - b.numericValue)
  return { majors, fines }
}

const { majors: rfAnchors, fines: rfFineAnchors } = buildAnchors(reformDanData.levels, RF_TOP_DAN)
const { majors: lnAnchors, fines: lnFineAnchors } = buildAnchors(lnDanData.levels, LN_TOP_DAN)

function formatAnchor(side: 'rf' | 'ln', value: number): string {
  const list = side === 'rf' ? reformDanData.levels : lnDanData.levels
  const hit = list.find((l) => l.numericValue === value)
  if (hit) return `${side === 'rf' ? 'RC' : 'LN'}${hit.name}`
  const base = list.find((l) => l.numericValue === Math.floor(value))
  if (base && value % 1 === 0.5) return `${side === 'rf' ? 'RC' : 'LN'}${base.name}.5`
  return `${side === 'rf' ? 'RC' : 'LN'}${value}`
}

const selectClass =
  'rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 transition focus:border-indigo-400 focus:outline-none dark:border-white/[0.08] dark:bg-[#0f121b] dark:text-slate-200'

export function ControlBar() {
  const {
    zoom, setZoom,
    columnWidth, setColumnWidth,
    rowHeight, setRowHeight,
    spacing, setSpacing, rfAnchor, setRfAnchor, lnAnchor, setLnAnchor,
    showHighRanks, toggleHighRanks,
    sortMode, setSortMode,
    hideQualifiers, setHideQualifiers,
    yearFilter, setYearFilter,
    roundFilter, setRoundFilter,
    roundBorderAlways, setRoundBorderAlways,
  } = useViewStore()
  const theme = usePrefsStore((s) => s.theme)
  const toggleTheme = usePrefsStore((s) => s.toggleTheme)
  const lang = usePrefsStore((s) => s.lang)
  const setLang = usePrefsStore((s) => s.setLang)
  const t = useT()

  const [settingsOpen, setSettingsOpen] = useState(false)
  const popoverRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!settingsOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setSettingsOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [settingsOpen])

  const availableYears = [...new Set(tournaments.map((item) => item.year).filter((y): y is number => !!y))].sort((a, b) => b - a)
  const presentRoundAbbrs = new Set(tournaments.flatMap((item) => item.rounds.map((r) => r.abbreviation)))
  const availableRounds = COMMON_ROUNDS.filter((r) => presentRoundAbbrs.has(r))

  const safeRfAnchor = Math.min(rfAnchor, RF_TOP_DAN)

  return (
    <footer className="relative z-30 flex min-h-[46px] shrink-0 flex-wrap items-center gap-2 border-t border-slate-200/80 bg-white/92 px-3 py-1.5 pr-24 backdrop-blur-xl sm:px-4 sm:pr-28 dark:border-white/[0.07] dark:bg-[#151926]/92">
      {/* Zoom stepper */}
      <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-white/[0.08] dark:bg-[#0f121b]">
        <button
          type="button"
          aria-label={t('control.zoom.out')}
          onClick={() => setZoom(Math.max(0.5, +(zoom - 0.1).toFixed(1)))}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-semibold text-slate-600 transition hover:bg-white hover:shadow-xs dark:text-slate-300 dark:hover:bg-white/10"
        >
          −
        </button>
        <span className="w-10 text-center font-mono text-[11px] font-medium tabular-nums text-slate-700 dark:text-slate-200">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          aria-label={t('control.zoom.in')}
          onClick={() => setZoom(Math.min(3, +(zoom + 0.1).toFixed(1)))}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-semibold text-slate-600 transition hover:bg-white hover:shadow-xs dark:text-slate-300 dark:hover:bg-white/10"
        >
          +
        </button>
      </div>

      {/* Sort dropdown */}
      <div className="flex items-center gap-1">
        <ArrowUpDownIcon size={13} className="hidden text-slate-400 sm:inline" />
        <select
          aria-label={t('control.sort.default')}
          value={sortMode}
          onChange={(e) => setSortMode(e.target.value as SortMode)}
          className={`${selectClass} ${
            sortMode !== 'default'
              ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-200'
              : ''
          }`}
        >
          <option value="default">{t('control.sort.default')}</option>
          <option value="difficulty-max-desc">{t('control.sort.maxDesc')}</option>
          <option value="difficulty-desc">{t('control.sort.diffDesc')}</option>
          <option value="difficulty-asc">{t('control.sort.diffAsc')}</option>
        </select>
      </div>

      {/* Year filter */}
      <select
        aria-label={t('control.year')}
        value={yearFilter ?? ''}
        onChange={(e) => setYearFilter(e.target.value ? Number(e.target.value) : null)}
        className={`${selectClass} ${
          yearFilter !== null
            ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-200'
            : ''
        }`}
      >
        <option value="">{t('control.year')}: {t('control.year.all')}</option>
        {availableYears.map((y) => (
          <option key={y} value={y}>{y}</option>
        ))}
      </select>

      {/* Round filter */}
      <select
        aria-label={t('control.round')}
        value={roundFilter ?? ''}
        onChange={(e) => setRoundFilter(e.target.value || null)}
        className={`${selectClass} ${
          roundFilter
            ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-200'
            : ''
        }`}
      >
        <option value="">{t('control.round')}: {t('control.round.all')}</option>
        {availableRounds.map((r) => (
          <option key={r} value={r}>{r}</option>
        ))}
      </select>

      {/* Display & Axis Settings Popover */}
      <div className="relative" ref={popoverRef}>
        <button
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          aria-expanded={settingsOpen}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
            settingsOpen
              ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:text-indigo-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-200'
          }`}
        >
          <SlidersIcon size={13} />
          <span>{t('control.settings')}</span>
          <span
            className={`hidden rounded px-1.5 py-0.2 font-mono text-[10px] sm:inline ${
              settingsOpen
                ? 'bg-white/20 text-white'
                : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200'
            }`}
          >
            {formatAnchor('rf', safeRfAnchor)}={formatAnchor('ln', lnAnchor)} ·{' '}
            {spacing === 'rate' ? t('control.spacing.shortRate') : t('control.spacing.shortLinear')}
          </span>
        </button>

        {settingsOpen && (
          <div className="absolute bottom-11 left-0 z-50 w-[min(336px,calc(100vw-24px))] rounded-2xl border border-slate-200/90 bg-white/98 p-4 shadow-[0_18px_48px_rgba(15,23,42,0.18)] backdrop-blur-xl dark:border-white/10 dark:bg-[#191f2e]/98 dark:shadow-[0_20px_50px_rgba(0,0,0,0.5)]">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900 dark:text-white">{t('control.settingsTitle')}</span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label={t('roundDetail.close')}
                className="inline-flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <XIcon size={14} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="flex items-center gap-3">
                <span className="w-12 shrink-0 text-slate-500 dark:text-slate-400">{t('control.columnWidth')}</span>
                <input
                  type="range"
                  min={80}
                  max={280}
                  value={columnWidth}
                  onChange={(e) => setColumnWidth(Number(e.target.value))}
                  className="h-1 flex-1 accent-indigo-600"
                />
                <span className="w-9 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">{columnWidth}</span>
              </label>

              <label className="flex items-center gap-3">
                <span className="w-12 shrink-0 text-slate-500 dark:text-slate-400">{t('control.rowHeight')}</span>
                <input
                  type="range"
                  min={20}
                  max={200}
                  value={rowHeight}
                  onChange={(e) => setRowHeight(Number(e.target.value))}
                  className="h-1 flex-1 accent-indigo-600"
                />
                <span className="w-9 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">{rowHeight}</span>
              </label>

              <div className="border-t border-slate-100 pt-3 dark:border-white/[0.07]" role="group" aria-label={t('control.rfLnAlign')}>
                <div className="mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">{t('control.rfLnAlign')}</div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label={t('control.align.rc')}
                    value={safeRfAnchor}
                    onChange={(e) => setRfAnchor(Number(e.target.value))}
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs text-indigo-700 dark:border-white/10 dark:bg-[#0f121b] dark:text-indigo-300"
                  >
                    {rfAnchors.map((level) => (
                      <option key={level.id} value={level.numericValue}>RC{level.name}</option>
                    ))}
                    <optgroup label="− / + / .5">
                      {rfFineAnchors.map((level) => (
                        <option key={level.id} value={level.numericValue}>RC{level.name}</option>
                      ))}
                    </optgroup>
                  </select>
                  <span aria-hidden className="font-mono text-slate-400">=</span>
                  <select
                    aria-label={t('control.align.ln')}
                    value={lnAnchor}
                    onChange={(e) => setLnAnchor(Number(e.target.value))}
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs text-indigo-700 dark:border-white/10 dark:bg-[#0f121b] dark:text-indigo-300"
                  >
                    {lnAnchors.map((level) => (
                      <option key={level.id} value={level.numericValue}>LN{level.name}</option>
                    ))}
                    <optgroup label="− / + / .5">
                      {lnFineAnchors.map((level) => (
                        <option key={level.id} value={level.numericValue}>LN{level.name}</option>
                      ))}
                    </optgroup>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setSpacing(spacing === 'rate' ? 'linear' : 'rate')}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                >
                  {t('control.spacing')}: {spacing === 'rate' ? t('control.spacing.shortRate') : t('control.spacing.shortLinear')}
                </button>
                <button
                  type="button"
                  aria-pressed={showHighRanks}
                  title={t('control.highRanks.hint')}
                  onClick={toggleHighRanks}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                    showHighRanks
                      ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/20 dark:text-indigo-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  }`}
                >
                  {showHighRanks ? t('control.hideHighRanks') : t('control.showHighRanks')}
                </button>
                <button
                  type="button"
                  onClick={() => setHideQualifiers(!hideQualifiers)}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                    hideQualifiers
                      ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/20 dark:text-amber-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  }`}
                >
                  {hideQualifiers ? t('control.qual.hide') : t('control.qual.show')}
                </button>
                <button
                  type="button"
                  title={t('control.borderAlways.title')}
                  onClick={() => setRoundBorderAlways(!roundBorderAlways)}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                    roundBorderAlways
                      ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/20 dark:text-indigo-200'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200'
                  }`}
                >
                  {roundBorderAlways ? t('control.borderAlways.on') : t('control.borderAlways.off')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right utilities */}
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
          className="rounded-lg border border-slate-200 px-2 py-1 font-mono text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 dark:border-white/[0.08] dark:text-slate-300 dark:hover:bg-white/[0.06]"
          title={lang === 'zh' ? t('control.lang.toEn') : t('control.lang.toZh')}
          aria-label={t('control.lang.aria')}
        >
          {lang === 'zh' ? t('control.lang.en') : t('control.lang.zh')}
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          className="hidden rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50 md:inline-flex dark:border-white/[0.08] dark:text-slate-300 dark:hover:bg-white/[0.06]"
          title={theme === 'dark' ? t('control.theme.toLight') : t('control.theme.toDark')}
          aria-label={t('control.theme.aria')}
        >
          {theme === 'dark' ? t('control.theme.dark') : t('control.theme.light')}
        </button>

        <Link
          href="/admin"
          className="hidden rounded-lg px-2 py-1 text-xs text-slate-400 transition hover:text-indigo-600 sm:inline-block dark:hover:text-indigo-300"
        >
          {t('header.nav.admin')}
        </Link>

        <span className="hidden font-mono text-[11px] text-slate-400 xl:block dark:text-slate-500">
          {t('control.version')}
        </span>
      </div>
    </footer>
  )
}
