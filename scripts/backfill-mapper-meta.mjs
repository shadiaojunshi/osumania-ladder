#!/usr/bin/env node
/**
 * 回填比赛 JSON 中的曲师/谱师元数据（creator / artistUnicode / titleUnicode），
 * 并支持按 osu! API 补全未上传谱面与自动检测谱师改名。
 *
 * 离线数据源（零网络、只读）：
 *   1. data/packs-manifest.json + outputs/mapper-permission-tool/csv-cache/*.csv
 *      （通过 content_key → maps/<tid>/<rid>/<slot>.osz 精确映射，含 artist_unicode / title_unicode / creator）
 *   2. outputs/mapper-permission-tool/mappers-data.json
 *      （含本地 .osu 缓存，按 tid/rAbbr/slot 与 beatmapId 兜底补齐未进合包的场次）
 *
 * 用法：
 *   node scripts/backfill-mapper-meta.mjs
 *       默认离线模式：回填本地缓存元数据，并输出 outputs/mapper-credits-audit.md 供抽查提取结果。
 *   OSU_API_KEY=xxx node scripts/backfill-mapper-meta.mjs --fetch-osu
 *       对仍缺 creator 且有有效 beatmapId 的槽位，调 osu! v1 get_beatmaps 补全。
 *   OSU_API_KEY=xxx node scripts/backfill-mapper-meta.mjs --sync-renames
 *       按有效 beatmapId 核对线上最新 creator 昵称，把检测到的改名合并进 data/mapper-credits.json。
 *   加 --dry-run 只打印统计不写文件。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMapNameParts, resolveMapperCredit } from '../src/lib/mapperCredits.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const TOURNAMENTS_DIR = path.join(ROOT, 'data', 'tournaments')
const PACKS_MANIFEST_PATH = path.join(ROOT, 'data', 'packs-manifest.json')
const CREDITS_PATH = path.join(ROOT, 'data', 'mapper-credits.json')
const MAPPERS_TOOL_DIR = path.join(ROOT, 'outputs', 'mapper-permission-tool')
const CSV_CACHE_DIR = path.join(MAPPERS_TOOL_DIR, 'csv-cache')
const MAPPERS_CACHE_PATH = path.join(MAPPERS_TOOL_DIR, 'mappers-data.json')
const AUDIT_OUT_PATH = path.join(ROOT, 'outputs', 'mapper-credits-audit.md')

const DRY_RUN = process.argv.includes('--dry-run')
const FETCH_OSU = process.argv.includes('--fetch-osu')
const SYNC_RENAMES = process.argv.includes('--sync-renames')
const OSU_API_KEY = process.env.OSU_API_KEY || ''

function clean(s) {
  return typeof s === 'string' ? s.trim().replace(/[\x00-\x1f\x7f]/g, '') : ''
}

function isDirtyPackCreator(s) {
  return /various mappers,\s*compiled by/i.test(s)
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function unguardCsvCell(value) {
  if (typeof value !== 'string') return ''
  // export-pack-csv.mjs 在公式字符前加了单引号，这里还原。
  if (/^'[\s\uFEFF]*[=+@-]/.test(value)) return value.slice(1)
  return value
}

function parseCsv(text) {
  const s = stripBom(text)
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++ }
        else inQuotes = false
      } else field += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === ',') { row.push(field); field = '' }
    else if (ch === '\r') {
      if (s[i + 1] === '\n') i++
      row.push(field); rows.push(row); row = []; field = ''
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = ''
    } else field += ch
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row) }
  if (rows.length === 0) return []
  const headers = rows[0].map((h) => h.trim())
  const out = []
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]
    if (r.length === 1 && r[0] === '') continue
    const obj = {}
    for (let j = 0; j < headers.length; j++) obj[headers[j]] = unguardCsvCell(r[j] ?? '')
    out.push(obj)
  }
  return out
}

function loadCredits() {
  if (!fs.existsSync(CREDITS_PATH)) return { renames: {}, keepCreator: [], mapOverrides: {} }
  const raw = JSON.parse(fs.readFileSync(CREDITS_PATH, 'utf8'))
  return {
    renames: raw.renames && typeof raw.renames === 'object' ? raw.renames : {},
    keepCreator: Array.isArray(raw.keepCreator) ? raw.keepCreator : [],
    mapOverrides: raw.mapOverrides && typeof raw.mapOverrides === 'object' ? raw.mapOverrides : {},
  }
}

function mergeRecord(existing, incoming) {
  if (!existing) return { ...incoming }
  return {
    creator: existing.creator || incoming.creator,
    artist: existing.artist || incoming.artist,
    artistUnicode: existing.artistUnicode || incoming.artistUnicode,
    title: existing.title || incoming.title,
    titleUnicode: existing.titleUnicode || incoming.titleUnicode,
    version: existing.version || incoming.version,
  }
}

function buildLocalIndex() {
  const byExactSlot = new Map() // tid/rid/slot -> rec
  const byAbbrSlot = new Map()  // tid/rAbbr/slot -> rec
  const byBid = new Map()       // beatmapId -> rec

  // 1. 先从 packs-manifest + csv-cache 读取（含精确 rid 路径 + artist_unicode / title_unicode）
  const pathsByContentKey = new Map()
  if (fs.existsSync(PACKS_MANIFEST_PATH)) {
    const manifest = JSON.parse(fs.readFileSync(PACKS_MANIFEST_PATH, 'utf8'))
    for (const pack of manifest.packs || []) {
      for (const entry of pack.contentEntries || []) {
        if (!entry.contentKey || !Array.isArray(entry.paths)) continue
        let set = pathsByContentKey.get(entry.contentKey)
        if (!set) { set = new Set(); pathsByContentKey.set(entry.contentKey, set) }
        for (const p of entry.paths) set.add(p)
      }
    }
  }

  if (fs.existsSync(CSV_CACHE_DIR)) {
    for (const file of fs.readdirSync(CSV_CACHE_DIR).filter((f) => f.endsWith('.csv')).sort()) {
      const rows = parseCsv(fs.readFileSync(path.join(CSV_CACHE_DIR, file), 'utf8'))
      for (const row of rows) {
        const rawCreator = clean(row.creator)
        const rec = {
          creator: isDirtyPackCreator(rawCreator) ? '' : rawCreator,
          artist: clean(row.artist),
          artistUnicode: clean(row.artist_unicode),
          title: clean(row.title),
          titleUnicode: clean(row.title_unicode),
          version: clean(row.version),
        }
        const bid = Number(row.beatmap_id)
        if (Number.isInteger(bid) && bid > 1) {
          byBid.set(bid, mergeRecord(byBid.get(bid), rec))
        }
        const paths = pathsByContentKey.get(clean(row.content_key))
        if (paths) {
          for (const p of paths) {
            const m = String(p).match(/^maps\/([^/]+)\/([^/]+)\/(.+?)(?:\.nsv)?\.osz$/i)
            if (!m) continue
            const key = `${m[1]}/${m[2]}/${m[3]}`
            byExactSlot.set(key, mergeRecord(byExactSlot.get(key), rec))
          }
        }
      }
    }
  }

  // 2. 再用 mappers-data.json 补齐（含本地 .osu 缓存覆盖的非合包场次）
  if (fs.existsSync(MAPPERS_CACHE_PATH)) {
    const cache = JSON.parse(fs.readFileSync(MAPPERS_CACHE_PATH, 'utf8'))
    for (const mapper of cache.mappers || []) {
      const rawCreator = clean(mapper.name)
      for (const chart of mapper.charts || []) {
        const rec = {
          creator: isDirtyPackCreator(rawCreator) ? '' : rawCreator,
          artist: clean(chart.artist),
          artistUnicode: clean(chart.artistUnicode),
          title: clean(chart.title),
          titleUnicode: clean(chart.titleUnicode),
          version: clean(chart.version),
        }
        const bid = Number(chart.beatmapId)
        if (Number.isInteger(bid) && bid > 1) {
          byBid.set(bid, mergeRecord(byBid.get(bid), rec))
        }
        for (const app of chart.appearances || []) {
          if (!app.tid || !app.rAbbr || !app.slot) continue
          const key = `${app.tid}/${app.rAbbr}/${app.slot}`
          byAbbrSlot.set(key, mergeRecord(byAbbrSlot.get(key), rec))
        }
      }
    }
  }

  return { byExactSlot, byAbbrSlot, byBid }
}

async function fetchOsuBeatmap(beatmapId) {
  const url = `https://osu.ppy.sh/api/get_beatmaps?k=${encodeURIComponent(OSU_API_KEY)}&b=${beatmapId}`
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
        continue
      }
      if (!res.ok) return null
      const arr = await res.json()
      if (!Array.isArray(arr) || arr.length === 0) return null
      return arr[0]
    } catch {
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
    }
  }
  return null
}

async function main() {
  const credits = loadCredits()
  const { byExactSlot, byAbbrSlot, byBid } = buildLocalIndex()
  const files = fs.readdirSync(TOURNAMENTS_DIR).filter((f) => f.endsWith('.json')).sort()

  let totalMaps = 0
  let creatorFilled = 0
  let artistUniFilled = 0
  let titleUniFilled = 0
  let stillMissingCreator = 0
  let filesChanged = 0

  const missingWithBid = []
  const sampleBidByCreator = new Map()
  const extractedRows = []
  const overrideRows = []

  for (const file of files) {
    const filePath = path.join(TOURNAMENTS_DIR, file)
    const raw = fs.readFileSync(filePath, 'utf8')
    const data = JSON.parse(raw)
    let dirty = false

    for (const round of data.rounds || []) {
      for (const map of round.maps || []) {
        totalMaps++
        const slotKey = `${data.id}/${round.id}/${map.slot}`
        const abbrKey = `${data.id}/${round.abbreviation || round.id}/${map.slot}`
        let hit = byExactSlot.get(slotKey)
        const abbrHit = byAbbrSlot.get(abbrKey)
        const bidHit = map.beatmapId ? byBid.get(map.beatmapId) : undefined
        if (abbrHit) hit = mergeRecord(hit, abbrHit)
        if (bidHit) hit = mergeRecord(hit, bidHit)

        const parsedName = parseMapNameParts(map.name)

        if (hit) {
          if (!map.creator && hit.creator) {
            map.creator = hit.creator
            creatorFilled++
            dirty = true
          }
          const asciiArtist = hit.artist || parsedName.artist
          if (!map.artistUnicode && hit.artistUnicode && hit.artistUnicode !== asciiArtist) {
            map.artistUnicode = hit.artistUnicode
            artistUniFilled++
            dirty = true
          }
          const asciiTitle = hit.title || parsedName.title
          if (!map.titleUnicode && hit.titleUnicode && hit.titleUnicode !== asciiTitle) {
            map.titleUnicode = hit.titleUnicode
            titleUniFilled++
            dirty = true
          }
        }

        if (!map.creator) {
          stillMissingCreator++
          if (map.beatmapId && Number.isInteger(map.beatmapId) && map.beatmapId > 1) {
            missingWithBid.push({ filePath, data, round, map })
          }
        } else if (map.beatmapId && Number.isInteger(map.beatmapId) && map.beatmapId > 1) {
          const ck = map.creator.toLowerCase()
          if (!sampleBidByCreator.has(ck)) {
            sampleBidByCreator.set(ck, { creator: map.creator, beatmapId: map.beatmapId })
          }
        }

        const resolved = resolveMapperCredit(
          {
            creator: map.creator,
            version: parsedName.version,
            mapperOverride: map.mapper,
            beatmapId: map.beatmapId,
            slotKey,
          },
          credits,
        )
        if (resolved.source === 'extracted') {
          extractedRows.push({
            tournament: data.abbreviation || data.id,
            round: round.abbreviation || round.id,
            slot: map.slot,
            slotKey,
            creator: map.creator || '',
            mapper: resolved.mapper,
            rawVersion: parsedName.version,
            cleanVersion: resolved.cleanVersion,
          })
        } else if (resolved.source === 'override') {
          overrideRows.push({
            tournament: data.abbreviation || data.id,
            round: round.abbreviation || round.id,
            slot: map.slot,
            slotKey,
            creator: map.creator || '',
            mapper: resolved.mapper,
            rawVersion: parsedName.version,
            cleanVersion: resolved.cleanVersion,
          })
        }
      }
    }

    if (dirty) {
      filesChanged++
      if (!DRY_RUN) {
        const eol = raw.includes('\r\n') ? '\r\n' : '\n'
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2).replace(/\n/g, eol) + eol, 'utf8')
      }
    }
  }

  let osuFetched = 0
  if (FETCH_OSU) {
    if (!OSU_API_KEY) {
      console.error('需要设置环境变量 OSU_API_KEY 才能使用 --fetch-osu')
      process.exit(1)
    }
    const touchedFiles = new Map()
    const bidCache = new Map()
    for (const item of missingWithBid) {
      const bid = item.map.beatmapId
      let info = bidCache.get(bid)
      if (info === undefined) {
        info = await fetchOsuBeatmap(bid)
        bidCache.set(bid, info)
        await new Promise((r) => setTimeout(r, 120))
      }
      if (!info) continue
      const creator = clean(info.creator)
      if (creator && !isDirtyPackCreator(creator)) {
        item.map.creator = creator
        osuFetched++
        touchedFiles.set(item.filePath, item.data)
      }
      if (!item.map.name && info.artist && info.title) {
        item.map.name = `${clean(info.artist)} - ${clean(info.title)}${info.version ? ` [${clean(info.version)}]` : ''}`
        touchedFiles.set(item.filePath, item.data)
      }
    }
    if (!DRY_RUN) {
      for (const [filePath, data] of touchedFiles) {
        const raw = fs.readFileSync(filePath, 'utf8')
        const eol = raw.includes('\r\n') ? '\r\n' : '\n'
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2).replace(/\n/g, eol) + eol, 'utf8')
      }
    }
  }

  let renamesDetected = 0
  if (SYNC_RENAMES) {
    if (!OSU_API_KEY) {
      console.error('需要设置环境变量 OSU_API_KEY 才能使用 --sync-renames')
      process.exit(1)
    }
    const existingLower = new Set(Object.keys(credits.renames).map((k) => k.toLowerCase()))
    for (const { creator, beatmapId } of sampleBidByCreator.values()) {
      const info = await fetchOsuBeatmap(beatmapId)
      await new Promise((r) => setTimeout(r, 120))
      if (!info) continue
      const liveCreator = clean(info.creator)
      if (!liveCreator || liveCreator.toLowerCase() === creator.toLowerCase()) continue
      if (existingLower.has(creator.toLowerCase())) continue
      credits.renames[creator] = liveCreator
      existingLower.add(creator.toLowerCase())
      renamesDetected++
      console.log(`  [改名检测] ${creator} -> ${liveCreator} (via BID ${beatmapId})`)
    }
    if (renamesDetected > 0 && !DRY_RUN) {
      const sortedRenames = Object.fromEntries(
        Object.entries(credits.renames).sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
      )
      fs.writeFileSync(
        CREDITS_PATH,
        JSON.stringify({ ...credits, renames: sortedRenames }, null, 2) + '\n',
        'utf8',
      )
    }
  }

  if (!DRY_RUN) {
    fs.mkdirSync(path.dirname(AUDIT_OUT_PATH), { recursive: true })
    const esc = (s) => String(s || '').replace(/\|/g, '\\|')
    const lines = [
      '# 实际谱师自动提取与覆盖审核清单',
      '',
      `- 谱面总槽位：${totalMaps}`,
      `- 已有 creator 槽位：${totalMaps - stillMissingCreator} / ${totalMaps}（覆盖率 ${(((totalMaps - stillMissingCreator) / totalMaps) * 100).toFixed(1)}%）`,
      `- 本次回填 creator：${creatorFilled}，artistUnicode：${artistUniFilled}，titleUnicode：${titleUniFilled}`,
      `- 剩余缺 creator 且有 BID（可跑 \`--fetch-osu\` 补齐）：${missingWithBid.length}`,
      `- 自动提取他人 \`xxx's\` 槽位数：${extractedRows.length}`,
      `- 显式覆盖槽位数：${overrideRows.length}`,
      '',
      '如发现任何误提取，只需把对应 `slotKey` 或 `version:<原难度名>` 加入 `data/mapper-credits.json` 的 `keepCreator` 即可恢复使用原 Creator；如需修正为其他谱师，加入 `mapOverrides` 或在后台编辑该槽位的「实际谱师」字段。',
      '',
      '## 显式覆盖',
      '',
      '| 赛事/槽位 | 原 Creator | 实际谱师 | 清理后难度名 | 原难度名 |',
      '| --- | --- | --- | --- | --- |',
      ...overrideRows.map(
        (r) => `| ${r.tournament} ${r.round} ${r.slot} (\`${r.slotKey}\`) | ${esc(r.creator)} | **${esc(r.mapper)}** | ${esc(r.cleanVersion)} | ${esc(r.rawVersion)} |`,
      ),
      '',
      '## 自动提取（按原 Creator 分组）',
      '',
      '| 赛事/槽位 | 原 Creator | 提取谱师 | 清理后难度名 | 原难度名 |',
      '| --- | --- | --- | --- | --- |',
      ...extractedRows
        .sort((a, b) => a.creator.localeCompare(b.creator) || a.mapper.localeCompare(b.mapper))
        .map(
          (r) => `| ${r.tournament} ${r.round} ${r.slot} (\`${r.slotKey}\`) | ${esc(r.creator)} | **${esc(r.mapper)}** | ${esc(r.cleanVersion)} | ${esc(r.rawVersion)} |`,
        ),
      '',
    ]
    fs.writeFileSync(AUDIT_OUT_PATH, lines.join('\n'), 'utf8')
  }

  console.log(JSON.stringify({
    dryRun: DRY_RUN,
    totalMaps,
    filesChanged,
    creatorFilled,
    artistUniFilled,
    titleUniFilled,
    stillMissingCreator,
    missingWithBidCount: missingWithBid.length,
    osuFetched,
    renamesDetected,
    extractedSlots: extractedRows.length,
    overrideSlots: overrideRows.length,
    auditFile: AUDIT_OUT_PATH,
  }, null, 2))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
