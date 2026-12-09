'use client'

import Link from 'next/link'
import { PlayerAvatar } from '@/components/PlayerAvatar'
import { FourKeyEmblem, MoonIcon, SunIcon } from '@/components/ui/Icons'
import { usePrefsStore } from '@/stores/prefsStore'
import { useT } from '@/lib/i18n'

/**
 * 下载页 / 反馈页共用的统一顶栏（与主页 C 方案顶栏保持同一视觉骨架，补齐明暗与中英切换）。
 */
export function SiteSubHeader({ active }: { active: 'download' | 'feedback' }) {
  const t = useT()
  const theme = usePrefsStore((s) => s.theme)
  const toggleTheme = usePrefsStore((s) => s.toggleTheme)
  const lang = usePrefsStore((s) => s.lang)
  const setLang = usePrefsStore((s) => s.setLang)

  return (
    <header className="ladder-header sticky top-0 z-40 shrink-0 border-b border-slate-200/80 bg-white/88 backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#151926]/90">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
        <Link href="/" className="group flex shrink-0 items-center gap-2">
          <FourKeyEmblem className="h-7 w-7 text-indigo-600 transition-transform group-hover:scale-105 dark:text-indigo-400" />
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            {t('header.brand')} <span className="text-indigo-600 dark:text-indigo-400">Ladder</span>
          </span>
        </Link>

        <nav className="ml-1 flex items-center rounded-xl bg-slate-100 p-0.5 dark:bg-[#0d1018]">
          <Link
            href="/"
            className="rounded-[10px] px-3 py-1 text-xs font-semibold text-slate-500 transition hover:text-slate-900 dark:text-slate-400 dark:hover:text-white whitespace-nowrap"
          >
            {t('nav.ladder')}
          </Link>
          <Link
            href="/download"
            className={`rounded-[10px] px-3 py-1 text-xs font-semibold transition whitespace-nowrap ${
              active === 'download'
                ? 'bg-white text-indigo-600 shadow-xs dark:bg-[#22283a] dark:text-indigo-300'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {t('header.nav.download')}
          </Link>
          <Link
            href="/feedback"
            prefetch={false}
            className={`rounded-[10px] px-3 py-1 text-xs font-semibold transition whitespace-nowrap ${
              active === 'feedback'
                ? 'bg-white text-indigo-600 shadow-xs dark:bg-[#22283a] dark:text-indigo-300'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {t('header.nav.feedback')}
          </Link>
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
            title={lang === 'zh' ? t('control.lang.toEn') : t('control.lang.toZh')}
            aria-label={t('control.lang.aria')}
            className="inline-flex h-8 items-center rounded-xl border border-slate-200 px-2.5 font-mono text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-white/[0.08] dark:text-slate-300 dark:hover:bg-white/[0.06]"
          >
            {lang === 'zh' ? t('control.lang.en') : t('control.lang.zh')}
          </button>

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
