'use client'

import { useState } from 'react'
import { useT } from '@/lib/i18n'
import type { BeatmapMeta, Round, Tournament } from '@/lib/types'
import type { TournamentSearchResult } from '@/lib/tournamentSearch'

type SearchRow =
  | { kind: 'tournament'; tournament: Tournament }
  | { kind: 'round'; tournament: Tournament; round: Round }
  | { kind: 'map'; tournament: Tournament; round: Round; map: BeatmapMeta; mapper?: string }

function filterVisibleRounds(rounds: readonly Round[], hideQualifiers?: boolean, roundFilter?: string | null): Round[] {
  let rs = hideQualifiers ? rounds.filter((r) => !r.isQualifier) : [...rounds]
  if (roundFilter) rs = rs.filter((r) => r.abbreviation === roundFilter)
  return rs.length > 0 ? rs : [...rounds]
}

export function LadderSearchResults({ results, hideQualifiers, roundFilter, onSelect }: {
  results: TournamentSearchResult[]
  hideQualifiers?: boolean
  roundFilter?: string | null
  onSelect: (tournament: Tournament, round: Round, trigger?: HTMLElement | null) => void
}) {
  const t = useT()
  const [limit, setLimit] = useState(5)
  const [expanded, setExpanded] = useState<readonly string[]>([])

  const tournamentRows: SearchRow[] = results.flatMap(({ tournament, tournamentMatch, rounds, maps }) =>
    tournamentMatch && rounds.length === 0 && maps.length === 0
      ? [{ kind: 'tournament' as const, tournament }]
      : [])
  const roundRows: SearchRow[] = results.flatMap(({ tournament, rounds }) =>
    rounds
      .filter(({ round }) => (!hideQualifiers || !round.isQualifier) && (!roundFilter || round.abbreviation === roundFilter))
      .map(({ round }) => ({ kind: 'round' as const, tournament, round })))
  const mapRows: SearchRow[] = results.flatMap(({ tournament, maps }) =>
    maps
      .filter(({ round }) => (!hideQualifiers || !round.isQualifier) && (!roundFilter || round.abbreviation === roundFilter))
      .map(({ round, map, mapper }) => ({ kind: 'map' as const, tournament, round, map, mapper })))
  const rows = [...tournamentRows, ...roundRows, ...mapRows]

  return (
    <section
      aria-label={t('search.results')}
      className="max-h-[35vh] shrink-0 overflow-auto border-b border-slate-200/80 bg-white/95 px-4 py-2.5 backdrop-blur-md dark:border-white/[0.07] dark:bg-[#151926]/95"
    >
      <p role="status" className="text-xs text-slate-500 dark:text-slate-400">
        {results.length
          ? t('search.summary', { tournaments: results.length, rounds: roundRows.length, maps: mapRows.length })
          : t('search.empty')}
      </p>
      {rows.length > 0 && (
        <ul className="mt-1.5 divide-y divide-slate-100 dark:divide-white/[0.06]">
          {rows.slice(0, limit).map((row, i) => {
            const open = row.kind === 'tournament' && expanded.includes(row.tournament.id)
            const expandedRounds = open
              ? filterVisibleRounds(row.tournament.rounds, hideQualifiers, roundFilter)
              : []
            return (
              <li
                className="ladder-search-result"
                key={row.kind === 'tournament'
                  ? `tournament:${row.tournament.id}`
                  : row.kind === 'round'
                    ? `round:${row.tournament.id}/${row.round.id}`
                    : `map:${row.tournament.id}/${row.round.id}/${row.map.slot}/${i}`}
              >
                <button
                  type="button"
                  aria-expanded={row.kind === 'tournament' ? open : undefined}
                  onClick={(e) => {
                    if (row.kind === 'tournament') {
                      setExpanded((value) => value.includes(row.tournament.id)
                        ? value.filter((id) => id !== row.tournament.id)
                        : [...value, row.tournament.id])
                      return
                    }
                    onSelect(row.tournament, row.round, e.currentTarget)
                  }}
                  className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-indigo-50/70 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:hover:bg-indigo-500/12 motion-reduce:transition-none"
                >
                  {row.kind === 'tournament' ? (
                    <>
                      <span className="shrink-0 font-semibold text-indigo-600 dark:text-indigo-300">
                        {row.tournament.abbreviation}
                      </span>
                      <span className="min-w-0 break-words text-slate-700 dark:text-slate-200">
                        {row.tournament.name}
                      </span>
                      <span className="text-xs text-slate-400 dark:text-slate-500">
                        {t('search.tournamentRounds', { n: filterVisibleRounds(row.tournament.rounds, hideQualifiers, roundFilter).length })}
                      </span>
                      <span className="ml-auto shrink-0 text-xs text-slate-500 dark:text-slate-400">
                        {open ? t('search.collapse') : t('search.expand')}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="shrink-0 font-semibold text-indigo-600 dark:text-indigo-300">
                        {row.tournament.abbreviation} · {row.round.abbreviation || row.round.name}{row.kind === 'map' ? ` · ${row.map.slot}` : ''}
                      </span>
                      <span className="min-w-0 break-words text-slate-700 dark:text-slate-200">
                        {row.kind === 'round'
                          ? t('search.roundPool', { n: row.round.maps.length })
                          : (row.map.name || t('search.unnamed'))}
                      </span>
                      {row.kind === 'map' && row.mapper && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600 dark:bg-white/[0.07] dark:text-slate-300">
                          {t('search.byMapper', { mapper: row.mapper })}
                        </span>
                      )}
                      {row.kind === 'map' && row.map.beatmapId && (
                        <span className="font-mono text-xs text-slate-400 dark:text-slate-500">BID {row.map.beatmapId}</span>
                      )}
                      <span className="ml-auto shrink-0 text-xs text-slate-500 dark:text-slate-400">{t('search.openRound')} →</span>
                    </>
                  )}
                </button>
                {open && expandedRounds.length > 0 && (
                  <ul className="ml-4 border-l border-slate-200/80 pl-2 pb-1 dark:border-white/[0.08]">
                    {expandedRounds.map((round) => (
                      <li key={`expanded:${row.tournament.id}/${round.id}`}>
                        <button
                          type="button"
                          onClick={(e) => onSelect(row.tournament, round, e.currentTarget)}
                          className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-indigo-50/70 focus-visible:outline-2 focus-visible:outline-indigo-500 dark:hover:bg-indigo-500/12 motion-reduce:transition-none"
                        >
                          <span className="shrink-0 font-semibold text-indigo-600 dark:text-indigo-300">
                            {row.tournament.abbreviation} · {round.abbreviation || round.name}
                          </span>
                          <span className="min-w-0 break-words text-slate-600 dark:text-slate-300">
                            {t('search.roundPool', { n: round.maps.length })}
                          </span>
                          <span className="ml-auto shrink-0 text-slate-500 dark:text-slate-400">{t('search.openRound')} →</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {rows.length > limit && (
        <button
          type="button"
          onClick={() => setLimit((value) => value + 20)}
          className="mt-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/15"
        >
          {t('search.more', { count: rows.length - limit })}
        </button>
      )}
    </section>
  )
}
