'use client'

import { useCallback, useEffect, useState } from 'react'
import { useT } from '@/lib/i18n'
import { WELCOME_LINES } from '@/lib/welcomeText'
import { FourKeyEmblem, InfoIcon, XIcon } from '@/components/ui/Icons'

const DISMISS_KEY = 'welcome-dismissed-v1'

export function WelcomeModal() {
  const t = useT()
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const [dontShowAgain, setDontShowAgain] = useState(false)

  useEffect(() => {
    let dismissed = false
    try {
      dismissed = localStorage.getItem(DISMISS_KEY) === '1'
    } catch {
      dismissed = false
    }
    queueMicrotask(() => {
      setMounted(true)
      if (!dismissed) setOpen(true)
    })
  }, [])

  const close = useCallback(() => {
    setOpen(false)
    if (dontShowAgain) {
      try {
        localStorage.setItem(DISMISS_KEY, '1')
      } catch {
        /* 记不住就算了，下次还会弹 */
      }
    }
  }, [dontShowAgain])

  const reopen = useCallback(() => {
    setDontShowAgain(false)
    setOpen(true)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  if (!mounted) return null

  const [title, ...paragraphs] = WELCOME_LINES

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-[2px] sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="welcome-modal-title"
          onClick={close}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-white/10 dark:bg-[#171c29]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-slate-100 px-5 py-3.5 dark:border-white/[0.07]">
              <FourKeyEmblem className="h-6 w-6 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <h2 id="welcome-modal-title" className="flex-1 text-base font-bold text-slate-900 dark:text-white">
                {title}
              </h2>
              <button
                type="button"
                onClick={close}
                aria-label={t('welcome.close')}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <XIcon size={16} />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm leading-7 text-slate-600 dark:text-slate-300">
              {paragraphs.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-5 py-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
              <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={dontShowAgain}
                  onChange={(e) => setDontShowAgain(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
                {t('welcome.dontShowAgain')}
              </label>
              <button
                type="button"
                onClick={close}
                className="rounded-xl bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-500"
              >
                {t('welcome.start')}
              </button>
            </div>
          </div>
        </div>
      )}

      {!open && (
        <button
          type="button"
          onClick={reopen}
          className="fixed bottom-2 right-3 z-40 inline-flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white/92 px-2.5 py-1 text-xs font-medium text-slate-600 shadow-sm backdrop-blur-md transition hover:border-indigo-300 hover:text-indigo-600 dark:border-white/[0.09] dark:bg-[#191f2e]/92 dark:text-slate-300 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300"
        >
          <InfoIcon size={12} />
          {t('welcome.reopen')}
        </button>
      )}
    </>
  )
}
