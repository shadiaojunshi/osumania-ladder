'use client'

import { useMemo, useState } from 'react'
import { SiteSubHeader } from '@/components/SiteSubHeader'
import {
  AlertTriangleIcon,
  BookOpenIcon,
  ChevronDownIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileSpreadsheetIcon,
  InfoIcon,
  SearchIcon,
  XIcon,
} from '@/components/ui/Icons'
import { downloadManifest, tournamentCount } from '@/generated/downloadManifest'
import csvManifest from '@data/pack-csv-manifest.json'
import { currentPackCsv, type PackCsvCollection } from '@/lib/packCsv'
import { useT, type MessageKey } from '@/lib/i18n'
import { isMirrorPending, readPendingMirrors } from '@/lib/packMirrors'
import {
  DOWNLOAD_TYPE_GUIDE_GROUPS,
  DOWNLOAD_TYPE_GUIDE,
  typeGuideBrief,
  typeGuideFull,
  typeGuideName,
} from '@/lib/downloadTypeGuide'
import { getPatternFamilyTheme, type PatternFamilyKey } from '@/lib/patternTheme'
import { usePrefsStore } from '@/stores/prefsStore'

const SEEKMAN_DOWNLOADER_URL = 'https://github.com/linnzero00/Osu-Beatmap-Seekman/tree/master'

interface Pack {
  realType: string
  objectKey?: string
  name: string
  part?: number
  mapCount: number
  totalMaps: number
  lastUpdated: string
  links: Record<string, string>
  staleMirrorLinks?: Record<string, string>
  sizeMB: number
}

const CATEGORIES: { family: PatternFamilyKey; labelKey: MessageKey; types: string[] }[] = [
  { family: 'RC', labelKey: 'download.cat.rice', types: ['SS', 'JS', 'SA', 'CJ', 'SJ', 'FCJ', 'MX', 'DP', 'ADP', 'STC', 'MTC', 'SATC', 'JTC', 'WTC', 'TC', 'ORC'] },
  { family: 'LN', labelKey: 'download.cat.ln', types: ['RE', 'CO', 'TE', 'DE', 'JW', 'SW', 'LNMX', 'LNWC', 'LNTC', 'IN', 'LNWL', 'OLN'] },
  { family: 'HB', labelKey: 'download.cat.hb', types: ['HB1', 'HB2', 'HB3', 'HB4', 'HB5', 'RCmainHB', 'LNmainHB', 'MXHB', 'MNTB', 'OHB'] },
  { family: 'SV', labelKey: 'download.cat.sv', types: ['SV1', 'SV2', 'SI', 'ME', 'SVMX', 'GM', 'PDSV'] },
  { family: 'TB', labelKey: 'download.cat.other', types: ['TB'] },
]

const LINK_LABEL_KEYS: Record<string, MessageKey> = {
  r2: 'download.link.r2',
  drive123: 'download.link.drive123',
  googleDrive: 'download.link.googleDrive',
  baiduPan: 'download.link.baiduPan',
  quark: 'download.link.quark',
}

function formatSizeMB(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
  return `${mb} MB`
}

function cleanPackTitle(rawName: string, realType: string): string {
  const stripped = rawName
    .replace(/^4K\s+Tournament\s+/i, '')
    .replace(/\s+Pack(\s+\d+)?$/i, '')
    .trim()
  return stripped || typeGuideName(realType)
}

function TypeGuidePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  const lang = usePrefsStore((s) => s.lang)
  const [active, setActive] = useState(0)

  const groups = DOWNLOAD_TYPE_GUIDE_GROUPS.filter((group) =>
    group.keys.some((key) => DOWNLOAD_TYPE_GUIDE[key]),
  )
  if (groups.length === 0) return null

  const current = groups[Math.min(active, groups.length - 1)]

  return (
    <section
      hidden={!open}
      className="rounded-2xl border border-indigo-200/80 bg-white p-5 shadow-sm dark:border-indigo-500/25 dark:bg-[#161b28]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-2">
          <BookOpenIcon size={15} className="text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">{t('download.typeGuide')}</h2>
          <span className="text-xs text-slate-400 dark:text-slate-500">
            {t('download.typeGuideInlineHint')}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('roundDetail.close')}
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <XIcon size={15} />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {groups.map((group, index) => {
          const selected = group === current
          const cat = CATEGORIES.find((c) => c.labelKey === group.catKey)
          const fam = getPatternFamilyTheme(cat?.family)
          return (
            <button
              key={group.catKey}
              type="button"
              onClick={() => setActive(index)}
              aria-pressed={selected}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                selected
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.1]'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: selected ? '#fff' : fam.hex }} />
              {t(group.catKey as MessageKey)}
              <span className={`font-mono text-[10px] ${selected ? 'text-indigo-200' : 'text-slate-400 dark:text-slate-500'}`}>
                {group.keys.filter((key) => DOWNLOAD_TYPE_GUIDE[key]).length}
              </span>
            </button>
          )
        })}
      </div>

      {/* 所有大类保留在 DOM 中，使用 hidden 切换，兼顾静态导出可读性与切换效率。 */}
      <div className="mt-3">
        {groups.map((group) => (
          <dl
            key={group.catKey}
            hidden={group !== current}
            className="grid grid-cols-1 gap-x-5 gap-y-2 md:grid-cols-2"
          >
            {group.keys.map((key) => {
              const entry = DOWNLOAD_TYPE_GUIDE[key]
              if (!entry) return null
              return (
                <div key={key} className="flex items-baseline gap-2.5 rounded-xl bg-slate-50/80 px-3 py-2 dark:bg-white/[0.03]">
                  <dt className="w-16 shrink-0 font-mono text-xs font-bold text-indigo-600 dark:text-indigo-300">
                    {key}
                  </dt>
                  <dd className="min-w-0 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    <span className="mr-1.5 font-semibold text-slate-900 dark:text-white">{typeGuideName(key)}</span>
                    {lang === 'en' ? entry.fullEn : entry.full}
                  </dd>
                </div>
              )
            })}
          </dl>
        ))}
      </div>
    </section>
  )
}

const ALL_PACKS = (downloadManifest.packs || []) as unknown as Pack[]

export default function DownloadPage() {
  const t = useT()
  const lang = usePrefsStore((s) => s.lang)
  const [activeFamily, setActiveFamily] = useState<PatternFamilyKey | 'ALL'>('ALL')
  const [query, setQuery] = useState('')
  const [guideOpen, setGuideOpen] = useState(false)
  const [csvExpanded, setCsvExpanded] = useState(false)

  const pendingMirrors = readPendingMirrors(
    (downloadManifest as { pendingMirrors?: unknown }).pendingMirrors,
  )

  const { sections, counts, stats } = useMemo(() => {
    const groupsByType = new Map<string, Pack[]>()
    for (const p of ALL_PACKS) {
      if (!groupsByType.has(p.realType)) groupsByType.set(p.realType, [])
      groupsByType.get(p.realType)!.push(p)
    }
    for (const list of groupsByType.values()) {
      list.sort((a, b) => (a.part || 0) - (b.part || 0))
    }

    const q = query.trim().toLowerCase()
    const familyCounts: Record<string, number> = { ALL: 0 }
    let totalSizeMB = 0
    let latestUpdated = ''
    const builtSections: { category: (typeof CATEGORIES)[number]; groups: { type: string; parts: Pack[] }[] }[] = []

    for (const category of CATEGORIES) {
      const present = category.types
        .map((type) => ({ type, parts: groupsByType.get(type) }))
        .filter((g): g is { type: string; parts: Pack[] } => !!(g.parts && g.parts.length > 0))

      familyCounts[category.family] = present.length
      familyCounts.ALL += present.length

      for (const g of present) {
        for (const p of g.parts) {
          totalSizeMB += p.sizeMB || 0
          if (p.lastUpdated && p.lastUpdated > latestUpdated) latestUpdated = p.lastUpdated
        }
      }

      const filtered = present.filter((g) => {
        if (activeFamily !== 'ALL' && activeFamily !== category.family) return false
        if (!q) return true
        const baseName = g.parts[0].name.replace(/ Pack \d+$/, ' Pack')
        const briefZh = typeGuideBrief('zh', g.type) || ''
        const briefEn = typeGuideBrief('en', g.type) || ''
        const guideName = typeGuideName(g.type)
        return (
          g.type.toLowerCase().includes(q) ||
          baseName.toLowerCase().includes(q) ||
          guideName.toLowerCase().includes(q) ||
          briefZh.toLowerCase().includes(q) ||
          briefEn.toLowerCase().includes(q)
        )
      })

      if (filtered.length > 0) {
        builtSections.push({ category, groups: filtered })
      }
    }

    return {
      sections: builtSections,
      counts: familyCounts,
      stats: {
        groupCount: familyCounts.ALL,
        partCount: ALL_PACKS.length,
        sizeText: formatSizeMB(totalSizeMB),
        latestUpdated,
      },
    }
  }, [activeFamily, query])

  return (
    <div className="min-h-screen bg-[#f5f7fb] text-slate-900 dark:bg-[#10131c] dark:text-slate-100">
      <SiteSubHeader active="download" />

      {/* Airy Hero with 4K vertical lane motif & CSV downloader info */}
      <section className="relative overflow-hidden border-b border-slate-200/80 bg-white dark:border-white/[0.07] dark:bg-[#141825]">
        {/* Decorative minimal 4K vertical lanes matching user's exact RC(blue) / LN(red) / HB(amber) / SV(purple) palette */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-6 hidden w-40 opacity-35 lg:flex lg:gap-3 dark:opacity-25">
          <div className="relative flex-1 border-x border-slate-200/80 dark:border-white/10">
            <div className="absolute inset-x-1.5 top-10 h-5 rounded-md bg-sky-500/75" />
            <div className="absolute inset-x-1.5 bottom-8 h-4 rounded-md bg-sky-400/55" />
          </div>
          <div className="relative flex-1 border-x border-slate-200/80 dark:border-white/10">
            <div className="absolute inset-x-1.5 top-5 h-20 rounded-md bg-red-500/75" />
          </div>
          <div className="relative flex-1 border-x border-slate-200/80 dark:border-white/10">
            <div className="absolute inset-x-1.5 top-16 h-14 rounded-md bg-amber-500/70" />
          </div>
          <div className="relative flex-1 border-x border-slate-200/80 dark:border-white/10">
            <div className="absolute inset-x-1.5 top-8 h-5 rounded-md bg-violet-500/75" />
            <div className="absolute inset-x-1.5 bottom-12 h-5 rounded-md bg-emerald-400/75" />
          </div>
        </div>

        <div className="relative mx-auto max-w-6xl px-4 py-7 sm:px-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                {t('download.badge')}
              </div>
              <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px] dark:text-white">
                {t('download.title')}
              </h1>
              <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                {t('download.subtitle')}
              </p>

              {/* Metric chips */}
              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-700 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-200">
                  {t('download.stats.packs', { n: stats.groupCount })}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-700 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-200">
                  {t('download.stats.parts', { parts: stats.partCount, size: stats.sizeText })}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-600 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300">
                  {t('download.stats.tournaments', { n: tournamentCount })}
                </span>
                {stats.latestUpdated && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-500 tabular-nums dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-400">
                    {t('download.stats.updated', { date: stats.latestUpdated })}
                  </span>
                )}
              </div>
            </div>

            {/* Clean CSV & 00's Downloader info box */}
            <div className="w-full max-w-md rounded-xl border border-slate-200/90 bg-slate-50/85 p-3.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.03]">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setCsvExpanded((v) => !v)}
                  className="flex flex-1 items-center gap-2 text-left font-semibold text-slate-700 dark:text-slate-200"
                >
                  <FileSpreadsheetIcon size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{t('download.csvIntro')}</span>
                  <ChevronDownIcon size={14} className={`ml-auto shrink-0 text-slate-400 transition-transform ${csvExpanded ? 'rotate-180' : ''}`} />
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <a
                  href={SEEKMAN_DOWNLOADER_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
                >
                  <span>{t('download.csvDownloaderLink')}</span>
                  <ExternalLinkIcon size={12} />
                </a>
              </div>
              {csvExpanded && (
                <p className="mt-2.5 border-t border-slate-200/70 pt-2 leading-relaxed text-slate-500 dark:border-white/[0.06] dark:text-slate-400">
                  {t('download.csvHint')}
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Sticky Glass Category & Search Bar */}
      <div className="sticky top-14 z-30 border-b border-slate-200/80 bg-[#f5f7fb]/90 backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#10131c]/90">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveFamily('ALL')}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeFamily === 'ALL'
                  ? 'bg-slate-900 text-white shadow-xs dark:bg-white dark:text-slate-950'
                  : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-white/[0.04] dark:text-slate-300 dark:ring-white/[0.08]'
              }`}
            >
              {t('download.filter.all')}
              <span className="ml-1 font-mono text-[10px] opacity-70">{counts.ALL || 0}</span>
            </button>

            {CATEGORIES.map((cat) => {
              const fam = getPatternFamilyTheme(cat.family)
              const selected = activeFamily === cat.family
              if (!counts[cat.family]) return null
              return (
                <button
                  key={cat.family}
                  type="button"
                  onClick={() => setActiveFamily(cat.family)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    selected
                      ? `${fam.badgeClass} border shadow-xs`
                      : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-white/[0.04] dark:text-slate-300 dark:ring-white/[0.08]'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: fam.hex }} />
                  {t(cat.labelKey)}
                  <span className="font-mono text-[10px] opacity-65">{counts[cat.family]}</span>
                </button>
              )
            })}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <SearchIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('download.search.placeholder')}
                className="w-44 rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none sm:w-52 dark:border-white/[0.08] dark:bg-[#171c29] dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              onClick={() => setGuideOpen((v) => !v)}
              aria-expanded={guideOpen}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                guideOpen
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:text-indigo-600 dark:border-white/[0.08] dark:bg-[#171c29] dark:text-slate-200'
              }`}
            >
              <BookOpenIcon size={13} />
              {t('download.typeGuide')}
            </button>
          </div>
        </div>
      </div>

      {/* Main Library Content */}
      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 pb-16 sm:px-6">
        <TypeGuidePanel open={guideOpen} onClose={() => setGuideOpen(false)} />

        {/* Pack metadata & client behavior notice */}
        <div className="flex items-start gap-2.5 rounded-2xl border border-indigo-200/70 bg-indigo-50/55 px-4 py-3 text-xs leading-relaxed text-slate-600 dark:border-indigo-400/20 dark:bg-indigo-500/[0.08] dark:text-slate-300">
          <InfoIcon size={15} className="mt-0.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <div className="space-y-1">
            <p className="font-semibold text-slate-800 dark:text-slate-100">
              {t('download.packNotice.title')}
            </p>
            <p>{t('download.packNotice.keepHeader')}</p>
            <p>{t('download.packNotice.clientDiff')}</p>
          </div>
        </div>

        {sections.map(({ category, groups }) => {
          const fam = getPatternFamilyTheme(category.family)
          return (
            <section key={category.labelKey} className="space-y-3.5">
              <div className="flex items-center gap-2.5">
                <span className="h-5 w-1 rounded-full" style={{ backgroundColor: fam.hex }} />
                <h2 className="text-sm font-bold tracking-tight text-slate-800 dark:text-slate-100">
                  {t(category.labelKey)}
                </h2>
                <span className="rounded-md bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500 dark:bg-white/[0.07] dark:text-slate-400">
                  {groups.length}
                </span>
                <div className="h-px flex-1 bg-slate-200/70 dark:bg-white/[0.06]" />
              </div>

              {/* items-start + 卡片原地展开：展开右列多包卡片时绝不会跳行或新开一整列 */}
              <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-2">
                {groups.map((g) => (
                  <PackGroupCard
                    key={g.type}
                    family={category.family}
                    parts={g.parts}
                    pendingMirrors={pendingMirrors}
                    lang={lang}
                  />
                ))}
              </div>
            </section>
          )
        })}

        {ALL_PACKS.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 py-16 text-center text-slate-400 dark:border-white/10 dark:text-slate-500">
            <p className="mb-2 text-lg">{t('download.empty')}</p>
            <p className="text-sm">{t('download.emptyHint')}</p>
          </div>
        ) : sections.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 py-16 text-center text-sm text-slate-400 dark:border-white/10">
            {t('download.search.noMatch')}
          </div>
        ) : null}
      </main>
    </div>
  )
}

function PackGroupCard({
  family,
  parts,
  pendingMirrors,
  lang,
}: {
  family: PatternFamilyKey
  parts: Pack[]
  pendingMirrors: readonly string[]
  lang: 'zh' | 'en'
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const [showDetailGuide, setShowDetailGuide] = useState(false)

  const fam = getPatternFamilyTheme(family)
  const totalMaps = parts[0].totalMaps
  const totalMapCount = parts.reduce((s, p) => s + p.mapCount, 0)
  const totalSizeMB = parts.reduce((s, p) => s + p.sizeMB, 0)
  const lastUpdated = parts.map((p) => p.lastUpdated).sort().slice(-1)[0] || ''
  const rawBaseName = parts[0].name.replace(/ Pack \d+$/, ' Pack')
  const realType = parts[0].realType
  const cleanTitle = cleanPackTitle(rawBaseName, realType)

  const isMulti = parts.length > 1
  const singlePack = !isMulti ? parts[0] : null
  const csv = currentPackCsv(parts, csvManifest.collections as PackCsvCollection[])
  const progress = totalMaps > 0 ? Math.round((totalMapCount / totalMaps) * 100) : 0
  const hasAnyPendingMirror = parts.some(
    (p) =>
      isMirrorPending(pendingMirrors, p.realType, p.part) ||
      (p.staleMirrorLinks && Object.keys(p.staleMirrorLinks).length > 0),
  )

  const brief = typeGuideBrief(lang, realType)
  const full = typeGuideFull(lang, realType)

  return (
    <article
      className={`flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200/90 border-l-[3px] bg-white shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-all hover:border-slate-300 hover:shadow-[0_10px_28px_rgba(15,23,42,0.07)] dark:border-white/[0.08] dark:bg-[#171c29] dark:hover:border-white/[0.15] ${fam.borderLeftClass}`}
    >
      <div className="p-4">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-start gap-3">
            <button
              type="button"
              onClick={() => setShowDetailGuide((v) => !v)}
              title={full || undefined}
              className={`mt-0.5 inline-flex h-8 min-w-[46px] shrink-0 items-center justify-center rounded-lg border px-2 font-mono text-xs font-bold transition hover:brightness-95 ${fam.badgeClass}`}
            >
              {realType}
            </button>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white">
                  {cleanTitle}
                </h3>
                {isMulti && (
                  <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200">
                    {t('download.parts', { n: parts.length })}
                  </span>
                )}
                {hasAnyPendingMirror && (
                  <span
                    title={t('download.mirrorPendingHint')}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                  >
                    <AlertTriangleIcon size={10} />
                    {t('download.mirrorPending')}
                  </span>
                )}
              </div>

              {brief && (
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {showDetailGuide ? full : brief}
                </p>
              )}
            </div>
          </div>

          {full && (
            <button
              type="button"
              onClick={() => setShowDetailGuide((v) => !v)}
              title={full}
              aria-label={t('download.typeInfoAria')}
              className="shrink-0 rounded-lg p-1 text-slate-300 transition hover:bg-slate-100 hover:text-slate-600 dark:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
            >
              <InfoIcon size={14} />
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 pl-[58px] font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
          <span>
            {isMulti
              ? t('download.maps', { cur: totalMapCount, total: totalMaps })
              : t('download.mapsSimple', { n: totalMapCount })}
          </span>
          {totalSizeMB > 0 && <span>{formatSizeMB(totalSizeMB)}</span>}
          {lastUpdated && <span>{t('download.updated', { date: lastUpdated })}</span>}
        </div>

        {progress < 100 && (
          <div className="mt-2 ml-[58px] h-1.5 w-32 overflow-hidden rounded-full bg-slate-100 dark:bg-white/10">
            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>

      {/* Bottom 3-tier action bar + in-column multi-part drawer */}
      <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.02]">
        <div className="flex flex-wrap items-center gap-1.5">
          {singlePack ? (
            <PackLinks pack={singlePack} mirrorPending={isMirrorPending(pendingMirrors, singlePack.realType, singlePack.part)} />
          ) : (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-500"
            >
              <span>{expanded ? t('download.collapseParts') : t('download.expandParts', { n: parts.length })}</span>
              <ChevronDownIcon size={13} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
            </button>
          )}

          <div className="ml-auto">
            <CsvDownload csv={csv} />
          </div>
        </div>

        {isMulti && expanded && (
          <div className="mt-3 divide-y divide-slate-200/70 rounded-xl border border-slate-200/80 bg-white dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-[#121622]">
            {parts.map((part) => {
              const partPending = isMirrorPending(pendingMirrors, part.realType, part.part)
              return (
                <div key={part.part} className="space-y-2 px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-700 dark:bg-white/[0.07] dark:text-slate-200">
                        Part {part.part}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {t('download.mapsSimple', { n: part.mapCount })}
                        {part.sizeMB > 0 ? ` · ${formatSizeMB(part.sizeMB)}` : ''}
                      </span>
                    </div>
                    {partPending && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400" title={t('download.mirrorPendingHint')}>
                        <AlertTriangleIcon size={10} />
                        {t('download.mirrorPending')}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PackLinks pack={part} mirrorPending={partPending} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </article>
  )
}

function CsvDownload({ csv }: { csv?: PackCsvCollection }) {
  const t = useT()
  if (!csv) {
    return (
      <span className="text-[11px] text-slate-400 dark:text-slate-500" title={t('download.csvUnavailableHint')}>
        {t('download.csvUnavailable')}
      </span>
    )
  }
  return (
    <a
      href={csv.url}
      download
      target="_blank"
      rel="noopener noreferrer"
      title={t('download.csvDetails', { n: csv.mapCount, date: csv.exportedAt.slice(0, 10) })}
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-emerald-400 hover:text-emerald-700 dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-slate-300 dark:hover:border-emerald-500/50 dark:hover:text-emerald-300"
    >
      <FileSpreadsheetIcon size={12} />
      {t('download.csvButton')}
    </a>
  )
}

function PackLinks({ pack, mirrorPending }: { pack: Pack; mirrorPending?: boolean }) {
  const t = useT()
  const entries = Object.entries(pack.links)
  if (entries.length === 0) {
    return <span className="px-1 py-1 text-xs text-slate-400 dark:text-slate-500">{t('download.noLinks')}</span>
  }

  return (
    <>
      {entries.map(([key, url]) => {
        const isPrimary = key === 'r2'
        const manualStale = pack.staleMirrorLinks?.[key] === url
        const stale = (key === 'googleDrive' && mirrorPending === true) || manualStale
        return (
          <a
            key={key}
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            title={stale ? t('download.mirrorPendingHint') : undefined}
            className={
              isPrimary
                ? 'inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-500'
                : `inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-white/[0.09] dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.08] ${
                    stale ? 'border-amber-300 dark:border-amber-500/40' : ''
                  }`
            }
          >
            {isPrimary && <DownloadIcon size={12} />}
            <span>{LINK_LABEL_KEYS[key] ? t(LINK_LABEL_KEYS[key]) : key}</span>
            {manualStale && <span className="text-[10px] text-amber-600 dark:text-amber-400">· {t('download.oldVersion')}</span>}
            {stale && !manualStale && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
          </a>
        )
      })}
    </>
  )
}
