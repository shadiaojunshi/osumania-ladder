'use client'

import { useState } from 'react'
import Link from 'next/link'
import { PlayerAvatar } from '@/components/PlayerAvatar'
import packsManifest from '@data/packs-manifest.json'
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
import { usePrefsStore } from '@/stores/prefsStore'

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

const CATEGORIES: { labelKey: MessageKey; types: string[] }[] = [
  { labelKey: 'download.cat.rice', types: ['SS', 'JS', 'SA', 'CJ', 'SJ', 'FCJ', 'MX', 'DP', 'ADP', 'STC', 'MTC', 'SATC', 'JTC', 'WTC', 'TC', 'ORC'] },
  { labelKey: 'download.cat.ln', types: ['RE', 'CO', 'TE', 'DE', 'JW', 'SW', 'LNMX', 'LNWC', 'LNTC', 'IN', 'LNWL', 'OLN'] },
  { labelKey: 'download.cat.hb', types: ['HB1', 'HB2', 'HB3', 'HB4', 'HB5', 'RCmainHB', 'LNmainHB', 'MXHB', 'MNTB', 'OHB'] },
  { labelKey: 'download.cat.sv', types: ['SV1', 'SV2', 'SI', 'ME', 'SVMX', 'GM', 'PDSV'] },
  { labelKey: 'download.cat.other', types: ['TB'] },
]

const LINK_LABEL_KEYS: Record<string, MessageKey> = {
  r2: 'download.link.r2',
  drive123: 'download.link.drive123',
  googleDrive: 'download.link.googleDrive',
  baiduPan: 'download.link.baiduPan',
  quark: 'download.link.quark',
}

/**
 * 单个包标题下那一行键型说明。
 * 只给**真的有自己的包**的键型写说明（见 `downloadTypeGuide.ts` 顶部注释），
 * 所以查不到时静默不渲染 —— 这行小字是附加信息，不该在缺文案时把卡片撑出个空洞。
 */
function TypeBrief({ realType, indent }: { realType: string; indent?: boolean }) {
  const lang = usePrefsStore((s) => s.lang)
  const brief = typeGuideBrief(lang, realType)
  if (!brief) return null
  return (
    <p
      title={typeGuideFull(lang, realType)}
      className={`mt-1 text-xs leading-relaxed text-gray-400 dark:text-neutral-500${indent ? ' ml-5' : ''}`}
    >
      {brief}
    </p>
  )
}

/**
 * 顶部「键型说明」图鉴。
 *
 * 为什么放在下载页最上面：这一页每个包都挂着 `(SS)`、`(LNWC)` 这种缩写，
 * 而缩写对不熟这套分类的人是纯噪音 —— 想看懂就得先有地方查。折叠起来是为了
 * 不把下载入口挤到首屏之外（默认收起，点一下展开）。
 *
 * 只列**有下载包的键型**，与卡片上那一行小字同一份文案，不会两边不一致。
 */
function TypeGuide() {
  const t = useT()
  const lang = usePrefsStore((s) => s.lang)
  const [active, setActive] = useState(0)

  // 有些键型将来可能一个包都没有；空的组不渲染 tab，免得点进去是空白。
  const groups = DOWNLOAD_TYPE_GUIDE_GROUPS.filter((group) =>
    group.keys.some((key) => DOWNLOAD_TYPE_GUIDE[key]),
  )
  if (groups.length === 0) return null

  const current = groups[Math.min(active, groups.length - 1)]

  return (
    <details className="group rounded-lg border border-gray-200 bg-white shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="text-[10px] text-gray-400 transition-transform group-open:rotate-90 dark:text-neutral-500">▶</span>
        <h2 className="text-sm font-semibold text-gray-800 dark:text-neutral-100">{t('download.typeGuide')}</h2>
        <span className="hidden truncate text-xs text-gray-400 sm:inline dark:text-neutral-500">
          {t('download.typeGuideHint')}
        </span>
      </summary>

      <div className="border-t border-gray-100 px-4 pb-4 pt-3 dark:border-neutral-800">
        <div className="flex flex-wrap gap-1.5">
          {groups.map((group, index) => {
            const selected = group === current
            return (
              <button
                key={group.catKey}
                onClick={() => setActive(index)}
                aria-pressed={selected}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  selected
                    ? 'bg-purple-600 text-white shadow-sm'
                    : 'text-gray-600 hover:bg-gray-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                }`}
              >
                {t(group.catKey as MessageKey)}
                <span className={`ml-1.5 text-[10px] ${selected ? 'text-purple-200' : 'text-gray-400 dark:text-neutral-500'}`}>
                  {group.keys.filter(key => DOWNLOAD_TYPE_GUIDE[key]).length}
                </span>
              </button>
            )
          })}
        </div>

        {/*
          每个大类都**渲染出来**，只是用 hidden 收起非当前的那几个。
          这样 38 条说明全部在服务端产出的 HTML 里（可被搜索、静态预览也能看到），
          而不是只存在于 React 状态里 —— 代价只是几 KB，换来的是"内容真的在页面上"。
          `hidden` 是 HTML 属性，浏览器用 display:none 生效，压得住上面的 flex。
        */}
        <div className="mt-3">
          {groups.map(group => (
            <dl
              key={group.catKey}
              hidden={group !== current}
              className="divide-y divide-gray-100 dark:divide-neutral-800"
            >
              {group.keys.map(key => {
                const entry = DOWNLOAD_TYPE_GUIDE[key]
                if (!entry) return null
                return (
                  <div key={key} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-3">
                    <dt className="shrink-0 sm:w-48">
                      <span className="text-sm font-medium text-gray-900 dark:text-neutral-100">{typeGuideName(key)}</span>
                      <span className="ml-1.5 font-mono text-xs text-gray-400 dark:text-neutral-500">{key}</span>
                    </dt>
                    <dd className="text-xs leading-relaxed text-gray-600 dark:text-neutral-400">
                      {lang === 'en' ? entry.fullEn : entry.full}
                    </dd>
                  </div>
                )
              })}
            </dl>
          ))}
        </div>
      </div>
    </details>
  )
}

export default function DownloadPage() {
  const t = useT()
  const allPacks = (packsManifest.packs || []) as Pack[]
  // 「哪些包的镜像还是上一版」。清单里一直记着，只是以前没人读 —— 光写不显示，
  // 用户点 Drive 拿到旧内容也不会知道。字段缺失（旧清单）时按空数组处理。
  const pendingMirrors = readPendingMirrors(
    (packsManifest as { pendingMirrors?: unknown }).pendingMirrors,
  )
  // 按 realType 分组,每组按 part 升序排
  const groupsByType = new Map<string, Pack[]>()
  for (const p of allPacks) {
    if (!groupsByType.has(p.realType)) groupsByType.set(p.realType, [])
    groupsByType.get(p.realType)!.push(p)
  }
  for (const list of groupsByType.values()) {
    list.sort((a, b) => (a.part || 0) - (b.part || 0))
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-neutral-950">
      <header className="bg-white dark:bg-neutral-900 border-b border-gray-200 dark:border-neutral-800 px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-neutral-100">{t('download.title')}</h1>
            <p className="text-sm text-gray-500 dark:text-neutral-400 mt-0.5">{t('download.subtitle')}</p>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/" className="text-sm text-purple-600 hover:text-purple-800 dark:text-purple-300 dark:hover:text-purple-200">{t('download.back')}</Link>
            <Link href="/feedback" prefetch={false} className="text-sm text-purple-600 dark:text-purple-300">{t('header.nav.feedback')}</Link>
            <PlayerAvatar />
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-8 space-y-8">
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/30">
          <p className="text-sm font-medium text-emerald-900 dark:text-emerald-200">{t('download.csvIntro')}</p>
          <p className="mt-1 text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">{t('download.csvHint')}</p>
        </div>
        <TypeGuide />
        {CATEGORIES.map(category => {
          const categoryGroups = category.types
            .map(type => ({ type, parts: groupsByType.get(type) }))
            .filter(g => g.parts && g.parts.length > 0)

          if (categoryGroups.length === 0) return null

          return (
            <section key={category.labelKey}>
              <h2 className="text-sm font-medium text-gray-500 dark:text-neutral-400 mb-3 border-b border-gray-200 dark:border-neutral-800 pb-2">
                {t(category.labelKey)}
              </h2>
              <div className="grid gap-3">
                {categoryGroups.map(g => (
                  <PackGroup key={g.type} parts={g.parts!} pendingMirrors={pendingMirrors} />
                ))}
              </div>
            </section>
          )
        })}

        {allPacks.length === 0 && (
          <div className="text-center py-16 text-gray-400 dark:text-neutral-500">
            <p className="text-lg mb-2">{t('download.empty')}</p>
            <p className="text-sm">{t('download.emptyHint')}</p>
          </div>
        )}
      </main>
    </div>
  )
}

function PackGroup({ parts, pendingMirrors }: { parts: Pack[]; pendingMirrors: readonly string[] }) {
  const t = useT()
  // 同 realType 的多个 part 共享 mapCount/totalMaps 求和;name 取去掉" Pack N"后缀的根名
  const totalMaps = parts[0].totalMaps
  const totalMapCount = parts.reduce((s, p) => s + p.mapCount, 0)
  const totalSizeMB = parts.reduce((s, p) => s + p.sizeMB, 0)
  const lastUpdated = parts.map(p => p.lastUpdated).sort().slice(-1)[0] || ''
  const baseName = parts[0].name.replace(/ Pack \d+$/, ' Pack')
  const realType = parts[0].realType

  const isMulti = parts.length > 1
  const [expanded, setExpanded] = useState(false)
  const csv = currentPackCsv(parts, csvManifest.collections as PackCsvCollection[])

  // 单包时直接平铺,多包时折叠
  if (!isMulti) {
    return (
      <PackRow
        pack={parts[0]}
        hidePartLabel
        csv={csv}
        showCsv
        mirrorPending={isMirrorPending(pendingMirrors, parts[0].realType, parts[0].part)}
      />
    )
  }

  const progress = totalMaps > 0 ? Math.round((totalMapCount / totalMaps) * 100) : 0

  return (
    <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm">
      <div className="flex flex-wrap items-center gap-2 pr-4">
      <button
        onClick={() => setExpanded(!expanded)}
        className="min-w-0 flex-1 p-4 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-neutral-800/50 transition"
      >
        <div className="flex-1 text-left">
          <div className="flex items-center gap-2">
            <span className={`text-xs text-gray-400 dark:text-neutral-500 transition-transform ${expanded ? 'rotate-90' : ''}`}>▶</span>
            <span className="text-sm font-medium text-gray-900 dark:text-neutral-100">{baseName}</span>
            <span className="text-xs font-mono text-gray-400 dark:text-neutral-500">({realType})</span>
            <span className="text-xs text-purple-600 bg-purple-50 dark:bg-purple-900/30 dark:text-purple-200 px-1.5 py-0.5 rounded">{t('download.parts', { n: parts.length })}</span>
          </div>
          <div className="flex items-center gap-3 mt-1 ml-5 text-xs text-gray-500 dark:text-neutral-400">
            <span>{t('download.maps', { cur: totalMapCount, total: totalMaps })}</span>
            {totalSizeMB > 0 && <span>{totalSizeMB}MB</span>}
            {lastUpdated && <span>{t('download.updated', { date: lastUpdated })}</span>}
          </div>
          <TypeBrief realType={realType} indent />
          {progress < 100 && (
            <div className="mt-2 ml-5 w-32 h-1.5 bg-gray-100 dark:bg-neutral-800 rounded-full overflow-hidden">
              <div className="h-full bg-purple-500 rounded-full" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>
      </button>
        <div className="ml-4 my-3"><CsvDownload csv={csv} /></div>
      </div>

      {expanded && (
        <div className="border-t border-gray-100 dark:border-neutral-800 divide-y divide-gray-100 dark:divide-neutral-800">
          {parts.map(p => (
            <PackRow
              key={p.part}
              pack={p}
              indent
              mirrorPending={isMirrorPending(pendingMirrors, p.realType, p.part)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function CsvDownload({ csv }: { csv?: PackCsvCollection }) {
  const t = useT()
  if (!csv) return <span className="text-xs text-gray-400 dark:text-neutral-500" title={t('download.csvUnavailableHint')}>{t('download.csvUnavailable')}</span>
  return (
    <a href={csv.url} download target="_blank" rel="noopener noreferrer"
      title={t('download.csvDetails', { n: csv.mapCount, date: csv.exportedAt.slice(0, 10) })}
      className="inline-flex whitespace-nowrap rounded-md bg-emerald-100 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:hover:bg-emerald-900/70">
      {t('download.csvButton')}
    </a>
  )
}

function PackRow({
  pack,
  indent,
  hidePartLabel,
  mirrorPending,
  csv,
  showCsv,
}: {
  pack: Pack
  indent?: boolean
  hidePartLabel?: boolean
  /** 这个包的 Drive 镜像还是上一版（见 src/lib/packMirrors.ts）。 */
  mirrorPending?: boolean
  csv?: PackCsvCollection
  showCsv?: boolean
}) {
  const t = useT()
  const hasLinks = Object.keys(pack.links).length > 0
  const progress = pack.totalMaps > 0 ? Math.round((pack.mapCount / pack.totalMaps) * 100) : 0

  return (
    <div className={`flex flex-wrap gap-3 items-center justify-between p-4 ${indent ? 'pl-9' : 'bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm'}`}>
      <div className="flex-1">
        <div className="flex items-center gap-2">
          {hidePartLabel ? (
            <>
              <span className="text-sm font-medium text-gray-900 dark:text-neutral-100">{pack.name}</span>
              <span className="text-xs font-mono text-gray-400 dark:text-neutral-500">({pack.realType})</span>
            </>
          ) : (
            <span className="text-sm font-medium text-gray-700 dark:text-neutral-300">Part {pack.part}</span>
          )}
        </div>
        {hidePartLabel && <TypeBrief realType={pack.realType} />}
        <div className="flex items-center gap-3 mt-1 text-xs text-gray-500 dark:text-neutral-400">
          <span>{t('download.mapsSimple', { n: pack.mapCount })}</span>
          {pack.sizeMB > 0 && <span>{pack.sizeMB}MB</span>}
          {hidePartLabel && pack.lastUpdated && <span>{t('download.updated', { date: pack.lastUpdated })}</span>}
          {mirrorPending && (
            <span className="text-amber-600 dark:text-amber-400" title={t('download.mirrorPendingHint')}>
              ⚠ {t('download.mirrorPending')}
            </span>
          )}
        </div>
        {hidePartLabel && progress < 100 && (
          <div className="mt-2 w-32 h-1.5 bg-gray-100 dark:bg-neutral-800 rounded-full overflow-hidden">
            <div className="h-full bg-purple-500 rounded-full" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {showCsv && <CsvDownload csv={csv} />}
        {hasLinks ? (
          Object.entries(pack.links).map(([key, url]) => {
            // Drive 同步前及尚未人工确认更新的网盘链接都标记为旧版。
            const manualStale = pack.staleMirrorLinks?.[key] === url
            const stale = (key === 'googleDrive' && mirrorPending === true) || manualStale
            return (
              <a
                key={key}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title={stale ? t('download.mirrorPendingHint') : undefined}
                className={`px-3 py-1.5 text-xs font-medium bg-purple-50 text-purple-700 rounded-md hover:bg-purple-100 dark:bg-purple-900/30 dark:text-purple-200 dark:hover:bg-purple-900/50${stale ? ' ring-1 ring-amber-400 dark:ring-amber-600' : ''}`}
              >
                {LINK_LABEL_KEYS[key] ? t(LINK_LABEL_KEYS[key]) : key}
                {manualStale && <span> · {t('download.oldVersion')}</span>}
              </a>
            )
          })
        ) : (
          <span className="text-xs text-gray-400 dark:text-neutral-500 px-3 py-1.5">{t('download.noLinks')}</span>
        )}
      </div>
    </div>
  )
}
