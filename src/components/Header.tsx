'use client'

import Link from 'next/link'
import { PlayerAvatar } from '@/components/PlayerAvatar'
import {
  DownloadIcon,
  FourKeyEmblem,
  MessageIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
} from '@/components/ui/Icons'
import { useViewStore } from '@/stores/viewStore'
import { usePrefsStore } from '@/stores/prefsStore'
import { tournaments } from '@/generated/tournaments'
import { useT, type MessageKey } from '@/lib/i18n'
import { isExMap } from '@/lib/difficultyCount'
import { getPatternFamilyTheme } from '@/lib/patternTheme'

const VIEW_MODES = [
  { key: 'tournament' as const, labelKey: 'header.viewMode.tournament' as MessageKey },
  { key: 'round' as const, labelKey: 'header.viewMode.round' as MessageKey },
  { key: 'type' as const, labelKey: 'header.viewMode.type' as MessageKey },
]

const STANDARD_TYPES = ['RC', 'HB', 'LN', 'SV', 'TB', 'EX']

function getAllTypes(): string[] {
  const seen = new Set<string>()
  for (const t of tournaments) {
    for (const r of t.rounds) {
      for (const m of r.maps) {
        seen.add(m.type)
        if (isExMap(m)) seen.add('EX')
      }
    }
  }
  const standard = STANDARD_TYPES.filter((t) => seen.has(t))
  const custom = [...seen].filter((t) => !STANDARD_TYPES.includes(t)).sort()
  return [...standard, ...custom]
}

const allTypes = getAllTypes()

export function Header() {
  const { mode, setMode, activeFilter, setActiveFilter, searchQuery, setSearchQuery } = useViewStore()
  const theme = usePrefsStore((s) => s.theme)
  const toggleTheme = usePrefsStore((s) => s.toggleTheme)
  const t = useT()

  return (
    <header className="ladder-header relative z-40 shrink-0 border-b border-slate-200/80 bg-white/88 backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#151926]/90">
      <div className="flex min-h-14 flex-wrap items-center gap-2 px-3 py-1.5 sm:gap-2.5 sm:px-4 2xl:flex-nowrap 2xl:py-0">
        {/* Brand + 4K emblem */}
        <h1 className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 sm:text-[15px] dark:text-white">
          <FourKeyEmblem className="h-7 w-7 text-indigo-600 dark:text-indigo-400" />
          <span>
            <span className="text-indigo-600 dark:text-indigo-400">{t('header.brand')}</span>
            <span className="hidden sm:inline">{t('header.titleFull')}</span>
            <span className="sm:hidden">{t('header.titleCompact')}</span>
          </span>
        </h1>

        {/* Segmented Mode Switcher */}
        <div
          role="group"
          aria-label={t('header.viewMode.tournament')}
          className="flex items-center rounded-xl bg-slate-100 p-0.5 sm:ml-1 dark:bg-[#0d1018]"
        >
          {VIEW_MODES.map((vm) => {
            const active = mode === vm.key
            return (
              <button
                key={vm.key}
                type="button"
                aria-pressed={active}
                onClick={() => setMode(vm.key)}
                className={`rounded-[10px] px-2.5 py-1 text-xs font-semibold transition-all whitespace-nowrap ${
                  active
                    ? 'bg-white text-indigo-600 shadow-xs dark:bg-[#22283a] dark:text-indigo-300'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {t(vm.labelKey)}
              </button>
            )
          })}
        </div>

        <div className="hidden h-5 w-px bg-slate-200 sm:block dark:bg-white/[0.08]" />

        {/* Unified 4K Family Filter Pills */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            aria-pressed={!activeFilter}
            onClick={() => setActiveFilter(null)}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
              !activeFilter
                ? 'bg-slate-900 text-white shadow-xs dark:bg-slate-100 dark:text-slate-950'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            {t('header.filter.all')}
          </button>
          {allTypes.map((f) => {
            const fam = getPatternFamilyTheme(f)
            const active = activeFilter === f
            return (
              <button
                key={f}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveFilter(active ? null : f)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold transition ${
                  active
                    ? `${fam.badgeClass} shadow-xs`
                    : 'border-transparent text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
                }`}
              >
                <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: fam.hex }} />
                {f}
              </button>
            )
          })}
        </div>

        {/* Right utilities & primary navigation */}
        <div className="ml-auto flex flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="relative">
            <SearchIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              placeholder={t('header.search.placeholder')}
              aria-label={t('header.search.label')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-44 rounded-xl border border-slate-200 bg-slate-50/90 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 transition focus:border-indigo-400 focus:bg-white focus:outline-none sm:w-56 dark:border-white/[0.08] dark:bg-[#0f121b] dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-indigo-400"
            />
          </div>

          <Link
            href="/download"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(99,102,241,0.28)] transition hover:bg-indigo-500 whitespace-nowrap"
          >
            <DownloadIcon size={13} />
            {t('header.nav.download')}
          </Link>

          <Link
            href="/feedback"
            prefetch={false}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap dark:border-white/[0.08] dark:text-slate-300 dark:hover:bg-white/[0.05]"
          >
            <MessageIcon size={13} />
            {t('header.nav.feedback')}
          </Link>

          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? t('control.theme.toLight') : t('control.theme.toDark')}
            aria-label={t('control.theme.aria')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 text-slate-500 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-white/[0.08] dark:text-slate-300 dark:hover:bg-white/[0.06]"
          >
            {theme === 'dark' ? <SunIcon size={14} /> : <MoonIcon size={14} />}
          </button>

          <div className="scale-90">
            <PlayerAvatar />
          </div>
        </div>
      </div>
    </header>
  )
}
