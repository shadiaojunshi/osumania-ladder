'use client'

import { useEffect, useMemo, useState } from 'react'
import { tournaments } from '@/generated/tournaments'
import { buildMapBrowserRows, browserOptionGroups, browserRowTarget, type MapBrowserRow } from '@/lib/mapBrowserRows'
import { isUsableBeatmapId } from '@/lib/beatmapIds'
import { getPatternFamilyTheme } from '@/lib/patternTheme'
import { getDifficultyColor } from '@/lib/difficulty'
import { usePrefsStore } from '@/stores/prefsStore'
import { SiteSubHeader } from '@/components/SiteSubHeader'
import { FeedbackForm } from '@/components/feedback/FeedbackForm'
import { TextFeedbackForm } from '@/components/feedback/TextFeedbackForm'
import { MessageIcon, SearchIcon, SlidersIcon } from '@/components/ui/Icons'

const allRows = buildMapBrowserRows(tournaments)
const PAGE_SIZE = 40

export default function FeedbackPage() {
  const english = usePrefsStore((s) => s.lang) === 'en'
  const tr = (zh: string, en: string) => (english ? en : zh)
  const [realType, setRealType] = useState('')
  const [tournamentId, setTournamentId] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<MapBrowserRow | null>(null)
  const [unboundFrom, setUnboundFrom] = useState('')
  const select = (row: MapBrowserRow) => {
    setSelected(row)
    setUnboundFrom('')
  }
  const [mode, setMode] = useState<'text' | 'map'>('text')
  const [contextError, setContextError] = useState(false)

  const groups = browserOptionGroups(allRows, tr('其他', 'Other'))
  const rows = useMemo(
    () =>
      allRows.filter(
        (row) =>
          (!realType || row.realType === realType) &&
          (!tournamentId || row.tournamentId === tournamentId) &&
          (!search || `${row.name} ${row.slot} ${row.roundName} ${row.beatmapId ?? ''}`.toLowerCase().includes(search.toLowerCase())),
      ),
    [realType, tournamentId, search],
  )
  const available = useMemo(
    () => new Set(allRows.filter((r) => !realType || r.realType === realType).map((r) => r.tournamentId)),
    [realType],
  )

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (!params.has('tournamentId')) return
    const matches = allRows.filter(
      (r) =>
        r.tournamentId === params.get('tournamentId') &&
        r.roundId === params.get('roundId') &&
        r.slot === params.get('slot') &&
        (!params.get('beatmapId') || String(r.beatmapId) === params.get('beatmapId')),
    )
    queueMicrotask(() => {
      if (matches.length === 1) {
        setSelected(matches[0])
        setTournamentId(matches[0].tournamentId)
        setMode('map')
      } else {
        setContextError(true)
      }
    })
  }, [])

  const selectClass =
    'min-w-0 w-full rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs text-slate-800 transition focus:border-indigo-400 focus:bg-white focus:outline-none dark:border-white/[0.08] dark:bg-[#0f121b] dark:text-slate-100 dark:focus:border-indigo-400'

  return (
    <div className="min-h-screen bg-[#f5f7fb] text-slate-900 dark:bg-[#10131c] dark:text-slate-100">
      <SiteSubHeader active="feedback" />

      {/* Hero header */}
      <section className="border-b border-slate-200/80 bg-white dark:border-white/[0.07] dark:bg-[#141825]">
        <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                <MessageIcon size={12} />
                {tr('社区勘误与建议', 'Community Feedback')}
              </div>
              <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px] dark:text-white">
                {tr('让难度与键型更准确', 'Help refine the ladder')}
              </h1>
              <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                {tr(
                  '可以直接留言，也可以在下方找到具体谱面，建议修改真实键型、槽位难度或整轮参考难度。所有人都可以参与。',
                  'Leave general feedback directly, or find a beatmap below to suggest its pattern, difficulty, or round reference difficulty. Everyone can contribute.',
                )}
              </p>
            </div>

            {/* Segmented Mode Switch */}
            <div className="flex shrink-0 items-center gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-[#0d1018]">
                <button
                  type="button"
                  aria-pressed={mode === 'text'}
                  onClick={() => setMode('text')}
                  className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-semibold transition ${
                    mode === 'text'
                      ? 'bg-white text-indigo-600 shadow-xs dark:bg-[#22283a] dark:text-indigo-300'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <MessageIcon size={13} />
                  {tr('直接写反馈', 'Write feedback')}
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'map'}
                  onClick={() => setMode('map')}
                  className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-xs font-semibold transition ${
                    mode === 'map'
                      ? 'bg-white text-indigo-600 shadow-xs dark:bg-[#22283a] dark:text-indigo-300'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <SlidersIcon size={13} />
                  {tr('选择谱面修改', 'Suggest map changes')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 pb-16 sm:px-6">
        {contextError && (
          <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            {tr('链接中的目标不存在或不唯一，请从下方列表重新选择。', 'The linked target is missing or ambiguous. Please select it from the list below.')}
          </p>
        )}

        {mode === 'text' && selected && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-4 py-2.5 text-xs text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200">
            <span>
              {tr('当前反馈已关联谱面：', 'Linked to map: ')}
              <strong>{selected.tournamentName} · {selected.roundName} · {selected.slot}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setUnboundFrom(`${selected.tournamentName} · ${selected.roundName} · ${selected.slot}`)
                setSelected(null)
              }}
              className="rounded-lg border border-indigo-300/80 bg-white px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-50 dark:border-indigo-400/30 dark:bg-white/10 dark:text-indigo-200"
            >
              {tr('取消关联谱面', 'Remove map context')}
            </button>
          </div>
        )}

        {mode === 'text' && !selected && unboundFrom && (
          <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            {tr(
              `已切换为不关联谱面的反馈。刚才针对「${unboundFrom}」写的内容仍保存在本机草稿里，重新选中该谱面就能继续；下面这张表单是空的。`,
              `Switched to feedback without a map. What you wrote for "${unboundFrom}" is still stored as a local draft — select that map again to continue. This form below is empty.`,
            )}
          </p>
        )}

        {mode === 'text' && (
          <TextFeedbackForm
            key={selected?.key ?? 'general'}
            target={selected ? browserRowTarget(selected) : undefined}
            heading={selected ? `${selected.tournamentName} · ${selected.roundName} · ${selected.slot}` : undefined}
          />
        )}

        {mode === 'map' && selected && (
          <FeedbackForm key={selected.key} row={selected} onClose={() => setSelected(null)} />
        )}

        {mode === 'map' && !selected && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-5 py-4 text-xs text-slate-500 dark:border-white/10 dark:bg-white/[0.02] dark:text-slate-400">
            {tr('请先在下方谱面目录中筛选并点击「建议修改」以打开表单。', 'Filter the beatmap directory below and click "Suggest" on any map to open the form.')}
          </div>
        )}

        {/* Map Browser Directory */}
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_4px_rgba(15,23,42,0.04)] dark:border-white/[0.08] dark:bg-[#171c29]">
          <div className="grid gap-3 border-b border-slate-100 bg-slate-50/70 p-4 sm:grid-cols-3 dark:border-white/[0.07] dark:bg-white/[0.02]">
            <select
              aria-label={tr('键型', 'Pattern')}
              className={selectClass}
              value={realType}
              onChange={(e) => {
                setRealType(e.target.value)
                setTournamentId('')
                setPage(0)
              }}
            >
              <option value="">{tr('所有键型', 'All patterns')}</option>
              {groups.map((g) => (
                <optgroup key={g.category} label={g.category}>
                  {g.options.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>

            <select
              aria-label={tr('比赛', 'Tournament')}
              className={selectClass}
              value={tournamentId}
              onChange={(e) => {
                setTournamentId(e.target.value)
                setPage(0)
              }}
            >
              <option value="">{tr('所有比赛', 'All tournaments')}</option>
              {tournaments
                .filter((t) => available.has(t.id))
                .map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
            </select>

            <div className="relative">
              <SearchIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                aria-label={tr('搜索谱面、轮次或 BID', 'Search map, round or BID')}
                placeholder={tr('搜索谱面、轮次或 BID', 'Search map, round or BID')}
                className={`${selectClass} pl-8`}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(0)
                }}
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-white/[0.06]">
            {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => {
              const fam = getPatternFamilyTheme(row.category)
              const primaryDiff = row.difficulty || row.difficultyLn || 0
              const isSelected = selected?.key === row.key
              return (
                <div
                  key={row.key}
                  className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                    isSelected
                      ? 'bg-indigo-50/70 dark:bg-indigo-500/12'
                      : 'hover:bg-slate-50/90 dark:hover:bg-white/[0.025]'
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className={`mt-0.5 inline-flex w-14 shrink-0 items-center justify-center rounded-md border py-0.5 font-mono text-[11px] font-semibold ${fam.badgeClass}`}>
                      {row.slot}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        {row.tournamentName} · {row.roundName}
                      </p>
                      <p className="mt-0.5 break-words text-sm font-medium text-slate-900 dark:text-slate-100">
                        {row.name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] font-medium text-slate-600 dark:bg-white/[0.07] dark:text-slate-300">
                          {row.realType || '—'}
                        </span>
                        {primaryDiff > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: getDifficultyColor(primaryDiff) }} />
                            {row.difficulty || '—'}
                            {row.difficultyLn ? ` / LN ${row.difficultyLn}` : ''}
                          </span>
                        )}
                        {isUsableBeatmapId(row.beatmapId) && <span>BID {row.beatmapId}</span>}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      select(row)
                      setMode('map')
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                    }}
                    className="shrink-0 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
                  >
                    {tr('建议修改', 'Suggest')}
                  </button>
                </div>
              )
            })}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs text-slate-500 dark:border-white/[0.07] dark:bg-white/[0.02] dark:text-slate-400">
            <span className="font-mono tabular-nums">
              {rows.length} {tr('张谱面', 'maps')} · {page + 1} / {Math.max(1, Math.ceil(rows.length / PAGE_SIZE))}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!page}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1 font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-35 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-200"
              >
                {tr('上一页', 'Previous')}
              </button>
              <button
                type="button"
                disabled={(page + 1) * PAGE_SIZE >= rows.length}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1 font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-35 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-200"
              >
                {tr('下一页', 'Next')}
              </button>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
