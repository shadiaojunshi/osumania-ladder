'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import JSZip from 'jszip'
import { useT } from '@/lib/i18n'
import { isPlaceholderName, isUsableBeatmapId, usableBeatmapId, usableBeatmapsetId } from '@/lib/beatmapIds'
import { fetchWithNetworkRetry, isNetworkFailure } from '@/lib/fetchRetry'
import { createSerialQueue, downloadBeatmapOszBlob } from '@/lib/beatmapDownload'
import {
  applyPatches,
  applyStagedPatches,
  buildSlotBaseline,
  clearCommittedGroups,
  countStagedGroups,
  dropSlotFromGroups,
  parseStagedGroups,
  planFileDelete,
  serializeStagedGroups,
  slotPatchKey,
  stageIntoGroups,
  stagedPatchMap,
  stagedTournamentIds,
  type MapPatch,
  type PatchMap,
  type PatchOrigin,
  type PatchRound,
  type StagedGroups,
} from '@/lib/mapPatchCommit'

interface MapInfo {
  slot: string
  type: string
  name?: string
  beatmapId?: number
  beatmapsetId?: number
  creator?: string
  artistUnicode?: string
  titleUnicode?: string
}

interface TournamentRounds {
  id: string
  rounds: { id: string; abbreviation: string; maps: MapInfo[] }[]
}

const NSV_ELIGIBLE_EXCLUDED = new Set(['RC', 'LN', 'HB', 'TB'])
function isNsvEligible(type: string): boolean {
  return !NSV_ELIGIBLE_EXCLUDED.has(type)
}

const MAX_SIZE = 100 * 1024 * 1024

// 全局上传串行队列：浏览器端允许并发下载+裁剪，但 POST /api/maps/upload
// 必须一次只发一张，避免多个大 .osz multipart 同时占满 Cloudflare Workers 128MB 内存导致 503。
const uploadQueue = createSerialQueue()

// 补丁池的类型与纯逻辑在 @/lib/mapPatchCommit(可单测):
// 池条目 = { patch, origin },origin 决定提交时能不能覆盖远端已有的值。

// 从 .osu [Metadata] 解析出、可随上传一起回填的元数据子集。
type UploadMeta = Pick<OsuDiffInfo, 'artist' | 'artistUnicode' | 'title' | 'titleUnicode' | 'creator' | 'version' | 'beatmapId' | 'beatmapsetId'>
type UploadResult = { ok: true } | { ok: false; error: string }

interface BackfillSummary {
  staged: number
  nameOnly: number
  noFile: number
  errors: string[]
}

// 暂存的持久化位置。站长 2026-09-19:暂存要跨比赛,就不能只活在组件的 useState 里 ——
// 切 tab 会卸载组件、刷新会清空,于是又退化成"必须一个比赛存一次"。
const STAGED_STORAGE_KEY = 'osumania-ladder:map-uploader-staged:v1'

// ---------- 跨比赛统一保存 ----------
// 每一场比赛各自"读权威 JSON + 应用自己的补丁",最后打成**一个** batch 请求:
// N 场比赛 = 1 次 commit = 1 次 Pages 重建(R01 的编辑基准照旧逐文件校验)。
// 任一场读不到(凭据失效 / 限流 / 真不存在)就整次不写 —— 那正是 batch 端点的原子语义,
// 免得用户面对"哪几场进了、哪几场没进"的糊涂账。纯函数放模块级,不依赖组件状态。
interface PreparedCommit {
  items: { id: string; tournament: Record<string, unknown>; baseSha: string }[]
  /** 每场比赛各自真正写进去的 key(清池要逐场判定)。 */
  appliedByTournament: Map<string, string[]>
  unmatched: number
  skippedRemote: number
  /** 读不到 / 缺 sha 的比赛 id。 */
  failed: string[]
}

async function prepareCommit(snapshot: StagedGroups, ids: string[]): Promise<PreparedCommit> {
  const prepared: PreparedCommit = {
    items: [],
    appliedByTournament: new Map(),
    unmatched: 0,
    skippedRemote: 0,
    failed: [],
  }
  for (const id of ids) {
    const staged = snapshot.get(id)
    if (!staged || staged.size === 0) continue
    let payload: { tournament?: unknown; sha?: unknown } | null = null
    try {
      const res = await fetch(`/api/tournaments/${id}`)
      if (!res.ok) {
        prepared.failed.push(id)
        continue
      }
      payload = await res.json()
    } catch {
      prepared.failed.push(id)
      continue
    }
    const tournament = payload?.tournament as { rounds?: unknown } | undefined
    const sha = payload?.sha
    // 没有 sha 就没有编辑基准 —— batch 要求 baseSha 显式存在,不能拿"最新 HEAD"顶替。
    if (!tournament || !Array.isArray(tournament.rounds) || typeof sha !== 'string' || sha === '') {
      prepared.failed.push(id)
      continue
    }
    const result = applyStagedPatches(tournament.rounds as PatchRound[], staged)
    prepared.unmatched += result.unmatchedKeys.length
    prepared.skippedRemote += result.skippedRemote.length
    // 一条都写不进去(远端已有值 / slot 找不到)就不必把这个文件放进这次提交。
    if (result.appliedKeys.length === 0) continue
    prepared.appliedByTournament.set(id, result.appliedKeys)
    prepared.items.push({ id, tournament: tournament as Record<string, unknown>, baseSha: sha })
  }
  return prepared
}

export function MapUploader({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void } = {}) {
  const t = useT()
  const [tournaments, setTournaments] = useState<{ id: string }[]>([])
  // 读取比赛列表 / 单场比赛失败时的提示。后端在 GitHub 凭据失效或限流时会回
  // { error, code } 而不是数据 —— 过去被直接 setTournaments(错误对象)，
  // 紧接着渲染里的 tournaments.map 就把整个上传页打崩（R14）。
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [selectedTournament, setSelectedTournament] = useState<string>('')
  const [tournamentData, setTournamentData] = useState<TournamentRounds | null>(null)
  const [uploadedSlots, setUploadedSlots] = useState<Set<string>>(new Set())
  const [uploadedNsvSlots, setUploadedNsvSlots] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState<Record<string, boolean>>({})
  const [status, setStatus] = useState<Record<string, 'success' | 'error'>>({})
  const [errorMsg, setErrorMsg] = useState<Record<string, string>>({})
  // 跨轮、跨比赛暂存的元数据补丁池:key = 比赛 id,value = 那场比赛的补丁池。
  // 过去这里只有"当前这场比赛"的一份,切比赛就清空 → 必须一场一存。
  // 现在按比赛分组攒着,最后"保存全部"走一个 batch 请求 = 一次 commit / 一次重建。
  const [pendingPatches, setPendingPatches] = useState<StagedGroups>(new Map())
  // 读盘完成之前不能写盘,否则首次 effect 会拿空池把上次的存档清掉。
  const [stagedLoaded, setStagedLoaded] = useState(false)
  // 这次打开页面从存档里捞回来的条数(只做提示,dirty 判定不看它)。
  const [restoredCount, setRestoredCount] = useState(0)
  const [savingMeta, setSavingMeta] = useState(false)
  const [saveMsg, setSaveMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  // 异步回调里用 ref 读"现在还在不在看同一场比赛",避免把 A 的结果写进 B。
  const selectedTournamentRef = useRef(selectedTournament)
  // 异步回调(loadTournament / commitPending)里要用**最新**的暂存池,不能吃渲染闭包。
  const stagedGroupsRef = useRef(pendingPatches)
  // 切换比赛的请求令牌:只有令牌仍是最新那次切换,才允许写 UI 状态。
  const loadTokenRef = useRef(0)
  // 存档里每个 slot 的 name/BID(删除文件后把本地回显退回去用,见 buildSlotBaseline)。
  const slotBaselineRef = useRef<PatchMap>(new Map())

  useEffect(() => {
    selectedTournamentRef.current = selectedTournament
    stagedGroupsRef.current = pendingPatches
  }, [selectedTournament, pendingPatches])

  const loadTournamentList = useCallback(async () => {
    try {
      const res = await fetch('/api/tournaments')
      const payload: unknown = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error((payload as { error?: string } | null)?.error || `HTTP ${res.status}`)
      }
      // 列表端点只回数组。收到别的形状（错误对象 / HTML）一律当失败 ——
      // 绝不能塞进 state:渲染时的 tournaments.map 会直接抛。
      if (!Array.isArray(payload)) throw new Error(t('mapUpload.listNotArray'))
      setTournaments(payload as { id: string }[])
      setFetchError(null)
    } catch (e) {
      // 失败保留上一次的列表（首次就是空），只提示错误 —— 不用空数据覆盖。
      setFetchError((e as Error).message)
    }
  }, [t])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) void loadTournamentList()
    })
    return () => { cancelled = true }
  }, [loadTournamentList])

  // 读盘:localStorage 只在浏览器里有,所以放在 mount 之后(SSR 首帧不碰 window)。
  // 内容坏掉 / 被禁用一律当作"没有暂存" —— 上传页不能因为一份脏存档打不开。
  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (cancelled) return
      let restored = 0
      try {
        const raw = window.localStorage.getItem(STAGED_STORAGE_KEY)
        if (raw) {
          const groups = parseStagedGroups(JSON.parse(raw))
          restored = countStagedGroups(groups)
          if (restored > 0) setPendingPatches((current) => (countStagedGroups(current) > 0 ? current : groups))
        }
      } catch {
        /* storage 被禁用 / 存档坏掉 */
      }
      setRestoredCount(restored)
      setStagedLoaded(true)
    })
    return () => { cancelled = true }
  }, [])

  // 写盘:暂存一变就落盘,刷页 / 关掉再回来都还在(这就是"跨比赛"的底气)。
  useEffect(() => {
    if (!stagedLoaded) return
    try {
      if (pendingPatches.size === 0) window.localStorage.removeItem(STAGED_STORAGE_KEY)
      else window.localStorage.setItem(STAGED_STORAGE_KEY, JSON.stringify(serializeStagedGroups(pendingPatches)))
    } catch {
      /* 配额满 / 隐私模式:存不下也不能影响页面,页内暂存照旧 */
    }
  }, [pendingPatches, stagedLoaded])

  // 有未保存暂存时上报 dirty,让 admin 外壳在切 tab 时拦截。
  useEffect(() => {
    onDirtyChange?.(countStagedGroups(pendingPatches) > 0)
  }, [pendingPatches, onDirtyChange])

  // 关/刷浏览器时,若有未保存暂存则拦。写盘失败(隐私模式)时它是最后一道保护。
  useEffect(() => {
    if (countStagedGroups(pendingPatches) === 0) return
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [pendingPatches])

  // 本地回显:只改前端 state,不触网。暂存时用,让每张图 row 立即看到新 name/BID。
  const applyPatchesLocal = useCallback((patches: PatchMap) => {
    setTournamentData((prev) => {
      if (!prev) return prev
      const rounds = prev.rounds.map((r) => ({ ...r, maps: r.maps.map((m) => ({ ...m })) as unknown as Record<string, unknown>[] }))
      applyPatches(rounds, patches)
      return {
        id: prev.id,
        rounds: rounds.map((r) => ({
          id: r.id as unknown as string,
          abbreviation: (r as unknown as { abbreviation: string }).abbreviation,
          maps: (r.maps as unknown as MapInfo[]).map((m) => ({
            slot: m.slot,
            type: m.type,
            name: m.name,
            beatmapId: m.beatmapId,
            beatmapsetId: m.beatmapsetId,
            creator: m.creator,
            artistUnicode: m.artistUnicode,
            titleUnicode: m.titleUnicode,
          })),
        })),
      }
    })
  }, [])

  const loadTournament = async (id: string) => {
    // 注:切比赛**不再**丢暂存(2026-09-19)—— 池子按比赛分组,每场比赛自己的补丁
    // 挂在 stagedGroupsRef 里,所以这里不需要再 confirm 一次"切换会丢失"。
    // 有写操作在飞时不允许换比赛:A 的完成回调会往 B 的状态里写。
    const busy = savingMeta || backfillRunning || Object.values(uploading).some(Boolean)
    if (id !== selectedTournament && busy) {
      setSaveMsg({ kind: 'err', text: t('mapUpload.stage.switchBusy') })
      return
    }

    // 每次切换换一个令牌,并清掉上一场的上传/勾选/错误/进度 —— 不把 A 的状态留在 B。
    // 注意:这里**不动**暂存池 —— 它是跨比赛的,切走再切回来还要接着攒。
    const token = loadTokenRef.current + 1
    loadTokenRef.current = token
    selectedTournamentRef.current = id
    setSaveMsg(null)
    setSelectedTournament(id)
    setUploadedSlots(new Set())
    setUploadedNsvSlots(new Set())
    setStatus({})
    setErrorMsg({})
    setUploading({})
    setBackfillSummary(null)
    setBackfillProgress({ done: 0, total: 0 })
    if (!id) { setTournamentData(null); return }
    setLoading(true)
    setFetchError(null)
    try {
      const [tourRes, statusRes] = await Promise.all([
        fetch(`/api/tournaments/${id}`),
        fetch(`/api/maps/status?tournamentId=${id}`),
      ])
      // 期间又切过比赛 → 整体丢弃,一个 UI 字段都不写。
      if (token !== loadTokenRef.current) return
      if (!tourRes.ok) {
        // 把后端分类过的原因带出来（凭据失效 / 限流 / 这比赛真的不存在）,
        // 而不是像过去那样一律静默清空。
        const body = (await tourRes.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `HTTP ${tourRes.status}`)
      }
      const { tournament } = await tourRes.json()
      setTournamentData(tournament)
      slotBaselineRef.current = buildSlotBaseline(
        (tournament.rounds || []) as { id: string; maps: Record<string, unknown>[] }[],
      )
      // 这场比赛自己那份暂存要回放出来:切走再切回来,行上仍然是"我刚补的信息",
      // 而不是被远端旧值盖回去。用 ref 读最新池子(这个函数在 await 之后才走到这里)。
      const staged = stagedPatchMap(stagedGroupsRef.current.get(id))
      if (staged.size > 0) applyPatchesLocal(staged)
      if (statusRes.ok) {
        const { uploaded, uploadedNsv } = await statusRes.json()
        if (token !== loadTokenRef.current) return
        setUploadedSlots(new Set((uploaded as string[]) || []))
        setUploadedNsvSlots(new Set((uploadedNsv as string[]) || []))
      } else {
        // 状态读不到就当"没有已上传":绝不能沿用上一场比赛的勾选。
        setUploadedSlots(new Set())
        setUploadedNsvSlots(new Set())
      }
    } catch (e) {
      if (token === loadTokenRef.current) {
        setTournamentData(null)
        setFetchError((e as Error).message)
      }
    } finally {
      if (token === loadTokenRef.current) setLoading(false)
    }
  }

  const cellKey = (roundId: string, slot: string, isNsv: boolean) =>
    `${roundId}/${slot}${isNsv ? '#nsv' : ''}`

  // 暂存本轮:合进**当前这场比赛**那一组 + 本地回显。不触网、不重建。
  // origin='fill'(默认)只补"原本缺失"的字段,提交时不会覆盖远端已有的值;
  // 'explicit' 表示用户明确指定(如贴 BID 补传),照写。
  // 攒哪一场按 ref 取(异步补全回调里也要落到"发起时那场比赛")。
  const stagePatches = useCallback((patches: PatchMap, origin: PatchOrigin = 'fill') => {
    if (patches.size === 0) return
    const tournamentId = selectedTournamentRef.current
    if (!tournamentId) return
    setPendingPatches((prev) => stageIntoGroups(prev, tournamentId, patches, origin))
    setRestoredCount(0)
    applyPatchesLocal(patches)
    setSaveMsg(null)
  }, [applyPatchesLocal])

  // ---------- 一键补全:从 R2 已有 .osz 反解 [Metadata],补缺失的 name/BID ----------

  // 找出"R2 有文件但 JSON 缺 name 或 BID"的 slot——补全按钮只处理这批。
  //
  // 两处判"缺"都要用**共享判读**,不能写朴素的存在性判断,否则这些 slot 到不了这里,
  // 下游的补丁再对也没用(入口就把它们滤掉了):
  //   · 占位 ID(0/1/负数)= 没有 BID —— `isUsableBeatmapId`(R20 修的那条);
  //   · 占位名(`name === slot`,如 `"RC1"`)= 没有曲名 —— `isPlaceholderName`。
  // 后者是 2026-09-20「小字」bug 的另一半:提交端 `hasRemoteValue` 已经把占位名当成
  // "没有曲名"了,但候选筛选原本用 `m.name` 朴素判"有",于是全库那批"占位名 + 可用
  // 真 BID"的槽位(ASC 2025 88 个槽位里 80 个、4DM2023 98 个里 98 个,全库共 214 处)
  // **永远进不了补全**,停在"BID 是真值、曲名仍是记号"的半吊子状态。两条判据必须同口径。
  //
  // ⚠️ 已知够不到的一批:全库另有 12 处 name 是记号但**不与 slot 同名** ——
  // ASC 2025 资格赛 8 处(`slot:"ST1"` / `name:"SV1"`)、NMWC 2025 两处(`RC4`/`RC5`·`RC6`)、
  // CN Cup 2025 两处(`ST4`/`RC4`、`DF`/`RC8`)。`isPlaceholderName` 判不出来,要覆盖它们
  // 得放宽到 `tournamentDiagnostics.ts` 的正则口径 —— 那会连带影响提交端,先不动。
  const backfillCandidates = useMemo(() => {
    const list: { roundId: string; slot: string }[] = []
    if (!tournamentData) return list
    for (const round of tournamentData.rounds) {
      for (const m of round.maps) {
        if (!uploadedSlots.has(`${round.id}/${m.slot}`)) continue
        if (m.name && !isPlaceholderName(m.name, m.slot) && isUsableBeatmapId(m.beatmapId)) continue
        list.push({ roundId: round.id, slot: m.slot })
      }
    }
    return list
  }, [tournamentData, uploadedSlots])

  const [backfillRunning, setBackfillRunning] = useState(false)
  const [backfillProgress, setBackfillProgress] = useState({ done: 0, total: 0 })
  const [backfillSummary, setBackfillSummary] = useState<BackfillSummary | null>(null)

  const runBackfill = useCallback(async () => {
    if (backfillRunning || backfillCandidates.length === 0) return
    // 绑定这次补全属于哪场比赛:切走后不再往界面/补丁池写结果。
    const opTournament = selectedTournament
    const stillCurrent = () => selectedTournamentRef.current === opTournament
    setBackfillRunning(true)
    setBackfillSummary(null)
    setBackfillProgress({ done: 0, total: backfillCandidates.length })

    const summary: BackfillSummary = { staged: 0, nameOnly: 0, noFile: 0, errors: [] }
    // 分批请求,单批 80 个 slot,给 R2 list/range 读留余量。
    const BATCH = 80
    for (let i = 0; i < backfillCandidates.length; i += BATCH) {
      if (!stillCurrent()) break
      const batch: { roundId: string; slot: string }[] = backfillCandidates.slice(i, i + BATCH)
      // 两段各自百分号编码再拼 —— 槽位名里可能有 `&`/`/`/`(` 等字符,字面拼会被后端切开。
      const roundsParam = batch
        .map(c => `${encodeURIComponent(c.roundId)}:${encodeURIComponent(c.slot)}`)
        .join('&')
      try {
        const res = await fetch(`/api/maps/meta?tournamentId=${opTournament}&rounds=${encodeURIComponent(roundsParam)}`)
        const body = await res.json().catch(() => ({})) as {
          results?: Record<string, {
            status: string
            artist?: string
            artistUnicode?: string
            title?: string
            titleUnicode?: string
            creator?: string
            version?: string
            beatmapId?: number
            beatmapsetId?: number
            unsubmitted?: boolean
            error?: string
          }>
          error?: string
        }
        if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)

        const patches: PatchMap = new Map()
        for (const c of batch) {
          const ck = `${c.roundId}:${c.slot}`
          const r = body.results?.[ck]
          if (!r) continue
          if (r.status === 'no-file') { summary.noFile++; continue }
          if (r.status !== 'ok') {
            summary.errors.push(`${c.slot}(${r.error || r.status})`)
            continue
          }
          const patch: MapPatch = {}
          const cur = tournamentData?.rounds.find(rr => rr.id === c.roundId)?.maps.find(mm => mm.slot === c.slot)
          // 发的是 fill 补丁,所以只能声明"我补的是缺口" —— 判断缺口的口径必须和池子
          // 里的 hasRemoteValue 一致(占位名 = 没有曲名、占位 ID = 没有 ID)。
          // 反过来说:别在这里拿 isUsable* 的**结果**去回显。`cur` 是权威数据、不是池子,
          // 覆盖它会把用户已有的(或已暂存的)值显示成"空",看着像数据丢了。
          const nameMissing = !cur?.name || isPlaceholderName(cur.name, c.slot)
          if (nameMissing && r.artist && r.title) {
            patch.name = `${r.artist} - ${r.title}${r.version ? ` [${r.version}]` : ''}`
          }
          if (!isUsableBeatmapId(cur?.beatmapId) && r.beatmapId) patch.beatmapId = r.beatmapId
          if (!isUsableBeatmapId(cur?.beatmapsetId) && r.beatmapsetId) patch.beatmapsetId = r.beatmapsetId
          if (!cur?.creator && r.creator) patch.creator = r.creator
          if (!cur?.artistUnicode && r.artistUnicode && r.artistUnicode !== r.artist) patch.artistUnicode = r.artistUnicode
          if (!cur?.titleUnicode && r.titleUnicode && r.titleUnicode !== r.title) patch.titleUnicode = r.titleUnicode
          if (Object.keys(patch).length === 0) continue
          patches.set(`${c.roundId}/${c.slot}`, patch)
          if (patch.beatmapId) summary.staged++; else summary.nameOnly++
        }
        if (patches.size > 0 && stillCurrent()) stagePatches(patches, 'fill')
      } catch (err) {
        if (stillCurrent()) summary.errors.push(err instanceof Error ? err.message : String(err))
      }
      if (!stillCurrent()) break
      setBackfillProgress({ done: Math.min(i + BATCH, backfillCandidates.length), total: backfillCandidates.length })
    }

    // backfillRunning 是全局 UI 标志(不是某场比赛的数据):无论上下文有没有变都要关掉,
    // 否则按钮会永久停在"补全中"、连比赛都切不了。
    setBackfillRunning(false)
    if (!stillCurrent()) return
    setBackfillSummary(summary)
  }, [backfillRunning, backfillCandidates, selectedTournament, tournamentData, stagePatches])

  const uploadFile = useCallback(async (roundId: string, slot: string, file: File, isNsv: boolean, meta?: UploadMeta): Promise<UploadResult> => {
    // 记下这次操作属于哪场比赛:完成回调只在"这场比赛仍被选中"时才写 UI,
    // 否则 A 的上传结果会污染 B 的勾选/错误/补丁池。
    const opTournament = selectedTournament
    const stillCurrent = () => selectedTournamentRef.current === opTournament
    const key = cellKey(roundId, slot, isNsv)
    setUploading(prev => ({ ...prev, [key]: true }))
    setStatus(prev => { const n = { ...prev }; delete n[key]; return n })
    setErrorMsg(prev => { const n = { ...prev }; delete n[key]; return n })

    try {
      if (!file.name.endsWith('.osz')) return { ok: false, error: 'not a .osz file' }

      if (file.size > MAX_SIZE) {
        const msg = t('mapUpload.alert.fileTooBig', { n: MAX_SIZE / 1024 / 1024 })
        setStatus(prev => ({ ...prev, [key]: 'error' }))
        setErrorMsg(prev => ({ ...prev, [key]: msg }))
        alert(msg)
        return { ok: false, error: msg }
      }

      // 上传排队串行发出，避免并发大文件 multipart 打爆 Workers 128MB 内存限制（HTTP 503）。
      // 瞬时失败（网络抖动 / 5xx）最多试 4 次、指数退避；4xx（权限/参数）不重试。
      const outcome = await uploadQueue.run(async (): Promise<{ ok: true } | { ok: false; error: string; switched?: boolean }> => {
        if (!stillCurrent()) return { ok: false, error: 'tournament switched', switched: true }
        let lastErr = ''
        const MAX_ATTEMPTS = 4
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          // FormData/File stream 只能消费一次,每次重试都重建。
          const formData = new FormData()
          formData.append('tournamentId', opTournament)
          formData.append('roundId', roundId)
          formData.append('slot', slot)
          formData.append('file', file)
          if (isNsv) formData.append('nsv', '1')

          let res: Response
          try {
            res = await fetch('/api/maps/upload', { method: 'POST', body: formData })
          } catch (netErr) {
            lastErr = netErr instanceof Error ? netErr.message : String(netErr)
            if (attempt + 1 < MAX_ATTEMPTS) await new Promise(r => setTimeout(r, 600 * (2 ** attempt)))
            continue
          }

          if (res.ok) return { ok: true }

          const body = await res.json().catch(() => ({})) as { error?: string }
          lastErr = body.error || `HTTP ${res.status}`
          // 4xx 是确定性失败(权限/字段/过大),重试没用。
          if (res.status >= 400 && res.status < 500) break
          if (attempt + 1 < MAX_ATTEMPTS) await new Promise(r => setTimeout(r, 600 * (2 ** attempt)))
        }
        return { ok: false, error: lastErr || 'upload failed' }
      })

      if (!outcome.ok) {
        if (outcome.switched) return { ok: false, error: outcome.error }
        throw new Error(outcome.error)
      }
      // 期间切了比赛 → 结果整体丢弃(文件已经传上去了,但不要写进 B 的界面状态)。
      if (!stillCurrent()) return { ok: false, error: 'tournament switched' }

      setStatus(prev => ({ ...prev, [key]: 'success' }))
      const setKey = `${roundId}/${slot}`
      if (isNsv) setUploadedNsvSlots(prev => new Set([...prev, setKey]))
      else setUploadedSlots(prev => new Set([...prev, setKey]))

      // 手动上传也回填元数据:从 .osu [Metadata] 解析出的 artist/title/version/BID。
      // 只补缺失字段,绝不覆盖 JSON 里已有的值;NSV 文件与主文件同曲,不重复暂存。
      // origin='fill':提交时也不会覆盖远端刚填进去的值。
      if (!isNsv && meta && (meta.artist || meta.title || meta.creator || meta.beatmapId)) {
        const patch: MapPatch = {}
        const cur = tournamentData?.rounds.find(r => r.id === roundId)?.maps.find(m => m.slot === slot)
        const builtName = meta.artist && meta.title
          ? `${meta.artist} - ${meta.title}${meta.version ? ` [${meta.version}]` : ''}`
          : undefined
        // 判"缺"必须与提交端 `hasRemoteValue` 同口径(占位名 = 没有曲名、占位 ID = 没有 ID):
        // 用朴素 `!cur?.name` 的话,`name` 是槽位记号的槽位在这里就被当成"已有名字",
        // 补丁根本不发 —— 上传了一张真谱面,行上却还是那行小字。
        // 2026-09-21 补:上一轮只把「一键补全」那条路径改成了共享判读,这条**手传**路径漏了,
        // 同一个洞。
        if (builtName && (!cur?.name || isPlaceholderName(cur.name, slot))) patch.name = builtName
        if (meta.beatmapId && !isUsableBeatmapId(cur?.beatmapId)) patch.beatmapId = meta.beatmapId
        if (meta.beatmapsetId && !isUsableBeatmapId(cur?.beatmapsetId)) patch.beatmapsetId = meta.beatmapsetId
        if (meta.creator && !cur?.creator) patch.creator = meta.creator
        if (meta.artistUnicode && meta.artistUnicode !== meta.artist && !cur?.artistUnicode) patch.artistUnicode = meta.artistUnicode
        if (meta.titleUnicode && meta.titleUnicode !== meta.title && !cur?.titleUnicode) patch.titleUnicode = meta.titleUnicode
        if (Object.keys(patch).length > 0) {
          stagePatches(new Map([[`${roundId}/${slot}`, patch]]), 'fill')
        }
      }
      return { ok: true }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (stillCurrent()) {
        setStatus(prev => ({ ...prev, [key]: 'error' }))
        setErrorMsg(prev => ({ ...prev, [key]: msg }))
      }
      return { ok: false, error: msg }
    } finally {
      if (stillCurrent()) setUploading(prev => ({ ...prev, [key]: false }))
    }
  }, [selectedTournament, tournamentData, stagePatches, t])

  const uploadThreeFiles = useCallback(async (roundId: string, slot: string, osuFile: File, audioFile: File, bgFile: File, isNsv: boolean) => {
    const totalSize = osuFile.size + audioFile.size + bgFile.size
    if (totalSize > MAX_SIZE) {
      alert(t('mapUpload.alert.totalTooBig', { n: MAX_SIZE / 1024 / 1024 }))
      return
    }
    // .osu 文本先读出来解析 [Metadata],随上传一起回填 name/BID。
    const meta = parseOsuMeta(await osuFile.text())
    const zip = new JSZip()
    zip.file(osuFile.name, osuFile)
    zip.file(audioFile.name, audioFile)
    zip.file(bgFile.name, bgFile)
    const blob = await zip.generateAsync({ type: 'blob' })
    const oszFile = new File([blob], `${slot}${isNsv ? '.nsv' : ''}.osz`, { type: 'application/octet-stream' })
    await uploadFile(roundId, slot, oszFile, isNsv, meta)
  }, [uploadFile, t])

  // 统一保存:把**所有比赛**的待提交补丁打成一次 batch(一次 commit / 一次重建)。
  // 补丁解析的纯逻辑在 @/lib/mapPatchCommit(可单测),批量写入契约见
  // functions/api/tournaments/batch.ts。
  const commitPending = useCallback(async () => {
    if (savingMeta) return
    // 哪些比赛有暂存(插入序 = 攒进来的先后,提交顺序稳定)。
    const ids = stagedTournamentIds(pendingPatches)
    if (ids.length === 0) return
    const fileCount = countStagedGroups(pendingPatches)
    // 提交快照:只有"本次提交过 + 期间没被改写 + 真的写进去了"的条目才清(逐场判定)。
    const snapshot: StagedGroups = new Map(pendingPatches)
    setSavingMeta(true)
    setSaveMsg(null)
    setRestoredCount(0)
    try {
      let prepared = await prepareCommit(snapshot, ids)
      if (prepared.failed.length > 0) {
        // 读不到比赛就不能当编辑基准 —— 整次不写,免得"哪几场进了"变成糊涂账。
        setSaveMsg({ kind: 'err', text: t('mapUpload.stage.readFailed', { ids: prepared.failed.join(', ') }) })
        return
      }
      if (prepared.items.length === 0) {
        // 一条都没写进去(全部被远端已有值挡住,或 slot 在数据里找不到):
        // 保留暂存池让用户手动处理,绝不擅自清空。
        setSaveMsg({ kind: 'err', text: t('mapUpload.stage.saveNoMatch') })
        return
      }

      const send = (items: PreparedCommit['items']) => fetch('/api/tournaments/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, summary: `Backfill map metadata (${items.length} files)` }),
      })

      let res = await send(prepared.items)
      let payload = (await res.json().catch(() => ({}))) as {
        error?: string
        conflicts?: { id: string; reason: string }[]
      }

      // 整批被 409 挡下 → 多半只是"读完到提交之间又有人推进了 HEAD"。
      // 全部重读一次最新版(拿新 sha)再投一次就够:fill 补丁本来就不覆盖远端已有的值,
      // 重放是安全的,不必像后台的整份草稿那样做三方合并。
      if (res.status === 409) {
        const retried = await prepareCommit(snapshot, ids)
        if (retried.failed.length === 0 && retried.items.length > 0) {
          res = await send(retried.items)
          payload = (await res.json().catch(() => ({}))) as typeof payload
          if (res.ok) prepared = retried
        }
      }

      if (res.status === 409) {
        // 还是冲突:整批一个文件都没写,暂存全留着,把冲突的比赛点名给用户。
        const names = (payload.conflicts || []).map((conflict) => conflict.id).join(', ')
        setSaveMsg({ kind: 'err', text: t('mapUpload.stage.conflict', { ids: names || '—' }) })
        return
      }
      if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`)

      // 只移除"本次提交过 + 期间没被改写 + 真的写进去了"的条目(逐场比赛判定):
      // 提交期间新加/改写的补丁、以及这场没写进去的条目,都保留在池里。
      setPendingPatches((current) => clearCommittedGroups(snapshot, current, prepared.appliedByTournament))

      // 正在看的那场比赛若是本次提交的一部分,就用权威版刷新回显 +
      // 重置"存档值"(下一次删除文件要退回的基准)。
      const committed = prepared.items.find((item) => item.id === selectedTournamentRef.current)
      if (committed) {
        const rounds = (committed.tournament.rounds || []) as {
          id: string
          abbreviation?: string
          maps: Record<string, unknown>[]
        }[]
        setTournamentData({
          id: committed.id,
          rounds: rounds.map((round) => ({
            id: round.id,
            abbreviation: round.abbreviation as string,
            maps: round.maps.map((map) => ({
              slot: map.slot as string,
              type: map.type as string,
              name: map.name as string | undefined,
              beatmapId: map.beatmapId as number | undefined,
              beatmapsetId: map.beatmapsetId as number | undefined,
              creator: map.creator as string | undefined,
              artistUnicode: map.artistUnicode as string | undefined,
              titleUnicode: map.titleUnicode as string | undefined,
            })),
          })),
        })
        slotBaselineRef.current = buildSlotBaseline(rounds)
        // 池里还留着这场比赛**没写进去**的条目(远端已有值 / slot 找不到)→ 回显照旧挂上,
        // 免得刚提交完行上的信息突然退回成权威值,让人以为补丁丢了(与切回来时的回放一致)。
        const stillStaged = stagedPatchMap(stagedGroupsRef.current.get(committed.id))
        if (stillStaged.size > 0) applyPatchesLocal(stillStaged)
      }

      let applied = 0
      for (const keys of prepared.appliedByTournament.values()) applied += keys.length
      const parts = [t('mapUpload.stage.saved', { n: applied, tournaments: prepared.items.length })]
      if (prepared.skippedRemote > 0) {
        parts.push(t('mapUpload.stage.skippedRemote', { n: prepared.skippedRemote }))
      }
      if (prepared.unmatched > 0) {
        parts.push(t('mapUpload.stage.unmatched', { n: prepared.unmatched }))
      }
      setSaveMsg({ kind: prepared.unmatched > 0 ? 'err' : 'ok', text: parts.join(' ') })
    } catch (err) {
      setSaveMsg({ kind: 'err', text: t('mapUpload.stage.saveFailed', { msg: err instanceof Error ? err.message : String(err) }) })
    } finally {
      setSavingMeta(false)
    }
  }, [savingMeta, pendingPatches, t, applyPatchesLocal])

  // 手动清空暂存池(未被写进去的补丁不会被自动丢掉,所以需要一个出口)。清的是全部比赛。
  const clearPending = useCallback(() => {
    if (pendingPatches.size === 0) return
    if (!confirm(t('mapUpload.stage.clearConfirm', {
      n: countStagedGroups(pendingPatches),
      tournaments: pendingPatches.size,
    }))) return
    setPendingPatches(new Map())
    setRestoredCount(0)
    setSaveMsg(null)
  }, [pendingPatches, t])

  // 重新对账"哪些 slot 有文件"。删除之后拉一次:文件也可能在别处被删/被传
  // (回收站页、另一个标签页),只按本地这一次删除记账会留下过期的勾选。
  // 读不到就**保留现状** —— 绝不能像初次加载那样清空勾选(那会让整页看起来都没传)。
  const refreshUploadedSlots = useCallback(async (tournamentId: string) => {
    const token = loadTokenRef.current
    try {
      const res = await fetch(`/api/maps/status?tournamentId=${tournamentId}`)
      if (!res.ok) return
      const payload = (await res.json()) as { uploaded?: string[]; uploadedNsv?: string[] }
      if (token !== loadTokenRef.current || selectedTournamentRef.current !== tournamentId) return
      setUploadedSlots(new Set(payload.uploaded || []))
      setUploadedNsvSlots(new Set(payload.uploadedNsv || []))
    } catch {
      // 网络抖动:保留现状,下一次操作会再对一次账。
    }
  }, [])

  const deleteFile = useCallback(async (roundId: string, slot: string, isNsv: boolean) => {
    const setKey = `${roundId}/${slot}`
    const cKey = cellKey(roundId, slot, isNsv)
    if (!confirm(t('mapUpload.confirm.delete', { slot, nsvSuffix: isNsv ? ' (NSV)' : '' }))) return
    const opTournament = selectedTournament
    const stillCurrent = () => selectedTournamentRef.current === opTournament
    try {
      const res = await fetch('/api/maps/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tournamentId: opTournament, roundId, slot, nsv: isNsv }),
      })
      if (!res.ok) throw new Error()
      if (!stillCurrent()) return
      if (isNsv) setUploadedNsvSlots(prev => { const n = new Set(prev); n.delete(setKey); return n })
      else setUploadedSlots(prev => { const n = new Set(prev); n.delete(setKey); return n })
      setStatus(prev => { const n = { ...prev }; delete n[cKey]; return n })

      // 文件删了,这个 slot 的**本地信息**也要跟着退回去(站长 2026-09-17 反馈):
      // 手传时从文件里读出的 name/BID 是"暂存 + 本地回显"两份,删除只清了文件与勾选,
      // 于是行上一直显示那份**已删除文件**的信息,保存时还会把它写进 JSON;
      // 之后再补传,看到的仍是"先前那份信息"。
      // 只处理**主文件**:name/BID 是从主图读出来的,删 NSV 变体不该动它们。
      const patchKey = slotPatchKey(roundId, slot)
      if (!isNsv) {
        // 丢什么、回显退回什么,规则在 planFileDelete 里(可单测):
        //   · fill 条目 = 上传时从那个 .osz 读出来的 → 与文件同寿,丢池 + 退回存档值;
        //   · explicit 条目 = 用户刚明确指定的(贴 BID 补传、清空旧信息)→ 与文件无关,留着。
        // 后者是 2026-09-20「小字」bug 的根:旧代码无条件丢池 + 退回存档值,把用户刚下的
        // 清空补丁一并推翻、又把存档里的旧曲名(或占位名)挂回行上 → 小字又回来。
        const plan = planFileDelete(
          stagedGroupsRef.current.get(opTournament)?.get(patchKey),
          slotBaselineRef.current.get(patchKey),
          slot,
        )
        if (plan.dropStaged) {
          setPendingPatches((prev) => dropSlotFromGroups(prev, opTournament, patchKey))
        }
        // 只丢**这场比赛**这个 slot 的暂存 —— 别的比赛的暂存一动不动。
        if (plan.rollback) {
          applyPatchesLocal(new Map([[patchKey, plan.rollback]]))
        }
      }

      // 再跟服务端对一次账(文件可能在别处被删/被传)。
      void refreshUploadedSlots(opTournament)
    } catch {
      if (stillCurrent()) alert(t('mapUpload.alert.deleteFailed'))
    }
  }, [selectedTournament, t, applyPatchesLocal, refreshUploadedSlots])

  const totalMaps = tournamentData?.rounds.reduce((s, r) => s + r.maps.length, 0) || 0
  const uploadedCount = uploadedSlots.size

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm p-4">
        <h3 className="text-sm font-medium text-gray-900 dark:text-neutral-100 mb-3">{t('mapUpload.title')}</h3>
        <p className="text-xs text-gray-400 dark:text-neutral-500 mb-4">{t('mapUpload.subtitle', { n: MAX_SIZE / 1024 / 1024 })}</p>

        <select
          value={selectedTournament}
          onChange={(e) => loadTournament(e.target.value)}
          className="w-full px-3 py-2 border border-gray-300 dark:border-neutral-700 rounded-md text-sm bg-white dark:bg-neutral-900 text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-purple-400"
        >
          <option value="">{t('mapUpload.selectTournament')}</option>
          {tournaments.map(t => (
            <option key={t.id} value={t.id}>{t.id}</option>
          ))}
        </select>
        {fetchError && (
          <p className="mt-2 text-xs text-red-600 dark:text-red-400 flex items-start gap-2">
            <span className="flex-1">{t('mapUpload.loadFailed', { error: fetchError })}</span>
            <button
              type="button"
              onClick={() => {
                if (selectedTournament) void loadTournament(selectedTournament)
                else void loadTournamentList()
              }}
              className="shrink-0 underline hover:no-underline"
            >
              {t('mapUpload.retry')}
            </button>
          </p>
        )}
        {/* 暂存是跨比赛的:换比赛接着攒、刷新也不丢,最后统一保存一次。
            站长 2026-09-19 —— 过去切比赛会清空,所以必须一场一存。 */}
        {restoredCount > 0 ? (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
            {t('mapUpload.stage.restored', { n: restoredCount, tournaments: pendingPatches.size })}
          </p>
        ) : (
          <p className="mt-2 text-xs text-gray-400 dark:text-neutral-500">{t('mapUpload.stage.hint')}</p>
        )}
      </div>

      {loading && <div className="text-center text-gray-400 dark:text-neutral-500 text-sm py-8">{t('mapUpload.loading')}</div>}

      {tournamentData && !loading && (
        <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm p-4">
          <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
            <h3 className="text-sm font-medium text-gray-900 dark:text-neutral-100">{tournamentData.id}</h3>
            <div className="flex items-center gap-2">
              {backfillCandidates.length > 0 && (
                <button
                  onClick={runBackfill}
                  disabled={backfillRunning}
                  className="px-2.5 py-1 text-xs bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-200 rounded hover:bg-indigo-100 dark:hover:bg-indigo-900/50 border border-indigo-200 dark:border-indigo-800 disabled:opacity-50 shrink-0"
                  title={t('mapUpload.backfill.title', { n: backfillCandidates.length })}
                >
                  {backfillRunning
                    ? t('mapUpload.backfill.running', { done: backfillProgress.done, total: backfillProgress.total })
                    : t('mapUpload.backfill.button', { n: backfillCandidates.length })}
                </button>
              )}
              <span className="text-xs text-gray-500 dark:text-neutral-400">
                {t('mapUpload.uploadedSummary', { ok: uploadedCount, total: totalMaps })}
              </span>
            </div>
          </div>

          {backfillSummary && (
            <div className="mb-3 px-3 py-2 rounded text-xs bg-gray-50 dark:bg-neutral-900/50 border border-gray-200 dark:border-neutral-800 text-gray-600 dark:text-neutral-300">
              {t('mapUpload.backfill.summary', {
                staged: backfillSummary.staged,
                nameOnly: backfillSummary.nameOnly,
                noFile: backfillSummary.noFile,
              })}
              {backfillSummary.errors.length > 0 && (
                <div className="mt-1 text-yellow-700 dark:text-yellow-300">
                  {t('mapUpload.backfill.errors', { n: backfillSummary.errors.length, errors: backfillSummary.errors.slice(0, 8).join('，') })}
                  {backfillSummary.errors.length > 8 ? '…' : ''}
                </div>
              )}
            </div>
          )}

          <div className="space-y-4">
            {tournamentData.rounds.map(round => (
              <RoundUploadSection
                key={round.id}
                round={round}
                uploadedSlots={uploadedSlots}
                uploadedNsvSlots={uploadedNsvSlots}
                uploading={uploading}
                status={status}
                errorMsg={errorMsg}
                onUploadOsz={uploadFile}
                onUploadThree={uploadThreeFiles}
                onDelete={deleteFile}
                onStagePatches={stagePatches}
              />
            ))}
          </div>
        </div>
      )}

      {/* 待保存栏:所有比赛攒下来的元数据补丁,统一保存一次 = 一次 commit / 一次重建。 */}
      {(pendingPatches.size > 0 || saveMsg) && (
        <div className="sticky bottom-3 bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700 rounded-lg shadow-sm p-3 flex items-center justify-between gap-3">
          <div className="text-xs text-amber-800 dark:text-amber-200 space-y-0.5">
            {pendingPatches.size > 0 && (
              <div>{t('mapUpload.stage.pendingCount', { n: countStagedGroups(pendingPatches), tournaments: pendingPatches.size })}</div>
            )}
            {saveMsg && (
              <div className={saveMsg.kind === 'ok' ? 'text-green-700 dark:text-green-300' : 'text-red-700 dark:text-red-300'}>
                {saveMsg.text}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {savingMeta && <span className="text-[11px] text-amber-700 dark:text-amber-300">{t('mapUpload.stage.saving')}</span>}
            {pendingPatches.size > 0 && (
              <button
                onClick={clearPending}
                disabled={savingMeta}
                className="px-3 py-1.5 text-xs border border-gray-300 dark:border-neutral-600 text-gray-600 dark:text-neutral-300 rounded hover:bg-gray-100 dark:hover:bg-neutral-800 disabled:opacity-40"
              >
                {t('mapUpload.stage.clear')}
              </button>
            )}
            {pendingPatches.size > 0 && (
              <button
                onClick={commitPending}
                disabled={savingMeta}
                className="px-3 py-1.5 text-xs bg-amber-600 text-white rounded hover:bg-amber-700 disabled:opacity-40 font-medium"
              >
                {t('mapUpload.stage.saveAll', { n: countStagedGroups(pendingPatches) })}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function RoundUploadSection({
  round,
  uploadedSlots,
  uploadedNsvSlots,
  uploading,
  status,
  errorMsg,
  onUploadOsz,
  onUploadThree,
  onDelete,
  onStagePatches,
}: {
  round: { id: string; abbreviation: string; maps: MapInfo[] }
  uploadedSlots: Set<string>
  uploadedNsvSlots: Set<string>
  uploading: Record<string, boolean>
  status: Record<string, 'success' | 'error'>
  errorMsg: Record<string, string>
  onUploadOsz: (roundId: string, slot: string, file: File, isNsv: boolean, meta?: UploadMeta) => Promise<UploadResult | void> | void
  onUploadThree: (roundId: string, slot: string, osu: File, audio: File, bg: File, isNsv: boolean) => void
  onDelete: (roundId: string, slot: string, isNsv: boolean) => void
  onStagePatches: (patches: PatchMap, origin?: PatchOrigin) => void
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const [bulkRunning, setBulkRunning] = useState(false)
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 })
  const [bulkErrors, setBulkErrors] = useState<{ slot: string; msg: string }[]>([])
  const [pasteOpen, setPasteOpen] = useState(false)
  const uploadedInRound = round.maps.filter(m => uploadedSlots.has(`${round.id}/${m.slot}`)).length

  const eligibleForBulk = round.maps.filter(
    m => isUsableBeatmapId(m.beatmapsetId) && !uploadedSlots.has(`${round.id}/${m.slot}`)
  )

  // "贴 BID 补传"在本轮有任何图时都允许打开 — 可以补漏,也可以覆盖已传的图。
  // 显示数字优先用"待补",没待补就用"全部"提示可走覆盖路径。
  const unuploadedInRound = round.maps.filter(
    m => !uploadedSlots.has(`${round.id}/${m.slot}`)
  )
  const pasteBadge =
    unuploadedInRound.length > 0 ? `${unuploadedInRound.length}` : t('mapUpload.round.allOverride', { n: round.maps.length })

  const startBulkAuto = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (bulkRunning || eligibleForBulk.length === 0) return
    setBulkRunning(true)
    setBulkProgress({ done: 0, total: eligibleForBulk.length })
    const errorsByIdx: ({ slot: string; msg: string } | null)[] = new Array(eligibleForBulk.length).fill(null)
    let nextIdx = 0
    let completed = 0
    // 浏览器端 2 并发下载+裁剪形成流水线；实际上传由全局 uploadQueue 严格串行，
    // 既不停顿等下载，也不会把多个大文件同时打进 Workers 触发 503。
    const CONCURRENCY = 2

    const worker = async () => {
      for (;;) {
        const i = nextIdx++
        if (i >= eligibleForBulk.length) break
        const m = eligibleForBulk[i]
        try {
          const expectedVersion = extractVersionFromName(m.name)
          // 占位/缺失的 setId 不能当下载目标（会去下载 beatmapset 1 那种无关的图）。
          const setId = usableBeatmapsetId(m.beatmapsetId)
          if (!setId) {
            errorsByIdx[i] = { slot: m.slot, msg: t('mapUpload.bulk.noSetId') }
          } else {
            const result = await autoDownloadAndTrim(setId, expectedVersion, m.slot, false, t, isNsvEligible(m.type))
            if (result.needsManualSelect) {
              errorsByIdx[i] = { slot: m.slot, msg: t('mapUpload.bulk.multiDiff') }
            } else {
              const mainRes = await onUploadOsz(round.id, m.slot, result.file, false, result.meta)
              if (mainRes && !mainRes.ok) throw new Error(mainRes.error || 'upload failed')
              // 如果检测到 NSV 文件，自动上传
              if (result.nsvFile) {
                const nsvRes = await onUploadOsz(round.id, m.slot, result.nsvFile, true)
                if (nsvRes && !nsvRes.ok) throw new Error(nsvRes.error || 'NSV upload failed')
              }
            }
          }
        } catch (err) {
          errorsByIdx[i] = { slot: m.slot, msg: err instanceof Error ? err.message : String(err) }
        }
        completed += 1
        setBulkProgress({ done: completed, total: eligibleForBulk.length })
        await new Promise(r => setTimeout(r, 150))
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, eligibleForBulk.length) }, () => worker()))
    setBulkErrors(errorsByIdx.filter((item): item is { slot: string; msg: string } => item !== null))
    setBulkRunning(false)
  }

  return (
    <div className="border border-gray-100 dark:border-neutral-800 rounded-md">
      <div className="w-full px-3 py-2 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-neutral-800/40">
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex-1 flex items-center justify-between text-left"
        >
          <span className="text-sm font-medium text-gray-700 dark:text-neutral-200">{round.abbreviation}</span>
          <span className="text-xs text-gray-400 dark:text-neutral-500">
            {t('mapUpload.round.count', { ok: uploadedInRound, total: round.maps.length })}
            {uploadedInRound === round.maps.length && ' ✓'}
          </span>
        </button>
        {round.maps.length > 0 && !bulkRunning && (
          <button
            onClick={(e) => { e.stopPropagation(); setPasteOpen(true) }}
            className="ml-3 px-2 py-1 text-xs bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-200 rounded hover:bg-amber-100 dark:hover:bg-amber-900/50 border border-amber-200 dark:border-amber-800 shrink-0"
            title={t('mapUpload.paste.title')}
          >
            {t('mapUpload.paste.button', { badge: pasteBadge })}
          </button>
        )}
        {eligibleForBulk.length > 0 && (
          <button
            onClick={startBulkAuto}
            disabled={bulkRunning}
            className="ml-2 px-2 py-1 text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-200 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50 border border-blue-200 dark:border-blue-800 disabled:opacity-50 shrink-0"
            title={t('mapUpload.auto.title', { n: eligibleForBulk.length })}
          >
            {bulkRunning ? t('mapUpload.auto.running', { done: bulkProgress.done, total: bulkProgress.total }) : t('mapUpload.auto.button', { n: eligibleForBulk.length })}
          </button>
        )}
      </div>

      {bulkErrors.length > 0 && !bulkRunning && (
        <div className="px-3 py-1.5 text-xs text-yellow-700 dark:text-yellow-200 bg-yellow-50 dark:bg-yellow-900/30 border-t border-yellow-200 dark:border-yellow-800">
          {t('mapUpload.auto.failedSummary', { n: bulkErrors.length, errors: bulkErrors.map(e => `${e.slot}(${e.msg})`).join('，') })}
        </div>
      )}

      {pasteOpen && (
        <PasteBidPanel
          roundId={round.id}
          roundMaps={round.maps}
          uploadedSlots={uploadedSlots}
          onClose={() => setPasteOpen(false)}
          onUploadOsz={onUploadOsz}
          onStagePatches={onStagePatches}
        />
      )}

      {expanded && (
        <div className="px-3 pb-3 space-y-2">
          {round.maps.map(map => (
            <MapUploadRow
              key={map.slot}
              slot={map.slot}
              type={map.type}
              name={map.name}
              beatmapsetId={usableBeatmapsetId(map.beatmapsetId) ?? undefined}
              roundId={round.id}
              isUploaded={uploadedSlots.has(`${round.id}/${map.slot}`)}
              isNsvUploaded={uploadedNsvSlots.has(`${round.id}/${map.slot}`)}
              uploading={uploading}
              status={status}
              errorMsg={errorMsg}
              onUploadOsz={onUploadOsz}
              onUploadThree={onUploadThree}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// "贴 BID 补传":两阶段流程 — 解析 → review(可改 slot 指派 / 选择是否覆盖已上传) → 跑。
// TB1↔TB 等价(normTbSlot);未匹配 slot 给 select 让用户手动指派到本轮某个未补 slot,
// 或选"跳过"。"包含已上传(覆盖)"勾上后允许已上传 slot 也被分配,R2 直接覆盖原文件。
function normTbSlot(s: string): string {
  const up = s.toUpperCase().trim()
  return up === 'TB1' ? 'TB' : up
}

function PasteBidPanel({
  roundId,
  roundMaps,
  uploadedSlots,
  onClose,
  onUploadOsz,
  onStagePatches,
}: {
  roundId: string
  roundMaps: MapInfo[]
  uploadedSlots: Set<string>
  onClose: () => void
  onUploadOsz: (roundId: string, slot: string, file: File, isNsv: boolean, meta?: UploadMeta) => Promise<UploadResult | void> | void
  onStagePatches: (patches: PatchMap, origin?: PatchOrigin) => void
}) {
  type RowState = 'pending' | 'fetching' | 'downloading' | 'uploading' | 'ok' | 'error' | 'skip'
  interface Row {
    rawSlot: string
    rawMapId: string
    assignedSlot: string // '' = 跳过
    state: RowState
    msg?: string
    // osu API 拿到的新 meta。只要 osu 拿到就记录,无论后续下载/上传是否成功。
    // 用户点"暂存本轮"时收进跨轮待提交池,最后统一写回 tournament JSON。
    // ID 允许为 null：osu! 返回占位值（<=1）时按"没有"处理，别把占位值写进 JSON。
    newMeta?: { name: string; beatmapId: number | null; beatmapsetId: number | null; creator?: string }
    // osu API 失败标记:用于"暂存本轮"时弹 confirm 询问是否清空这些 slot 的旧 BID。
    metaFailed?: boolean
  }
  type Phase = 'input' | 'review' | 'run'

  const t = useT()
  const [phase, setPhase] = useState<Phase>('input')
  const [text, setText] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [includeUploaded, setIncludeUploaded] = useState(false)
  const [running, setRunning] = useState(false)
  const [staged, setStaged] = useState(false)

  // 本轮全部 slot 的 normalize 映射:贴进来的 slot 用 normTbSlot 之后跟它比对,
  // 找到原始 slot(可能是 TB1)。
  const slotByNorm = new Map<string, string>()
  for (const m of roundMaps) slotByNorm.set(normTbSlot(m.slot), m.slot)
  const allRoundSlots = roundMaps.map((m) => m.slot)
  const unuploadedSlots = roundMaps
    .filter((m) => !uploadedSlots.has(`${roundId}/${m.slot}`))
    .map((m) => m.slot)

  const parse = () => {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (lines.length > 200) {
      alert(t('mapUpload.paste.alertTooMany'))
      return
    }
    const parsed: Row[] = []
    const usedAssigned = new Set<string>()
    for (const line of lines) {
      const parts = line.split(/\s*\t\s*|\s{2,}|\s+/).filter(Boolean)
      if (parts.length < 2) {
        parsed.push({ rawSlot: parts[0] || line, rawMapId: '', assignedSlot: '', state: 'error', msg: t('mapUpload.paste.errMissing') })
        continue
      }
      const rawSlot = parts[0]
      const idRaw = parts.slice(1).join(' ')
      let mapId: string | null = null
      if (/^\d+$/.test(idRaw.trim())) mapId = idRaw.trim()
      else {
        const bm = idRaw.match(/osu\.ppy\.sh\/beatmaps\/(\d+)/i)
        const b = idRaw.match(/osu\.ppy\.sh\/b\/(\d+)/i)
        const s = idRaw.match(/osu\.ppy\.sh\/beatmapsets\/\d+#\w+\/(\d+)/i)
        const last = idRaw.match(/(\d+)(?!.*\d)/)
        mapId = (bm?.[1] || b?.[1] || s?.[1] || last?.[1]) ?? null
      }
      if (!mapId) {
        parsed.push({ rawSlot, rawMapId: '', assignedSlot: '', state: 'error', msg: t('mapUpload.paste.errNoMapId') })
        continue
      }
      const norm = normTbSlot(rawSlot)
      const matched = slotByNorm.get(norm)
      let assigned = ''
      if (matched && !usedAssigned.has(matched)) {
        const isAlreadyUploaded = uploadedSlots.has(`${roundId}/${matched}`)
        if (!isAlreadyUploaded || includeUploaded) {
          assigned = matched
          usedAssigned.add(matched)
        }
      }
      parsed.push({ rawSlot, rawMapId: mapId, assignedSlot: assigned, state: 'pending' })
    }
    setRows(parsed)
    setPhase('review')
  }

  // review 阶段每行 select 的可选项:本轮所有 slot,但已被本批次别的行选走的禁用,
  // 已上传的 slot 在没勾 includeUploaded 时也禁用。
  const optionsForRow = (rowIdx: number): { slot: string; disabled: boolean; reason?: string }[] => {
    const usedByOthers = new Set(
      rows
        .map((r, i) => (i !== rowIdx && r.assignedSlot ? r.assignedSlot : null))
        .filter((s): s is string => s !== null)
    )
    return allRoundSlots.map((slot) => {
      if (usedByOthers.has(slot)) return { slot, disabled: true, reason: t('mapUpload.paste.reasonUsed') }
      const isUploaded = uploadedSlots.has(`${roundId}/${slot}`)
      if (isUploaded && !includeUploaded) return { slot, disabled: true, reason: t('mapUpload.paste.reasonUploaded') }
      return { slot, disabled: false }
    })
  }

  const updateAssign = (rowIdx: number, value: string) => {
    setRows((prev) => prev.map((r, i) => (i === rowIdx ? { ...r, assignedSlot: value } : r)))
  }

  const toggleIncludeUploaded = (next: boolean) => {
    setIncludeUploaded(next)
    // 关掉时,把那些指派到"已上传 slot"的行清空,避免误传。
    if (!next) {
      setRows((prev) =>
        prev.map((r) =>
          r.assignedSlot && uploadedSlots.has(`${roundId}/${r.assignedSlot}`)
            ? { ...r, assignedSlot: '' }
            : r
        )
      )
    }
  }

  const startRun = async () => {
    setPhase('run')
    setRunning(true)
    const next = [...rows]
    for (let i = 0; i < next.length; i++) {
      if (next[i].state === 'error') continue
      if (!next[i].assignedSlot) {
        next[i] = { ...next[i], state: 'skip', msg: t('mapUpload.paste.skipMsg') }
        setRows([...next])
        continue
      }
      const targetSlot = next[i].assignedSlot
      const wasUploaded = uploadedSlots.has(`${roundId}/${targetSlot}`)
      if (wasUploaded && !includeUploaded) {
        next[i] = { ...next[i], state: 'skip', msg: t('mapUpload.paste.skipMsg') }
        setRows([...next])
        continue
      }
      const targetMap = roundMaps.find((m) => m.slot === targetSlot)
      const r = next[i]
      try {
        next[i] = { ...r, state: 'fetching' }
        setRows([...next])
        const metaRes = await fetchWithNetworkRetry(`/api/osu/beatmap?id=${r.rawMapId}`)
        if (!metaRes.ok) {
          const body = await metaRes.json().catch(() => ({}))
          // 标记 osu API 失败:完成阶段会用它决定是否弹"清空旧 BID"确认。
          // 只有确定的 4xx(不含 429 限流)才算"这个 BID 有问题" —— 限流/5xx 是暂时的,
          // 让它们触发"清空旧 BID"会拿一次抖动换掉本来正确的 BID。
          const conclusive = metaRes.status >= 400 && metaRes.status < 500 && metaRes.status !== 429
          next[i] = { ...next[i], metaFailed: conclusive }
          throw new Error((body as { error?: string }).error || `HTTP ${metaRes.status}`)
        }
        const meta = (await metaRes.json()) as { beatmapId: string; beatmapsetId: string; version: string; artist: string; title: string; creator?: string }
        // 只要 osu 拿到 meta 就先落到 row 上——即便后面下载/上传失败,
        // 完成阶段也会用它更新 tournament JSON,覆盖掉旧的错 BID。
        next[i] = {
          ...next[i],
          newMeta: {
            name: `${meta.artist} - ${meta.title} [${meta.version}]`,
            // osu! 的响应字段是字符串；占位值（<=1）一律当没有。
            beatmapId: usableBeatmapId(Number(meta.beatmapId)),
            beatmapsetId: usableBeatmapsetId(Number(meta.beatmapsetId)),
            ...(meta.creator?.trim() ? { creator: meta.creator.trim() } : {}),
          },
          state: 'downloading',
        }
        setRows([...next])
        // 占位 setId（<=1）不能拿去下载 —— 会去下 beatmapset 1（完全无关的图）。
        const setId = usableBeatmapsetId(Number(meta.beatmapsetId))
        if (!setId) throw new Error(t('mapUpload.bulk.noSetId'))
        const result = await autoDownloadAndTrim(setId, meta.version, targetSlot, false, t, isNsvEligible(targetMap?.type || ''))
        if (result.needsManualSelect) {
          next[i] = { ...next[i], state: 'error', msg: t('mapUpload.paste.errMultiDiff') }
        } else {
          next[i] = { ...next[i], state: 'uploading' }
          setRows([...next])
          const mainRes = await onUploadOsz(roundId, targetSlot, result.file, false)
          if (mainRes && !mainRes.ok) throw new Error(mainRes.error || 'upload failed')
          // 如果检测到 NSV 文件，自动上传
          if (result.nsvFile) {
            const nsvRes = await onUploadOsz(roundId, targetSlot, result.nsvFile, true)
            if (nsvRes && !nsvRes.ok) throw new Error(nsvRes.error || 'NSV upload failed')
          }
          next[i] = { ...next[i], state: 'ok', msg: wasUploaded ? t('mapUpload.paste.overrideMsg') : undefined }
        }
      } catch (err) {
        const msg = isNetworkFailure(err)
          ? t('mapUpload.paste.errNetwork')
          : err instanceof Error ? err.message : String(err)
        next[i] = { ...next[i], state: 'error', msg }
      }
      setRows([...next])
      await new Promise((res) => setTimeout(res, 300))
    }
    setRunning(false)
  }

  const okCount = rows.filter((r) => r.state === 'ok').length
  const errCount = rows.filter((r) => r.state === 'error').length
  const skipCount = rows.filter((r) => r.state === 'skip').length
  const assignableCount = rows.filter((r) => r.assignedSlot && r.state !== 'error').length

  // 有未落盘 meta 的行数(用于关闭确认 / 完成按钮启用判断)
  const pendingMetaCount = rows.filter((r) => r.newMeta && r.assignedSlot).length

  const reset = () => {
    setRows([])
    setText('')
    setPhase('input')
    setStaged(false)
  }

  // "暂存本轮":把本轮已拿到 meta 的行(含下载/上传失败的)收进跨轮待提交池,不触网。
  // osu API 就失败的行,弹 confirm 问是否清空旧 BID。之后自动关闭面板,回顶层统一保存。
  const stageAndClose = () => {
    if (staged) return

    const patches: PatchMap = new Map()

    // 1. 有新 meta 的行 → 用新 meta 覆盖
    for (const r of rows) {
      if (r.assignedSlot && r.newMeta) {
        patches.set(`${roundId}/${r.assignedSlot}`, {
          name: r.newMeta.name,
          beatmapId: r.newMeta.beatmapId,
          beatmapsetId: r.newMeta.beatmapsetId,
          ...(r.newMeta.creator ? { creator: r.newMeta.creator } : {}),
        })
      }
    }

    // 2. osu API 失败的行 → 问用户是否清空旧 BID
    const failedRows = rows.filter((r) => r.assignedSlot && r.metaFailed && !r.newMeta)
    if (failedRows.length > 0) {
      const slots = failedRows.map((r) => r.assignedSlot).join(', ')
      if (confirm(t('mapUpload.paste.metaFailConfirm', { n: failedRows.length, slots }))) {
        for (const r of failedRows) {
          patches.set(`${roundId}/${r.assignedSlot}`, { name: null, beatmapId: null, beatmapsetId: null })
        }
      }
    }

    setStaged(true)
    if (patches.size > 0) onStagePatches(patches, 'explicit')
    onClose()
  }

  // 顶部 × 关闭:如果还有未暂存的 meta,先弹确认避免误关。
  const handleClose = () => {
    if (running) return
    if (!staged && pendingMetaCount > 0) {
      if (!confirm(t('mapUpload.paste.closeConfirm', { n: pendingMetaCount }))) return
    }
    onClose()
  }

  return (
    <div className="px-3 py-2 border-t border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-900/20 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-amber-800 dark:text-amber-200 font-medium">
          {t('mapUpload.paste.heading')}
          {phase === 'input' && t('mapUpload.paste.step1')}
          {phase === 'review' && t('mapUpload.paste.step2')}
          {phase === 'run' && t('mapUpload.paste.step3')}
        </span>
        <button onClick={handleClose} className="text-xs text-gray-400 dark:text-neutral-500 hover:text-gray-600 dark:hover:text-neutral-300 disabled:opacity-40" disabled={running}>
          {t('mapUpload.paste.close')}
        </button>
      </div>

      {phase === 'input' && (
        <>
          <div className="text-[11px] text-gray-500 dark:text-neutral-400 leading-relaxed">
            {t('mapUpload.paste.formatPrefix')}<code>{t('mapUpload.paste.formatSlot')}</code>{t('mapUpload.paste.formatJoiner')}<code>{t('mapUpload.paste.formatMapId')}</code>{t('mapUpload.paste.formatSuffix')}<br />
            {t('mapUpload.paste.unuploadedLabel')}<span className="font-mono">{unuploadedSlots.join(', ') || t('mapUpload.paste.allUploaded')}</span><br />
            <span className="text-gray-400 dark:text-neutral-500">{t('mapUpload.paste.tbHint')}</span>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'RC1\t5318853\nRC2\thttps://osu.ppy.sh/b/5318764\nTB\t5318924\n...'}
            rows={6}
            className="w-full px-2 py-1.5 border border-gray-300 dark:border-neutral-700 rounded text-xs font-mono bg-white dark:bg-neutral-900 text-gray-900 dark:text-neutral-100 placeholder:text-gray-400 dark:placeholder:text-neutral-500 focus:outline-none focus:border-amber-400"
          />
          <div className="flex justify-end">
            <button
              onClick={parse}
              disabled={!text.trim()}
              className="px-3 py-1 text-xs bg-amber-600 text-white rounded hover:bg-amber-700 disabled:opacity-40"
            >
              {t('mapUpload.paste.parse')}
            </button>
          </div>
        </>
      )}

      {phase === 'review' && (
        <>
          <label className="flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={includeUploaded}
              onChange={(e) => toggleIncludeUploaded(e.target.checked)}
              className="accent-amber-600"
            />
            {t('mapUpload.paste.includeUploaded')}
          </label>
          <div className="border border-amber-200 dark:border-amber-800 rounded bg-white dark:bg-neutral-900 text-[11px] max-h-72 overflow-y-auto">
            <div className="grid grid-cols-[80px_70px_120px_1fr] gap-2 px-2 py-1 bg-gray-50 dark:bg-neutral-900/50 border-b border-gray-200 dark:border-neutral-800 font-medium text-gray-500 dark:text-neutral-400 sticky top-0">
              <span>{t('mapUpload.paste.colSlot')}</span>
              <span>{t('mapUpload.paste.colMapId')}</span>
              <span>{t('mapUpload.paste.colAssign')}</span>
              <span>{t('mapUpload.paste.colNote')}</span>
            </div>
            {rows.map((r, i) => {
              const opts = optionsForRow(i)
              const matched = slotByNorm.get(normTbSlot(r.rawSlot))
              const isMismatch = !matched && r.state !== 'error'
              return (
                <div
                  key={i}
                  className={`grid grid-cols-[80px_70px_120px_1fr] gap-2 px-2 py-1 border-b border-gray-100 dark:border-neutral-800 items-center ${
                    r.state === 'error' ? 'bg-red-50 dark:bg-red-900/30' : isMismatch ? 'bg-yellow-50 dark:bg-yellow-900/30' : ''
                  }`}
                >
                  <span className="font-mono text-gray-700 dark:text-neutral-200">{r.rawSlot}</span>
                  <span className="font-mono text-gray-500 dark:text-neutral-400">{r.rawMapId || '—'}</span>
                  {r.state === 'error' ? (
                    <span className="text-gray-400 dark:text-neutral-500 text-[10px]">—</span>
                  ) : (
                    <select
                      value={r.assignedSlot}
                      onChange={(e) => updateAssign(i, e.target.value)}
                      className="px-1 py-0.5 border border-gray-200 dark:border-neutral-700 rounded text-[11px] bg-white dark:bg-neutral-900 text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-amber-400 font-mono"
                    >
                      <option value="">{t('mapUpload.paste.skip')}</option>
                      {opts.map((o) => {
                        const isUploaded = uploadedSlots.has(`${roundId}/${o.slot}`)
                        return (
                          <option key={o.slot} value={o.slot} disabled={o.disabled}>
                            {o.slot}
                            {isUploaded ? t('mapUpload.paste.uploadedSuffix') : ''}
                            {o.disabled && o.reason ? ` — ${o.reason}` : ''}
                          </option>
                        )
                      })}
                    </select>
                  )}
                  <span className="text-gray-500 dark:text-neutral-400">
                    {r.state === 'error' && <span className="text-red-700 dark:text-red-300">{r.msg}</span>}
                    {r.state !== 'error' && isMismatch && (
                      <span className="text-yellow-700 dark:text-yellow-300">{t('mapUpload.paste.warnNoSlot', { slot: r.rawSlot })}</span>
                    )}
                    {r.state !== 'error' && !isMismatch && r.assignedSlot && r.assignedSlot !== matched && (
                      <span className="text-amber-700 dark:text-amber-300">{t('mapUpload.paste.warnReassigned', { slot: r.assignedSlot })}</span>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
          <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-neutral-400">
            <span>
              {t('mapUpload.paste.summaryProcess', { n: assignableCount })}
              {errCount > 0 && <span className="text-red-700 dark:text-red-300 ml-2">{t('mapUpload.paste.summaryErrs', { n: errCount })}</span>}
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPhase('input')}
                className="px-3 py-1 text-xs text-gray-600 dark:text-neutral-300 border border-gray-300 dark:border-neutral-700 rounded hover:bg-gray-50 dark:hover:bg-neutral-800/40"
              >
                {t('mapUpload.paste.back')}
              </button>
              <button
                onClick={startRun}
                disabled={assignableCount === 0}
                className="px-3 py-1 text-xs bg-amber-600 text-white rounded hover:bg-amber-700 disabled:opacity-40"
              >
                {t('mapUpload.paste.start')}
              </button>
            </div>
          </div>
        </>
      )}

      {phase === 'run' && (
        <>
          <div className="text-[11px] text-gray-600 dark:text-neutral-300">
            {t('mapUpload.paste.progress', { done: okCount, total: assignableCount })}
            {errCount > 0 && <span className="text-yellow-700 dark:text-yellow-300 ml-2">{t('mapUpload.paste.progressErrs', { n: errCount })}</span>}
            {skipCount > 0 && <span className="text-gray-400 dark:text-neutral-500 ml-2">{t('mapUpload.paste.progressSkip', { n: skipCount })}</span>}
            {!running && <span className="ml-2 text-green-700 dark:text-green-300">{t('mapUpload.paste.done')}</span>}
          </div>
          <div className="border border-amber-200 dark:border-amber-800 rounded bg-white dark:bg-neutral-900 max-h-72 overflow-y-auto text-[11px]">
            <div className="grid grid-cols-[80px_70px_80px_1fr] gap-2 px-2 py-1 bg-gray-50 dark:bg-neutral-900/50 border-b border-gray-200 dark:border-neutral-800 font-medium text-gray-500 dark:text-neutral-400 sticky top-0">
              <span>{t('mapUpload.paste.colSlot')}</span>
              <span>{t('mapUpload.paste.colMapId')}</span>
              <span>{t('mapUpload.paste.colTargetSlot')}</span>
              <span>{t('mapUpload.paste.colState')}</span>
            </div>
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[80px_70px_80px_1fr] gap-2 px-2 py-1 border-b border-gray-100 dark:border-neutral-800">
                <span className="font-mono text-gray-700 dark:text-neutral-200">{r.rawSlot}</span>
                <span className="font-mono text-gray-500 dark:text-neutral-400">{r.rawMapId || '—'}</span>
                <span className="font-mono text-gray-600 dark:text-neutral-300">{r.assignedSlot || '—'}</span>
                <span>
                  {r.state === 'pending' && <span className="text-gray-400 dark:text-neutral-500">{t('mapUpload.paste.statePending')}</span>}
                  {r.state === 'fetching' && <span className="text-blue-600 dark:text-blue-300">{t('mapUpload.paste.stateFetching')}</span>}
                  {r.state === 'downloading' && <span className="text-blue-600 dark:text-blue-300">{t('mapUpload.paste.stateDownloading')}</span>}
                  {r.state === 'uploading' && <span className="text-blue-600 dark:text-blue-300">{t('mapUpload.paste.stateUploading')}</span>}
                  {r.state === 'ok' && <span className="text-green-700 dark:text-green-300">{t('mapUpload.paste.stateOk', { msg: r.msg || t('mapUpload.paste.stateOkDefault') })}</span>}
                  {r.state === 'error' && <span className="text-yellow-700 dark:text-yellow-300">{r.msg}</span>}
                  {r.state === 'skip' && <span className="text-gray-400 dark:text-neutral-500">{r.msg}</span>}
                </span>
              </div>
            ))}
          </div>
          {!running && (
            <>
              <div className="text-[11px] px-2 py-1 rounded text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20">
                {t('mapUpload.paste.stageHint')}
              </div>
              <div className="flex justify-end gap-2 items-center">
                <button
                  onClick={reset}
                  disabled={staged}
                  className="px-3 py-1 text-xs text-gray-600 dark:text-neutral-300 border border-gray-300 dark:border-neutral-700 rounded hover:bg-gray-50 dark:hover:bg-neutral-800/40 disabled:opacity-40"
                >
                  {t('mapUpload.paste.again')}
                </button>
                <button
                  onClick={stageAndClose}
                  disabled={staged}
                  className="px-3 py-1 text-xs bg-amber-600 text-white rounded hover:bg-amber-700 disabled:opacity-40"
                >
                  {t('mapUpload.paste.stageRound')}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

interface OsuDiffInfo {
  fileName: string
  version: string
  artist: string
  artistUnicode?: string
  title: string
  titleUnicode?: string
  creator?: string
  audioFilename: string
  bgFile: string
  // .osu [Metadata] 里自带的 BID/SetID。手动上传时只有拿到正数才有意义
  // (未上传谱是 0/-1,没有可回填的值)。
  beatmapId?: number
  beatmapsetId?: number
}

function parseOsuMeta(content: string): OsuDiffInfo {
  let version = '', audioFilename = '', bgFile = '', artist = '', artistUnicode = '', title = '', titleUnicode = '', creator = ''
  let beatmapId: number | undefined, beatmapsetId: number | undefined
  let section = ''
  for (const line of content.split('\n')) {
    const t = line.trim()
    if (t.startsWith('[') && t.endsWith(']')) { section = t.slice(1, -1); continue }
    if (section === 'Metadata') {
      const colon = t.indexOf(':')
      const val = colon >= 0 ? t.slice(colon + 1).trim() : ''
      if (t.startsWith('Version:')) version = val
      if (t.startsWith('Artist:')) artist = val
      if (t.startsWith('ArtistUnicode:')) artistUnicode = val
      if (t.startsWith('Title:')) title = val
      if (t.startsWith('TitleUnicode:')) titleUnicode = val
      if (t.startsWith('Creator:')) creator = val
      // 占位 ID（0/1/负数）不算有 ID —— `.mcz`→`.osz` 的转换器会写 `BeatmapSetID:1`，
      // 以前只滤 `> 0`，于是 1 被当成真 set id 存进 JSON（见 beatmapIds.ts）。
      if (t.startsWith('BeatmapID:')) beatmapId = usableBeatmapId(parseInt(val, 10)) ?? undefined
      if (t.startsWith('BeatmapSetID:')) beatmapsetId = usableBeatmapsetId(parseInt(val, 10)) ?? undefined
    }
    if (section === 'General' && t.startsWith('AudioFilename:')) {
      const colon = t.indexOf(':')
      audioFilename = colon >= 0 ? t.slice(colon + 1).trim() : ''
    }
    if (section === 'Events' && !bgFile) {
      const m = t.match(/"([^"]+\.(jpg|jpeg|png))"/i)
      if (m) bgFile = m[1]
    }
  }
  return {
    fileName: '',
    version,
    audioFilename,
    bgFile,
    artist,
    artistUnicode: artistUnicode || undefined,
    title,
    titleUnicode: titleUnicode || undefined,
    creator: creator || undefined,
    beatmapId,
    beatmapsetId,
  }
}

// 我们只保留 .osu + 音频 + 曲绘，丢掉 .osb 和所有 storyboard 精灵图。
// 但 .osu 的 [Events] 段仍引用那些被丢掉的图/视频，osu 加载时找不到文件
// 就弹红色报错；若 storyboard 在 Background 层放了精灵图，还会盖住真正的
// 曲绘导致"没有曲绘"。所以把 [Events] 裁到只剩背景行和休息段（break），
// 其余（Video / Sprite / Animation / Sample / storyboard 命令行）全部删掉。
function cleanOsuEvents(content: string): string {
  const lines = content.split(/\r?\n/)
  const out: string[] = []
  let inEvents = false
  for (const line of lines) {
    const t = line.trim()
    if (t.startsWith('[') && t.endsWith(']')) {
      inEvents = t === '[Events]'
      out.push(line)
      continue
    }
    if (!inEvents) {
      out.push(line)
      continue
    }
    // [Events] 段内：保留注释、空行、背景行、break 段；其余丢弃。
    if (t === '' || t.startsWith('//')) {
      out.push(line)
      continue
    }
    const isBackground = /^(0|Background)\s*,/.test(t)
    const isBreak = /^(2|Break)\s*,/.test(t)
    if (isBackground || isBreak) out.push(line)
    // Video(1/Video) / Sprite / Animation / Sample(5) / 缩进的 storyboard 命令行 → 丢弃
  }
  return out.join('\n')
}

function findZipEntry(sourceZip: JSZip, target: string): { name: string; file: JSZip.JSZipObject } | null {
  if (!target) return null
  if (sourceZip.files[target] && !sourceZip.files[target].dir) {
    return { name: target, file: sourceZip.files[target] }
  }
  const normalize = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
  const needle = normalize(target)
  for (const name of Object.keys(sourceZip.files)) {
    const file = sourceZip.files[name]
    if (!file.dir && normalize(name) === needle) return { name, file }
  }
  return null
}

async function buildTrimmedOsz(sourceZip: JSZip, diff: OsuDiffInfo, slot: string, isNsv: boolean): Promise<File> {
  const newZip = new JSZip()
  const added = new Set<string>()
  const rawOsu = await sourceZip.files[diff.fileName].async('string')
  newZip.file(diff.fileName, cleanOsuEvents(rawOsu))
  added.add(diff.fileName)

  const audioEntry = findZipEntry(sourceZip, diff.audioFilename)
  if (audioEntry) {
    const audio = await audioEntry.file.async('uint8array')
    newZip.file(audioEntry.name, audio)
    added.add(audioEntry.name)
  }
  const bgEntry = findZipEntry(sourceZip, diff.bgFile)
  if (bgEntry) {
    const bg = await bgEntry.file.async('uint8array')
    newZip.file(bgEntry.name, bg)
    added.add(bgEntry.name)
  }

  // 保留所有打击音效 / keysound（.wav/.ogg/.mp3，含子目录路径）。.osu 的
  // [HitObjects]/[TimingPoints] 会按文件名引用它们，缺失就会在游玩时弹红色报错。
  // storyboard 的音效样本也是这些格式，一并保留无害（其事件行已被裁掉，不会触发）。
  for (const name of Object.keys(sourceZip.files)) {
    if (added.has(name)) continue
    const f = sourceZip.files[name]
    if (f.dir) continue
    if (/\.(wav|ogg|mp3)$/i.test(name)) {
      newZip.file(name, await f.async('uint8array'))
      added.add(name)
    }
  }

  const blob = await newZip.generateAsync({ type: 'blob' })
  return new File([blob], `${slot}${isNsv ? '.nsv' : ''}.osz`, { type: 'application/octet-stream' })
}

function extractVersionFromName(name: string | undefined): string | null {
  if (!name) return null
  // 从末尾找最后一个 ]
  const lastCloseIdx = name.lastIndexOf(']')
  if (lastCloseIdx === -1) return null
  // 检查 ] 后只有空白（是末尾的方括号）
  if (name.slice(lastCloseIdx + 1).trim() !== '') return null

  // 从 ] 向前找配对的 [（考虑嵌套）
  let depth = 0
  let matchingOpenIdx = -1
  for (let i = lastCloseIdx - 1; i >= 0; i--) {
    if (name[i] === ']') depth++
    else if (name[i] === '[') {
      if (depth === 0) {
        matchingOpenIdx = i
        break
      }
      depth--
    }
  }

  if (matchingOpenIdx === -1) return null
  return name.slice(matchingOpenIdx + 1, lastCloseIdx)
}

async function autoDownloadAndTrim(
  setId: number,
  expectedVersion: string | null,
  slot: string,
  isNsv: boolean,
  t: ReturnType<typeof useT>,
  allowNsv = true,
): Promise<
  | { file: File; nsvFile?: File; meta: OsuDiffInfo; needsManualSelect: false }
  | { zip: JSZip; diffs: OsuDiffInfo[]; needsManualSelect: true }
> {
  // 优先浏览器直连支持 CORS 的镜像（sayobot novideo → osu.direct），避免经海外
  // Cloudflare Workers 跨洋倒拉国内镜像；直连都失败再回落同源 /api/osu/download。
  const { blob } = await downloadBeatmapOszBlob(setId, {
    maxBytes: MAX_SIZE,
    formatProxyError: (status) => t('mapUpload.err.downloadFailed', { status }),
  })
  if (blob.size > MAX_SIZE) {
    throw new Error(t('mapUpload.err.setTooBig', { n: MAX_SIZE / 1024 / 1024 }))
  }
  const zip = await JSZip.loadAsync(blob)
  const osuFiles = Object.keys(zip.files).filter(f => f.endsWith('.osu'))
  if (osuFiles.length === 0) throw new Error(t('mapUpload.err.noOsuInOsz'))

  const diffs: OsuDiffInfo[] = []
  for (const f of osuFiles) {
    const content = await zip.files[f].async('string')
    const meta = parseOsuMeta(content)
    meta.fileName = f
    diffs.push(meta)
  }

  if (expectedVersion) {
    const matched = diffs.find(d => d.version === expectedVersion)
    if (matched) {
      const file = await buildTrimmedOsz(zip, matched, slot, isNsv)
      // 仅对允许 NSV 的槽位、且存在唯一独立的 NSV 难度（避免把主难度自身或子串误判）时生成 NSV 文件
      const nsvDiffs = diffs.filter(d => d !== matched && /\bnsv\b/i.test(d.version))
      const hasUniqueNsv = allowNsv && !isNsv && nsvDiffs.length === 1
      const nsvFile = hasUniqueNsv ? await buildTrimmedOsz(zip, nsvDiffs[0], slot, true) : undefined
      return { file, nsvFile, meta: matched, needsManualSelect: false }
    }
  }

  if (diffs.length === 1) {
    const file = await buildTrimmedOsz(zip, diffs[0], slot, isNsv)
    return { file, meta: diffs[0], needsManualSelect: false }
  }

  return { zip, diffs, needsManualSelect: true }
}

function MapUploadRow({
  slot,
  type,
  name,
  beatmapsetId,
  roundId,
  isUploaded,
  isNsvUploaded,
  uploading,
  status,
  errorMsg,
  onUploadOsz,
  onUploadThree,
  onDelete,
}: {
  slot: string
  type: string
  name?: string
  beatmapsetId?: number
  roundId: string
  isUploaded: boolean
  isNsvUploaded: boolean
  uploading: Record<string, boolean>
  status: Record<string, 'success' | 'error'>
  errorMsg: Record<string, string>
  onUploadOsz: (roundId: string, slot: string, file: File, isNsv: boolean, meta?: UploadMeta) => Promise<UploadResult | void> | void
  onUploadThree: (roundId: string, slot: string, osu: File, audio: File, bg: File, isNsv: boolean) => void
  onDelete: (roundId: string, slot: string, isNsv: boolean) => void
}) {
  const showNsv = isNsvEligible(type)
  const expectedVersion = extractVersionFromName(name)

  return (
    <div className="flex items-stretch gap-2 p-2 bg-gray-50 dark:bg-neutral-900/50 rounded border border-gray-100 dark:border-neutral-800">
      <div className="flex flex-col w-32 shrink-0 self-center">
        <span className="text-xs font-mono text-gray-600 dark:text-neutral-300">{slot}</span>
        {name && <span className="text-[10px] text-gray-400 dark:text-neutral-500 truncate" title={name}>{name}</span>}
      </div>

      <div className={showNsv ? 'flex-1 grid grid-cols-2 gap-2' : 'flex-1'}>
        <MapUploadCell
          slot={slot}
          roundId={roundId}
          isNsv={false}
          allowNsv={showNsv}
          isUploaded={isUploaded}
          isUploading={uploading[`${roundId}/${slot}`] || false}
          uploadStatus={status[`${roundId}/${slot}`]}
          uploadError={errorMsg[`${roundId}/${slot}`]}
          beatmapsetId={beatmapsetId}
          expectedVersion={expectedVersion}
          mapName={name}
          onUploadOsz={onUploadOsz}
          onUploadThree={onUploadThree}
          onDelete={onDelete}
        />
        {showNsv && (
          <MapUploadCell
            slot={slot}
            roundId={roundId}
            isNsv={true}
            isUploaded={isNsvUploaded}
            isUploading={uploading[`${roundId}/${slot}#nsv`] || false}
            uploadStatus={status[`${roundId}/${slot}#nsv`]}
            uploadError={errorMsg[`${roundId}/${slot}#nsv`]}
            beatmapsetId={beatmapsetId}
            expectedVersion={expectedVersion}
            mapName={name}
            onUploadOsz={onUploadOsz}
            onUploadThree={onUploadThree}
            onDelete={onDelete}
          />
        )}
      </div>
    </div>
  )
}

function MapUploadCell({
  slot,
  roundId,
  isNsv,
  allowNsv = true,
  isUploaded,
  isUploading,
  uploadStatus,
  uploadError,
  beatmapsetId,
  expectedVersion,
  mapName,
  onUploadOsz,
  onUploadThree,
  onDelete,
}: {
  slot: string
  roundId: string
  isNsv: boolean
  allowNsv?: boolean
  isUploaded: boolean
  isUploading: boolean
  uploadStatus?: 'success' | 'error'
  uploadError?: string
  beatmapsetId?: number
  expectedVersion: string | null
  mapName?: string
  onUploadOsz: (roundId: string, slot: string, file: File, isNsv: boolean, meta?: UploadMeta) => Promise<UploadResult | void> | void
  onUploadThree: (roundId: string, slot: string, osu: File, audio: File, bg: File, isNsv: boolean) => void
  onDelete: (roundId: string, slot: string, isNsv: boolean) => void
}) {
  const t = useT()
  const [mode, setMode] = useState<'osz' | 'three'>('osz')
  const [osuFile, setOsuFile] = useState<File | null>(null)
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const [bgFile, setBgFile] = useState<File | null>(null)
  const [pendingZip, setPendingZip] = useState<JSZip | null>(null)
  const [availableDiffs, setAvailableDiffs] = useState<OsuDiffInfo[]>([])
  const [selectedDiff, setSelectedDiff] = useState<number>(0)
  const [autoDownloading, setAutoDownloading] = useState(false)
  const [autoError, setAutoError] = useState<string | null>(null)
  const [reuploading, setReuploading] = useState(false)

  // 只有本次上传结束才收起，旧 success 不能取消刚打开的下一次重传。
  const [wasUploading, setWasUploading] = useState(isUploading)
  if (wasUploading !== isUploading) {
    setWasUploading(isUploading)
    if (wasUploading && !isUploading && uploadStatus === 'success') setReuploading(false)
  }

  const inputId = `osz-${roundId}-${slot}-${isNsv ? 'nsv' : 'main'}`
  const radioName = `diff-${roundId}-${slot}-${isNsv ? 'nsv' : 'main'}`
  const placeholderText = isNsv ? t('mapUpload.row.placeholderNsv') : t('mapUpload.row.placeholder')

  const handleOszFile = async (file: File) => {
    if (!file.name.endsWith('.osz')) return
    if (file.size > MAX_SIZE) {
      alert(t('mapUpload.alert.fileTooBig', { n: MAX_SIZE / 1024 / 1024 }))
      return
    }

    const zip = await JSZip.loadAsync(file)
    const osuFiles = Object.keys(zip.files).filter(f => f.endsWith('.osu'))

    if (osuFiles.length === 0) {
      alert(t('mapUpload.row.alertNoOsu'))
      return
    }

    if (osuFiles.length === 1) {
      const content = await zip.files[osuFiles[0]].async('string')
      const meta = parseOsuMeta(content)
      meta.fileName = osuFiles[0]
      const trimmed = await buildTrimmedOsz(zip, meta, slot, isNsv)
      onUploadOsz(roundId, slot, trimmed, isNsv, meta)
      return
    }

    const diffs: OsuDiffInfo[] = []
    for (const f of osuFiles) {
      const content = await zip.files[f].async('string')
      const meta = parseOsuMeta(content)
      meta.fileName = f
      diffs.push(meta)
    }
    setPendingZip(zip)
    setAvailableDiffs(diffs)
    setSelectedDiff(0)
  }

  const handleOszDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const file = e.dataTransfer.files[0]
    if (file) handleOszFile(file)
  }

  const handleOszSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleOszFile(file)
  }

  const confirmDiffUpload = async () => {
    if (!pendingZip || availableDiffs.length === 0) return
    const diff = availableDiffs[selectedDiff]
    const trimmed = await buildTrimmedOsz(pendingZip, diff, slot, isNsv)
    onUploadOsz(roundId, slot, trimmed, isNsv, diff)
    setPendingZip(null)
    setAvailableDiffs([])
  }

  const cancelDiffSelect = () => {
    setPendingZip(null)
    setAvailableDiffs([])
  }

  const handleThreeUpload = () => {
    if (osuFile && audioFile && bgFile) {
      onUploadThree(roundId, slot, osuFile, audioFile, bgFile, isNsv)
    }
  }

  const handleAutoDownload = async () => {
    if (!beatmapsetId) return
    setAutoDownloading(true)
    setAutoError(null)
    try {
      const result = await autoDownloadAndTrim(beatmapsetId, expectedVersion, slot, isNsv, t, allowNsv)
      if (result.needsManualSelect) {
        setPendingZip(result.zip)
        setAvailableDiffs(result.diffs)
        setSelectedDiff(0)
      } else {
        const mainRes = await onUploadOsz(roundId, slot, result.file, isNsv, result.meta)
        // 如果检测到 NSV 文件，自动上传
        if ((!mainRes || mainRes.ok) && result.nsvFile && !isNsv) {
          await onUploadOsz(roundId, slot, result.nsvFile, true)
        }
      }
    } catch (err) {
      setAutoError(err instanceof Error ? err.message : String(err))
    } finally {
      setAutoDownloading(false)
    }
  }

  if (availableDiffs.length > 0) {
    return (
      <div className="p-2 bg-yellow-50 dark:bg-yellow-900/30 rounded border border-yellow-200 dark:border-yellow-800">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-xs text-yellow-700 dark:text-yellow-200">{isNsv ? t('mapUpload.row.diffSelectPrefix') : ''}{t('mapUpload.row.diffSelectMsg', { n: availableDiffs.length })}</span>
        </div>
        <div className="space-y-1 mb-2">
          {availableDiffs.map((diff, i) => (
            <label key={diff.fileName} className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name={radioName}
                checked={selectedDiff === i}
                onChange={() => setSelectedDiff(i)}
                className="text-purple-600"
              />
              <span className="text-xs text-gray-700 dark:text-neutral-200">[{diff.version}]</span>
              {diff.artist && diff.title && (
                <span className="text-xs text-gray-400 dark:text-neutral-500 truncate">{diff.artist} - {diff.title}</span>
              )}
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            onClick={confirmDiffUpload}
            className="px-3 py-1 text-xs bg-purple-600 text-white rounded hover:bg-purple-700"
          >
            {t('mapUpload.row.confirm')}
          </button>
          <button
            onClick={cancelDiffSelect}
            className="px-3 py-1 text-xs text-gray-500 dark:text-neutral-400 border border-gray-300 dark:border-neutral-700 rounded hover:bg-gray-100 dark:hover:bg-neutral-800"
          >
            {t('mapUpload.row.cancel')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2" title={mapName}>
      {isUploaded && !isUploading && uploadStatus !== 'error' && !reuploading && (
        <span className="text-xs text-green-600 dark:text-green-300 flex items-center gap-1" title={mapName}>
          <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
          </svg>
          {isNsv ? t('mapUpload.row.uploadedNsv') : t('mapUpload.row.uploaded')}
          <button
            onClick={() => setReuploading(true)}
            className="ml-1 text-blue-400 dark:text-blue-300 hover:text-blue-600 dark:hover:text-blue-200"
            title={t('mapUpload.row.reuploadTitle')}
          >
            ⟳
          </button>
          <button
            onClick={() => onDelete(roundId, slot, isNsv)}
            className="text-red-400 dark:text-red-300 hover:text-red-600 dark:hover:text-red-200"
            title={t('mapUpload.row.deleteTitle')}
          >
            ✕
          </button>
        </span>
      )}

      {isUploading && (
        <span className="text-xs text-blue-600 dark:text-blue-300">{t('mapUpload.row.uploading')}</span>
      )}

      {uploadStatus === 'error' && (
        <span className="text-xs text-red-600 dark:text-red-300" title={uploadError}>
          {t('mapUpload.row.uploadFailed')}{uploadError ? `: ${uploadError}` : ''}
        </span>
      )}

      {!isUploading && (!isUploaded || reuploading) && (
        <div className="flex-1 flex items-center gap-2 min-w-0">
          {reuploading && (
            <button
              onClick={() => { setReuploading(false); setAutoError(null) }}
              className="text-xs text-gray-400 dark:text-neutral-500 hover:text-gray-600 dark:hover:text-neutral-300 shrink-0"
              title={t('mapUpload.row.cancelReupload')}
            >
              ←
            </button>
          )}
          <div className="flex gap-1 shrink-0">
            <button
              onClick={() => setMode('osz')}
              className={`px-2 py-0.5 text-xs rounded ${mode === 'osz' ? 'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-200' : 'text-gray-400 dark:text-neutral-500 hover:text-gray-600 dark:hover:text-neutral-300'}`}
            >
              .osz
            </button>
            <button
              onClick={() => setMode('three')}
              className={`px-2 py-0.5 text-xs rounded ${mode === 'three' ? 'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-200' : 'text-gray-400 dark:text-neutral-500 hover:text-gray-600 dark:hover:text-neutral-300'}`}
            >
              {t('mapUpload.row.threeFiles')}
            </button>
          </div>

          {mode === 'osz' && (
            <div className="flex-1 min-w-0 flex items-center gap-1">
              <div
                className={`flex-1 min-w-0 border border-dashed rounded px-2 py-1 text-xs text-center cursor-pointer hover:border-purple-400 hover:text-purple-500 ${isNsv ? 'border-amber-300 dark:border-amber-700 text-amber-600 dark:text-amber-300' : 'border-gray-300 dark:border-neutral-700 text-gray-400 dark:text-neutral-500'}`}
                title={mapName || placeholderText}
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleOszDrop}
                onClick={() => document.getElementById(inputId)?.click()}
              >
                {autoDownloading ? t('mapUpload.row.autoDownloading') : autoError ? t('mapUpload.row.failedPrefix', { msg: autoError }) : placeholderText}
                <input
                  id={inputId}
                  type="file"
                  accept=".osz"
                  className="hidden"
                  onChange={handleOszSelect}
                />
              </div>
              {beatmapsetId && !isNsv && !autoDownloading && (
                <button
                  onClick={handleAutoDownload}
                  className="px-2 py-1 text-xs bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-200 rounded hover:bg-blue-100 dark:hover:bg-blue-900/50 border border-blue-200 dark:border-blue-800 shrink-0"
                  title={t('mapUpload.row.autoBtnTitle', {
                    setId: beatmapsetId,
                    verSuffix: expectedVersion ? t('mapUpload.row.autoBtnTitleVer', { ver: expectedVersion }) : '',
                    nameSuffix: mapName ? `\n${mapName}` : '',
                  })}
                >
                  {t('mapUpload.row.auto')}
                </button>
              )}
            </div>
          )}

          {mode === 'three' && (
            <div className="flex-1 flex items-center gap-1 min-w-0">
              <label className="text-xs text-gray-500 dark:text-neutral-400 cursor-pointer hover:text-purple-600">
                .osu{osuFile && ' ✓'}
                <input type="file" accept=".osu" className="hidden" onChange={e => setOsuFile(e.target.files?.[0] || null)} />
              </label>
              <label className="text-xs text-gray-500 dark:text-neutral-400 cursor-pointer hover:text-purple-600">
                {t('mapUpload.row.audio')}{audioFile && ' ✓'}
                <input type="file" accept=".mp3,.ogg,.wav" className="hidden" onChange={e => setAudioFile(e.target.files?.[0] || null)} />
              </label>
              <label className="text-xs text-gray-500 dark:text-neutral-400 cursor-pointer hover:text-purple-600">
                {t('mapUpload.row.bg')}{bgFile && ' ✓'}
                <input type="file" accept=".jpg,.jpeg,.png" className="hidden" onChange={e => setBgFile(e.target.files?.[0] || null)} />
              </label>
              {osuFile && audioFile && bgFile && (
                <button
                  onClick={handleThreeUpload}
                  className="px-2 py-0.5 text-xs bg-green-600 text-white rounded hover:bg-green-700"
                >
                  {t('mapUpload.row.upload')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
