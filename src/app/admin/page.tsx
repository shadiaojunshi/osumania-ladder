'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { tournaments as allTournaments } from '@/generated/tournaments'
import { browserTournamentsWithDrafts } from '@/lib/mapBrowserRows'
import Link from 'next/link'
import { TournamentForm } from '@/components/admin/TournamentForm'
import { JsonPreview } from '@/components/admin/JsonPreview'
import { ReferencesEditor } from '@/components/admin/ReferencesEditor'
import { RefLadderEditor } from '@/components/admin/RefLadderEditor'
import { DifficultyFitTool } from '@/components/admin/DifficultyFitTool'
import { MapUploader } from '@/components/admin/MapUploader'
import { PackLinksEditor } from '@/components/admin/PackLinksEditor'
import { RealTypeConflictChecker } from '@/components/admin/RealTypeConflictChecker'
import { RealTypeMapBrowser } from '@/components/admin/RealTypeMapBrowser'
import { AdminsManager } from '@/components/admin/AdminsManager'
import { TrashManager } from '@/components/admin/TrashManager'
import { SuggestionReview } from '@/components/admin/SuggestionReview'
import { useAdminDrafts } from '@/components/admin/useAdminDrafts'
import { applySuggestPlan } from '@/lib/suggestions/apply'
import { planIdentity, planSatisfied, type ReviewPreview, type ReviewState, type SuggestionRef } from '@/lib/suggestions/review'
import { stageRequest, reviewRequest } from '@/lib/suggestions/adminClient'
import { stableJson } from '@/lib/suggestions/fingerprint'
import { AuditLog } from '@/components/admin/AuditLog'
import type { Tournament } from '@/lib/types'
import { useT, type MessageKey } from '@/lib/i18n'
import { findPendingMaps } from '@/lib/tournamentDiagnostics'
import { mergeTournament, planConflictRecovery, type FieldConflict, type FollowNote } from '@/lib/tournamentMerge'

type Role = 'readonly' | 'contributor' | 'admin' | 'owner'

const ROLE_RANK: Record<Role, number> = { readonly: 0, contributor: 1, admin: 2, owner: 3 }
const ROLE_LABEL_KEYS: Record<Role, MessageKey> = {
  readonly: 'admin.role.readonly',
  contributor: 'admin.role.contributor',
  admin: 'admin.role.admin',
  owner: 'admin.role.owner',
}

interface SessionUser {
  uid: string
  username: string
  role: Role
}

// 提示里最多列几处自动跟随服务器的字段:再多就用「…」收尾,免得一条状态栏塞不下。
const MAX_FOLLOWED_IN_MESSAGE = 5

const formatFollowed = (notes: FollowNote[]): string => {
  const head = notes.slice(0, MAX_FOLLOWED_IN_MESSAGE).map((note) => note.path).join('、')
  return notes.length > MAX_FOLLOWED_IN_MESSAGE ? `${head}…` : head
}

interface TournamentListItem {
  id: string
  sha: string
}

type Tab = 'feedback' | 'create' | 'manage' | 'references' | 'refLadder' | 'difficultyFit' | 'upload' | 'packs' | 'realTypeMaps' | 'rtConflict' | 'admins' | 'trash' | 'audit'

// 每份暂存草稿都要带「编辑基准」:读取该文件时的 blob sha。
//   baseSha: string → 编辑既有文件,提交时用它做乐观锁
//   baseSha: null   → 新建(预期服务器上不存在),撞名会被服务端拒绝
//   legacy: true    → 从 v1 旧格式迁来的草稿,没有基准,只允许查看/导出,不允许提交
interface StagedEntry {
  data: Tournament
  baseSha: string | null
  baseline: Tournament | null
  legacy?: boolean
  suggestions?: { ref: SuggestionRef; review: ReviewState }[]
}

interface EditConflict {
  id: string
  reason: string
  expected: string | null
  actual: string | null
}

const STAGED_TOURNAMENTS_KEY_V1 = 'osumania-ladder:staged-tournaments:v1'
const STAGED_TOURNAMENTS_KEY = 'osumania-ladder:staged-tournaments:v2'

interface PendingFeedbackBatch {
  items: { id: string; tournament: Tournament; baseSha: string | null }[]
  suggestionBatch: { id: string; refs: SuggestionRef[] }
  snapshot: Record<string, StagedEntry>
}

export default function AdminPage() {
  const t = useT()
  const [authLoading, setAuthLoading] = useState(true)
  const [user, setUser] = useState<SessionUser | null>(null)

  const [tournament, setTournament] = useState<Tournament | null>(null)
  const tournamentRef = useRef<Tournament | null>(null)
  const editGeneration = useRef(0)
  const [preserveDirty, setPreserveDirty] = useState(false)
  const submittedInput = useRef<string | null>(null)
  const [existingList, setExistingList] = useState<TournamentListItem[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingSha, setEditingSha] = useState<string | null>(null)
  // 打开编辑时的权威内容:作为冲突对比的基准快照
  const [editingBaseline, setEditingBaseline] = useState<Tournament | null>(null)
  // 当前编辑对象来自「无基准的旧草稿」→ 只允许查看/导出,不允许保存
  const [editingLegacy, setEditingLegacy] = useState(false)
  const [editInitialData, setEditInitialData] = useState<Tournament | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [batchSubmitting, setBatchSubmitting] = useState(false)
  // conflicts:自动合并时发现两边改了同一字段,列出来交给人裁决(空表示没有需要裁决的)
  const [submitStatus, setSubmitStatus] = useState<{ type: 'success' | 'error' | 'local'; message: string; conflict?: boolean; conflicts?: FieldConflict[] } | null>(null)
  const [conflicts, setConflicts] = useState<EditConflict[]>([])
  const [saveSignal, setSaveSignal] = useState(0)
  const drafts = useAdminDrafts<StagedEntry>(user?.uid)
  const { entries: stagedChanges, entriesRef: stagedChangesRef, setEntries: setStagedChanges, ready: stagedChangesLoaded, readAux, writeAux } = drafts
  const [draftId, setDraftId] = useState('')
  const [pendingFeedback, setPendingFeedback] = useState(false)
  const [browserSaved, setBrowserSaved] = useState<Record<string, Tournament>>({})
  const browserTournaments = useMemo(
    () => browserTournamentsWithDrafts(allTournaments, browserSaved, stagedChanges),
    [browserSaved, stagedChanges],
  )
  const [tab, setTab] = useState<Tab>('create')
  const [loadingList, setLoadingList] = useState(false)
  // 编辑/新建表单是否有未保存修改(由 TournamentForm 冒泡上来),用于切栏拦截
  const [formDirty, setFormDirty] = useState(false)
  // 上传页是否有暂存未保存的元数据(由 MapUploader 冒泡上来),用于切栏拦截
  const [uploadDirty, setUploadDirty] = useState(false)

  useEffect(() => {
    if (!stagedChangesLoaded) return
    const id = readAux<string>('draftId') ?? crypto.randomUUID()
    writeAux('draftId', id)
    queueMicrotask(() => { setDraftId(id); setPendingFeedback(!!readAux('pendingBatch')) })
  }, [stagedChangesLoaded, readAux, writeAux])

  const claimLegacyDrafts = () => {
    if (!window.confirm(t('admin.legacy.confirmClaim'))) return
    try {
      const rawV2 = localStorage.getItem(STAGED_TOURNAMENTS_KEY)
      const old = JSON.parse(rawV2 ?? localStorage.getItem(STAGED_TOURNAMENTS_KEY_V1) ?? '{}')
      // 在 ref 上算好再交出去：数出**真正导入了几份**（全是重名时一份也没进，
      // 报"已导入"就是假消息 —— 旧横幅又不会消失，用户会以为没生效而反复点击）。
      // 不用函数式 updater 计数：那要靠 updater 同步执行才读得到，是个脆弱假设。
      const next = { ...stagedChangesRef.current }
      let imported = 0
      for (const [id, value] of Object.entries(old)) {
        if (next[id] || !value || typeof value !== 'object') continue
        const entry = rawV2 ? value as StagedEntry : { data: value as Tournament, baseSha: null, baseline: null, legacy: true }
        if (entry.data?.id === id) { next[id] = entry; imported++ }
      }
      setStagedChanges(next)
      // 认领过就不再提示（标记只在**写入成功之后**才记，导入失败时横幅留着）。
      drafts.claimLegacy()
      setSubmitStatus({ type: 'local', message: imported > 0 ? t('admin.legacy.imported', { n: imported }) : t('admin.legacy.none') })
    } catch (e) { setSubmitStatus({ type: 'error', message: (e as Error).message }) }
  }

  const handleAcceptSuggestion = async (preview: ReviewPreview) => {
    if (drafts.readAux('pendingBatch')) throw new Error(t('admin.pendingBatch.recoverFirst'))
    const id = preview.tournament.id
    const ref: SuggestionRef = { id: preview.item.id, date: preview.item.receivedAt.slice(0, 10), revision: preview.item.review.revision, draftId }
    const prepare = () => {
      const existing = stagedChangesRef.current[id]
      if (existing?.legacy) throw new Error(t('admin.suggestion.stage.legacyDraft'))
      if (existing?.suggestions?.some(s => s.ref.id === ref.id)) throw new Error(t('admin.suggestion.stage.alreadyStaged'))
      if (existing && existing.baseSha !== preview.sha) throw new Error(t('admin.suggestion.stage.baseChanged'))
      const base = existing ?? { data: preview.tournament, baseSha: preview.sha, baseline: preview.tournament }
      const data = structuredClone(base.data)
      if (planIdentity(data, preview.plan) !== planIdentity(preview.tournament, preview.plan)) throw new Error(t('admin.suggestion.stage.mapReplaced'))
      const result = applySuggestPlan({ draft: data, plan: preview.plan, suggestionId: ref.id, revision: ref.revision })
      if (!result.ok) throw new Error(result.detail)
      // Different proposals for the same field must be resolved explicitly.
      for (const source of base.suggestions ?? []) if (!planSatisfied(data, source.review)) throw new Error(t('admin.suggestion.stage.conflictStaged'))
      return { ...base, data }
    }
    prepare()
    const result = await stageRequest(ref, preview.planHash)
    const claimed = { ...ref, revision: result.review.revision }
    try {
      const entry = prepare()
      setStagedChanges(current => ({ ...current, [id]: { ...entry, suggestions: [...(entry.suggestions ?? []), { ref: claimed, review: result.review }] } }))
      setSubmitStatus({ type: 'local', message: t('admin.suggestion.stage.done') })
    } catch (error) {
      try { await reviewRequest('release', claimed) } catch { /* lease expires; UI may reclaim after refresh */ }
      throw error
    }
  }

  const handleReleaseSuggestion = async (ref: SuggestionRef) => {
    if (drafts.readAux('pendingBatch')) throw new Error(t('admin.pendingBatch.recoverFirst'))
    await reviewRequest('release', ref)
    setStagedChanges(current => Object.fromEntries(Object.entries(current).map(([id, entry]) => [id, { ...entry, suggestions: entry.suggestions?.filter(s => s.ref.id !== ref.id) }])))
  }

  const syncFeedback = async () => {
    setBatchSubmitting(true)
    try {
      const pending = drafts.readAux<string[]>('finalizations') ?? []
      const left: string[] = []
      for (const batchId of pending) {
        try {
          const res = await fetch('/api/suggestions/finalize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ batchId }) })
          const body = await res.json()
          if (!res.ok || body.pending?.length) left.push(batchId)
        } catch { left.push(batchId) }
      }
      drafts.writeAux('finalizations', left)
      setSubmitStatus({ type: left.length ? 'error' : 'success', message: left.length ? t('admin.suggestion.save.statePending', { n: left.length }) : t('admin.suggestion.save.stateSynced') })
    } catch (e) { setSubmitStatus({ type: 'error', message: (e as Error).message }) }
    finally { setBatchSubmitting(false) }
  }

  const handleFeedbackSave = async () => {
    setBatchSubmitting(true)
    setSubmitStatus(null)
    try {
      let pending = drafts.readAux<PendingFeedbackBatch>('pendingBatch')
      if (!pending) {
        const snapshot = structuredClone(stagedChangesRef.current)
        const entries = Object.entries(snapshot)
        if (!entries.length) return
        if (entries.some(([, e]) => e.legacy)) throw new Error(t('admin.suggestion.save.legacyCannotSubmit'))
        const refs = entries.flatMap(([, e]) => (e.suggestions ?? []).map(s => s.ref))
        if (!refs.length || refs.length > 50) throw new Error(t('admin.suggestion.save.refLimit'))
        for (const [, entry] of entries) for (const source of entry.suggestions ?? []) {
          if (!planSatisfied(entry.data, source.review)) throw new Error(t('admin.suggestion.save.overwritten', { id: source.ref.id }))
        }
        pending = { snapshot, items: entries.map(([id, e]) => ({ id, tournament: e.data, baseSha: e.baseSha })), suggestionBatch: { id: crypto.randomUUID(), refs } }
        drafts.writeAux('pendingBatch', pending)
        setPendingFeedback(true)
      }
      const res = await fetch('/api/tournaments/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: pending.items, suggestionBatch: pending.suggestionBatch, summary: `Review feedback (${pending.suggestionBatch.refs.length} suggestions)` }) })
      const body = await res.json()
      if (!res.ok) {
        if (body.code === 'EDIT_CONFLICT' || body.code === 'SUGGESTION_BATCH_CANCELLED') {
          // Server guarantees no candidate was published and releases all claims.
          drafts.writeAux('pendingBatch', null); setPendingFeedback(false)
        }
        throw new Error(body.error ?? `HTTP ${res.status}`)
      }
      if (!body.success || typeof body.commit !== 'string' || !Array.isArray(body.files)) throw new Error(t('admin.suggestion.save.incomplete'))
      const waiting = drafts.readAux<string[]>('finalizations') ?? []
      // Record recovery before removing any draft. Reload after a crash replays this batch.
      drafts.writeAux('finalizations', [...new Set([...waiting, pending.suggestionBatch.id])])
      const snapshot = pending.snapshot
      const savedIds = new Set(pending.suggestionBatch.refs.map(r => r.id))
      setStagedChanges(current => {
        const next = { ...current }
        for (const item of pending!.items) {
          const entry = next[item.id]
          if (!entry) continue
          if (stableJson(entry) === stableJson(snapshot[item.id])) delete next[item.id]
          else next[item.id] = { ...entry, baseSha: body.files.find((f: { id: string }) => f.id === item.id)?.sha ?? entry.baseSha, baseline: item.tournament, suggestions: entry.suggestions?.filter(s => !savedIds.has(s.ref.id)) }
        }
        return next
      })
      setBrowserSaved(current => ({ ...current, ...Object.fromEntries(pending!.items.map(item => [item.id, item.tournament])) }))
      if (editingId) {
        const savedEditing = pending!.items.find(item => item.id === editingId)
        if (savedEditing) {
          const savedSha = body.files.find((f: { id: string; sha?: string }) => f.id === editingId)?.sha
          if (savedSha) setEditingSha(savedSha)
          setEditingBaseline(savedEditing.tournament)
        }
      }
      drafts.writeAux('pendingBatch', null); setPendingFeedback(false)
      if (!body.pendingSuggestions?.length) drafts.writeAux('finalizations', waiting.filter(id => id !== pending!.suggestionBatch.id))
      setSubmitStatus({ type: 'success', message: t('admin.suggestion.save.batchDone', { n: pending.items.length, sha: body.commit.slice(0, 8) }) + (body.pendingSuggestions?.length ? t('admin.suggestion.save.tailPending') : t('admin.suggestion.save.tailSynced')) })
      fetchList()
    } catch (e) { setSubmitStatus({ type: 'error', message: (e as Error).message }) }
    finally { setBatchSubmitting(false) }
  }

  // 角色判断
  const has = useCallback(
    (min: Role) => !!user && ROLE_RANK[user.role] >= ROLE_RANK[min],
    [user],
  )
  const isAdmin = has('admin')

  // 登录态检查
  useEffect(() => {
    // dev 本地绕过: functions/api/auth/* 是 Cloudflare Pages Functions,
    // next dev 不 serve, fetch 必然 404。给一个 mock owner session 让前端按钮可点。
    // 注意: 真正调用后端 API 的按钮(提交/删除/上传等)在本地还是会 404,
    // 要测后端必须用 `wrangler pages dev` 而不是 `next dev`。
    // process.env.NODE_ENV 在打包时被替换为字面量,prod build 会 tree-shake 这段。
    if (process.env.NODE_ENV === 'development') {
      queueMicrotask(() => { setUser({ uid: 'dev', username: 'dev-owner', role: 'owner' }); setAuthLoading(false) })
      return
    }
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((data) => setUser(data.user ?? null))
      .catch(() => setUser(null))
      .finally(() => setAuthLoading(false))
  }, [])

  const fetchList = useCallback(async () => {
    setLoadingList(true)
    try {
      const res = await fetch('/api/tournaments')
      if (res.ok) {
        const data = await res.json()
        setExistingList(data)
      }
    } catch {
      // ignore
    } finally {
      setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    if (user) fetchList()
  }, [user, fetchList])

  const handleLogin = () => {
    window.location.href = '/api/auth/login'
  }

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // ignore
    }
    setUser(null)
  }

  const handleSubmit = async () => {
    if (!tournament) return
    if (drafts.readAux('pendingBatch') || stagedChangesRef.current[tournament.id]?.suggestions?.length) {
      setSubmitStatus({ type: 'error', message: t('admin.suggestion.save.useBatchSave') })
      return
    }
    if (editingLegacy) {
      setSubmitStatus({ type: 'error', message: t('admin.base.legacyBlocked') })
      return
    }
    if (!editingId && !confirmPendingMaps(tournament, t('admin.pending.action.submit'))) return

    // 提交快照:请求期间可能还有新输入,不能被这次保存顺手抹掉。
    const submitted = tournament
    const submittedJson = JSON.stringify(submitted)
    const submittedId = submitted.id
    const generation = editGeneration.current
    const stagedAtStart = stagedChanges[submittedId]
    const wasEditing = !!(editingId && editingSha)

    // 最终写进服务器的内容。冲突自动合并后会与 submitted 不同 —— 推进基准、回写表单都得用
    // 这个,否则页面上显示的和服务器的就对不上了。
    let written = submitted
    let followed: FollowNote[] = []

    setSubmitting(true)
    setSubmitStatus(null)

    try {
      let newSha: string | null = null
      if (wasEditing) {
        const editId = editingId as string
        const baseSha = editingSha as string
        const putOnce = (body: Tournament, sha: string) =>
          fetch(`/api/tournaments/${editId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tournament: body, sha }),
          })

        let res = await putOnce(submitted, baseSha)
        let payload = (await res.json().catch(() => ({}))) as { error?: string; sha?: string; code?: string }

        // 编辑基准过期(409)基本都是上传器回填元数据造成的:它保存前自己 GET 最新 sha,所以
        // 它永远成功,却不通知本页。这里拉最新版本做三方合并,把别处的改动并进来再重试一次 ——
        // 光换基准不合并的话,上传器刚写进去的曲名会被这份旧内容静默抹掉。
        if (!res.ok && payload.code === 'EDIT_CONFLICT') {
          const latest = await fetchAuthoritative(editId)
          if (latest) {
            const recovery = planConflictRecovery(editingBaseline, submitted, latest.tournament, latest.sha)
            if (recovery.action === 'retry') {
              // 只重试一次:再撞上说明这期间又有人写了,交给用户处理,不进循环。
              res = await putOnce(recovery.tournament, recovery.sha)
              payload = (await res.json().catch(() => ({}))) as typeof payload
              if (res.ok) {
                written = recovery.tournament
                followed = recovery.followed
              }
            } else if (recovery.conflicts.length > 0) {
              throw Object.assign(new Error(t('admin.merge.conflictError')), {
                code: 'MERGE_CONFLICT',
                conflicts: recovery.conflicts,
              })
            }
          }
        }

        // 带上 code:catch 里据此区分各种失败,只有基准过期才有"换基准继续"的出路。
        if (!res.ok) throw Object.assign(new Error(payload.error || t('admin.update.error')), { code: payload.code })
        if (typeof payload.sha === 'string' && payload.sha) newSha = payload.sha
      } else {
        const res = await fetch('/api/tournaments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(submitted),
        })
        const payload = (await res.json().catch(() => ({}))) as { error?: string; sha?: string }
        if (!res.ok) throw new Error(payload.error || t('admin.create.error'))
        if (typeof payload.sha === 'string' && payload.sha) newSha = payload.sha
      }

      setBrowserSaved((current) => ({ ...current, [written.id]: written }))
      if (generation !== editGeneration.current) return
      // 保存成功后推进与实际保存内容匹配的基准。
      setEditingId(submittedId)
      if (newSha) setEditingSha(newSha)
      // 基准和表单都跟随「实际写进服务器的内容」:走过自动合并的话,服务器上现在是 merged。
      setEditingBaseline(written)
      setEditingLegacy(false)

      // unchanged 判断的是「提交请求期间用户有没有新输入」,必须拿点保存那一刻的 submitted 比 ——
      // 不能被合并结果污染,否则会把"合并了服务器改动"误判成"用户又输入了"。
      const latestInput = tournamentRef.current
      const unchanged = JSON.stringify(latestInput) === submittedJson
      submittedInput.current = JSON.stringify(unchanged ? written : latestInput)
      if (unchanged) {
        setPreserveDirty(false)
        setEditInitialData(written)
        setStagedChanges((current) => {
          // 期间新加的暂存草稿不动
          if (current[submittedId] !== stagedAtStart) return current
          const next = { ...current }
          delete next[submittedId]
          return next
        })
        setSaveSignal((current) => current + 1)
        setFormDirty(false)
        setSubmitStatus(
          followed.length > 0
            ? { type: 'local', message: t('admin.merge.applied', { n: followed.length, list: formatFollowed(followed) }) }
            : { type: 'success', message: t(wasEditing ? 'admin.update.success' : 'admin.create.success', { id: submittedId }) },
        )
      } else {
        // 将响应期间的编辑重新应用到实际保存内容上，服务器合入的字段也要保留。
        if (latestInput?.id === submittedId) {
          const rebased = mergeTournament(submitted, latestInput, written).merged
          submittedInput.current = JSON.stringify(rebased)
          tournamentRef.current = rebased
          setPreserveDirty(true)
          setEditInitialData(rebased)
        }
        setSubmitStatus({ type: 'local', message: t('admin.save.unsavedInput', { id: submittedId }) })
      }
      fetchList()
    } catch (e) {
      if (generation !== editGeneration.current) return
      const err = e as Error & { code?: string; conflicts?: FieldConflict[] }
      setSubmitStatus({
        type: 'error',
        message: err.message,
        // 两种冲突都给「以最新版本为基准继续」的出路:编辑基准过期,以及自动合并撞上真冲突
        // (后者点它的含义是"我就用我这份覆盖服务器")。
        conflict: err.code === 'EDIT_CONFLICT' || err.code === 'MERGE_CONFLICT',
        conflicts: err.conflicts,
      })
    } finally {
      setSubmitting(false)
    }
  }

  // 保存冲突(409)后的出路:把编辑基准换成服务器上的最新版本,页面上未保存的编辑原样保留。
  // 刻意不自动保存 —— 用户得先能核对内容,再自己决定是否覆盖掉别人的改动。
  const handleRefreshBase = async () => {
    if (!editingId) return
    const loaded = await fetchAuthoritative(editingId)
    if (!loaded) {
      setSubmitStatus({ type: 'error', message: t('admin.base.loadFailed', { id: editingId }) })
      return
    }
    setEditingSha(loaded.sha)
    setEditingBaseline(loaded.tournament)
    setSubmitStatus({ type: 'local', message: t('admin.conflict.baseRefreshed') })
  }

  const handleStage = () => {
    if (!tournament) return
    if (editingLegacy) {
      setSubmitStatus({ type: 'error', message: t('admin.base.legacyBlocked') })
      return
    }
    if (!editingId && !confirmPendingMaps(tournament, t('admin.pending.action.stage'))) return
    // 编辑既有文件却没有基准(例如刚被清过草稿) → 拒绝暂存,避免拿不确定的基准提交
    if (editingId && !editingSha) {
      setSubmitStatus({ type: 'error', message: t('admin.base.missing') })
      return
    }
    const entry: StagedEntry = {
      suggestions: stagedChangesRef.current[tournament.id]?.suggestions,
      data: tournament,
      baseSha: editingId ? editingSha : null,
      baseline: editingId ? editingBaseline : null,
      legacy: false,
    }
    setStagedChanges((current) => ({ ...current, [tournament.id]: entry }))
    setSubmitStatus({
      type: 'local',
      message: t('admin.stage.success', { id: tournament.id }),
    })
    setSaveSignal((current) => current + 1)
    setPreserveDirty(false)
    setFormDirty(false)
  }

  const confirmPendingMaps = (value: Tournament, action: string): boolean => {
    const pending = findPendingMaps(value, { excludeSv: true })
    if (pending.length === 0) return true
    const details = pending
      .map((map) => `${map.roundAbbr} ${map.slot} -> ${map.realType} (BID ${map.beatmapId || '?'})`)
      .join('\n')
    return window.confirm(t('admin.pending.confirm', { action, details }))
  }

  // 批量保存撞上 409 之后的自动合并:只处理 reason='modified'(文件被别处改过)的项 ——
  // 拉最新版本做三方合并,再整批带上新 sha 重投。
  // batch 是原子的,所以只要有一项合不了(真冲突 / 没有基准 / 拉不到最新版)就整批返回 null,
  // 绝不只重投一部分:那样用户看到的"哪个文件进了哪个没进"就和服务端对不上了。
  const tryAutoMergeBatch = async (
    entries: [string, StagedEntry][],
    conflicts: EditConflict[],
  ): Promise<{ items: { id: string; tournament: Tournament; baseSha: string }[]; followed: FollowNote[] } | null> => {
    const modified = new Set(conflicts.filter((conflict) => conflict.reason === 'modified').map((conflict) => conflict.id))
    if (modified.size === 0) return null

    const items: { id: string; tournament: Tournament; baseSha: string }[] = []
    const followed: FollowNote[] = []
    for (const [id, entry] of entries) {
      if (!modified.has(id)) {
        if (!entry.baseSha) return null
        items.push({ id, tournament: entry.data, baseSha: entry.baseSha })
        continue
      }
      const latest = await fetchAuthoritative(id)
      if (!latest) return null
      const recovery = planConflictRecovery(entry.baseline, entry.data, latest.tournament, latest.sha)
      if (recovery.action !== 'retry') return null
      items.push({ id, tournament: recovery.tournament, baseSha: recovery.sha })
      followed.push(...recovery.followed)
    }
    return { items, followed }
  }

  const handleSubmitStaged = async () => {
    if (drafts.readAux('pendingBatch') || Object.values(stagedChangesRef.current).some(e => e.suggestions?.length)) {
      await handleFeedbackSave()
      return
    }
    const entries = Object.entries(stagedChanges)
    if (entries.length === 0) return

    // 无基准的旧草稿不能悄悄提交 —— 那正是"拿旧 JSON 配新 SHA 覆盖别人改动"的路径。
    const legacyIds = entries.filter(([, entry]) => entry.legacy).map(([id]) => id)
    if (legacyIds.length > 0) {
      setSubmitStatus({ type: 'error', message: t('admin.stage.legacyBlocked', { ids: legacyIds.join(', ') }) })
      return
    }

    const count = entries.length
    // 提交快照:请求期间新加/改写的草稿不能被清掉
    const snapshot = new Map(entries)
    setBatchSubmitting(true)
    setSubmitStatus(null)
    setConflicts([])
    try {
      const submitBatch = (items: { id: string; tournament: Tournament; baseSha: string | null }[]) =>
        fetch('/api/tournaments/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items, summary: `Batch update tournaments (${count} files)` }),
        })

      let writtenItems = entries.map(([id, entry]) => ({ id, tournament: entry.data, baseSha: entry.baseSha }))
      let res = await submitBatch(writtenItems)
      let payload = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        conflicts?: EditConflict[]
        files?: { id: string; sha?: string }[]
      }
      let followed: FollowNote[] = []

      // 整批被挡下时,先试一次自动合并 —— 多半只是上传器往这些文件里回填过元数据。
      if (res.status === 409) {
        const mergeable = await tryAutoMergeBatch(entries, payload.conflicts ?? [])
        if (mergeable) {
          res = await submitBatch(mergeable.items)
          payload = (await res.json().catch(() => ({}))) as typeof payload
          if (res.ok) {
            followed = mergeable.followed
            writtenItems = mergeable.items
          }
        }
      }

      if (res.status === 409) {
        // 整批未写入:保留全部草稿与当前编辑内容,只把冲突摊开给用户处理
        setConflicts(payload.conflicts ?? [])
        setSubmitStatus({ type: 'error', message: payload.error || t('admin.stage.submitError') })
        return
      }
      if (!res.ok) throw new Error(payload.error || t('admin.stage.submitError'))

      setBrowserSaved((current) => ({ ...current, ...Object.fromEntries(writtenItems.map((item) => [item.id, item.tournament])) }))
      if (editingId) {
        const savedEditing = writtenItems.find((item) => item.id === editingId)
        if (savedEditing) {
          const savedSha = payload.files?.find((f) => f.id === editingId)?.sha
          if (savedSha) setEditingSha(savedSha)
          setEditingBaseline(savedEditing.tournament)
        }
      }
      setStagedChanges((current) => {
        const next = { ...current }
        for (const [id, entry] of snapshot) {
          if (next[id] === entry) delete next[id]
        }
        return next
      })
      setConflicts([])
      setSubmitStatus(
        followed.length > 0
          ? { type: 'local', message: t('admin.merge.appliedBatch', { n: count, m: followed.length, list: formatFollowed(followed) }) }
          : { type: 'success', message: t('admin.stage.submitSuccess', { n: count }) },
      )
      setSaveSignal((current) => current + 1)
      setFormDirty(false)
      fetchList()
    } catch (error) {
      setSubmitStatus({ type: 'error', message: (error as Error).message })
    } finally {
      setBatchSubmitting(false)
    }
  }

  const handleClearStaged = async () => {
    if (drafts.readAux('pendingBatch')) { setSubmitStatus({ type: 'error', message: t('admin.pendingBatch.clearBlocked') }); return }
    if (!window.confirm(t('admin.stage.clearConfirm'))) return
    try {
      for (const entry of Object.values(stagedChangesRef.current)) for (const source of entry.suggestions ?? []) await handleReleaseSuggestion(source.ref)
    } catch (e) { setSubmitStatus({ type: 'error', message: (e as Error).message }); return }
    setStagedChanges({})
    setSubmitStatus(null)
  }

  // 读取权威版本 + 它当前的 blob sha。编辑基准必须来自这里,不能用构建时的数据包。
  const fetchAuthoritative = useCallback(async (id: string): Promise<{ tournament: Tournament; sha: string } | null> => {
    try {
      const res = await fetch(`/api/tournaments/${id}`)
      if (!res.ok) return null
      const data = (await res.json()) as { tournament?: Tournament; sha?: string }
      if (!data.tournament || typeof data.sha !== 'string' || data.sha === '') return null
      const loaded = data.tournament
      setBrowserSaved((current) => ({ ...current, [id]: loaded }))
      return { tournament: data.tournament, sha: data.sha }
    } catch {
      return null
    }
  }, [])

  const handleStageMapChange = async (change: {
    tournamentId: string
    roundId: string
    roundIndex: number
    slot: string
    beatmapId?: number
    realType: string
  }) => {
    // 未暂存 → 先取权威版本 + 当时的 sha 作为基准(不能用构建时数据包:那是旧数据)。
    let fetchedBase: StagedEntry | null = null
    if (!stagedChanges[change.tournamentId]) {
      const loaded = await fetchAuthoritative(change.tournamentId)
      if (!loaded) {
        setSubmitStatus({ type: 'error', message: t('realTypeMaps.stageFailed', { id: change.tournamentId }) })
        return
      }
      fetchedBase = { data: loaded.tournament, baseSha: loaded.sha, baseline: loaded.tournament, legacy: false }
    }

    let stagedOk = false
    setStagedChanges((current) => {
      // 补丁一律打在**最新的**暂存状态上:连续两次改动同一比赛、或先暂存再改动,
      // 都不会出现后一次覆盖前一次补丁的问题。
      const base = current[change.tournamentId] ?? fetchedBase
      if (!base) return current
      const draft = JSON.parse(JSON.stringify(base.data)) as Tournament
      // Legacy tournament files can reuse a round id (SSR SF/F used to share round-8).
      // Prefer the browser-provided index only when its roundId still matches; otherwise fall back by id.
      const indexedRound = draft.rounds[change.roundIndex]
      const round = (indexedRound && indexedRound.id === change.roundId ? indexedRound : undefined)
        || draft.rounds.find((item) => item.id === change.roundId)
      const map = round?.maps.find((item) =>
        item.slot === change.slot && (change.beatmapId ? item.beatmapId === change.beatmapId : true),
      )
      if (!map) return current
      map.realType = change.realType
      stagedOk = true
      return { ...current, [change.tournamentId]: { ...base, data: draft } }
    })
    setSubmitStatus(stagedOk
      ? { type: 'local', message: t('realTypeMaps.stagedOne') }
      : { type: 'error', message: t('realTypeMaps.stageFailed', { id: change.tournamentId }) })
  }

  // 「临时归包」的暂存:与 handleStageMapChange 同构(取权威版本 → 打补丁 → 存草稿),
  // 唯一的区别是补的那一行 —— 这里写 `packAs` 而不是 `realType`,**真实键型一个字不动**。
  // `packAs === undefined` = 取消临时归类,delete 掉字段,JSON 里不落脏值。
  const handleStagePackAs = async (change: {
    tournamentId: string
    roundId: string
    roundIndex: number
    slot: string
    beatmapId?: number
    packAs?: string
  }) => {
    let fetchedBase: StagedEntry | null = null
    if (!stagedChanges[change.tournamentId]) {
      const loaded = await fetchAuthoritative(change.tournamentId)
      if (!loaded) {
        setSubmitStatus({ type: 'error', message: t('realTypeMaps.stageFailed', { id: change.tournamentId }) })
        return
      }
      fetchedBase = { data: loaded.tournament, baseSha: loaded.sha, baseline: loaded.tournament, legacy: false }
    }

    let stagedOk = false
    setStagedChanges((current) => {
      const base = current[change.tournamentId] ?? fetchedBase
      if (!base) return current
      const draft = JSON.parse(JSON.stringify(base.data)) as Tournament
      const indexedRound = draft.rounds[change.roundIndex]
      const round = (indexedRound && indexedRound.id === change.roundId ? indexedRound : undefined)
        || draft.rounds.find((item) => item.id === change.roundId)
      const map = round?.maps.find((item) =>
        item.slot === change.slot && (change.beatmapId ? item.beatmapId === change.beatmapId : true),
      )
      if (!map) return current
      if (change.packAs) map.packAs = change.packAs
      else delete map.packAs
      stagedOk = true
      return { ...current, [change.tournamentId]: { ...base, data: draft } }
    })
    setSubmitStatus(stagedOk
      ? { type: 'local', message: t('realTypeMaps.stagedPackAs') }
      : { type: 'error', message: t('realTypeMaps.stageFailed', { id: change.tournamentId }) })
  }

  // 把某份草稿导出成 JSON 文件:冲突时先留一份,再决定载入最新版本。
  const handleExportDraft = (id: string) => {
    const entry = stagedChanges[id]
    if (!entry) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(entry.data, null, 2)], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${id}.draft.json`
    anchor.click()
    URL.revokeObjectURL(url)
    setSubmitStatus({ type: 'local', message: t('admin.stage.exported', { id }) })
  }

  // 载入最新版本 = 以权威内容为准重新开始(会先确认)。刻意不做"旧 JSON 配新 SHA 直接提交"。
  const handleReloadLatest = async (id: string) => {
    if (stagedChangesRef.current[id]?.suggestions?.length) { setSubmitStatus({ type: 'error', message: t('admin.suggestion.reloadLinked') }); return }
    if (!window.confirm(t('admin.stage.reloadLatestConfirm', { id }))) return
    const loaded = await fetchAuthoritative(id)
    if (!loaded) {
      setSubmitStatus({ type: 'error', message: t('admin.base.loadFailed', { id }) })
      return
    }
    setStagedChanges((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setConflicts((current) => current.filter((conflict) => conflict.id !== id))
    setSubmitStatus({ type: 'local', message: t('admin.stage.reloaded', { id }) })
  }

  const handleTournamentUpdate = useCallback((value: Tournament | null) => {
    tournamentRef.current = value
    setTournament(value)
    if (JSON.stringify(value) !== submittedInput.current) setSubmitStatus(null)
  }, [])

  const handleRestoreBase = useCallback((sha: string | null, baseline: Tournament | null) => {
    setEditingSha(sha)
    setEditingBaseline(baseline)
    // 未带 SHA 的历史草稿必须先人工核对，不能退化成 POST 或使用新版本号。
    setEditingLegacy(!sha)
  }, [])

  const handleEdit = async (id: string) => {
    const generation = ++editGeneration.current
    const loaded = await fetchAuthoritative(id)
    if (generation !== editGeneration.current) return
    if (!loaded) {
      alert(t('admin.load.errorAlert'))
      return
    }
    const staged = stagedChanges[id]
    setEditingId(id)
    // 基准快照要和 baseSha 是同一份内容:打开已暂存草稿时优先用草稿自己的 baseline,
    // 否则会出现 baseline=最新内容 / baseSha=旧版本 的不一致。
    setPreserveDirty(false)
    setEditingBaseline(staged ? staged.baseline : loaded.tournament)
    if (staged?.legacy) {
      // 旧格式草稿没有编辑基准 → 打开仅供查看/导出,保存被拒。
      setEditingSha(null)
      setEditingLegacy(true)
      setEditInitialData(staged.data)
      setSubmitStatus({ type: 'local', message: t('admin.base.legacyNotice') })
    } else if (staged) {
      // 用草稿自己的基准,而不是刚取到的最新 SHA —— 否则就绕过了乐观锁。
      setEditingSha(staged.baseSha)
      setEditingLegacy(false)
      setEditInitialData(staged.data)
      setSubmitStatus(null)
    } else {
      setEditingSha(loaded.sha)
      setEditingLegacy(false)
      setEditInitialData(loaded.tournament)
      setSubmitStatus(null)
    }
    setTab('create')
  }

  const handleDelete = async (id: string, sha: string) => {
    if (!confirm(t('admin.deleteConfirm', { id }))) return
    try {
      const res = await fetch(`/api/tournaments/${id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || t('admin.delete.error'))
      setSubmitStatus({ type: 'success', message: t('admin.delete.success', { id }) })
      fetchList()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const handleNewTournament = () => {
    editGeneration.current++
    tournamentRef.current = null
    setPreserveDirty(false)
    setEditingId(null)
    setEditingSha(null)
    setEditingBaseline(null)
    setEditingLegacy(false)
    setEditInitialData(null)
    setTournament(null)
    setSubmitStatus(null)
  }

  // ---------- 加载中 ----------
  if (authLoading) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-neutral-950 flex items-center justify-center">
        <div className="text-gray-400 dark:text-neutral-500 text-sm">{t('admin.loading')}</div>
      </div>
    )
  }

  // ---------- 未登录 ----------
  if (!user) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-neutral-950 flex items-center justify-center">
        <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm p-8 w-96">
          <h1 className="text-lg font-bold text-gray-900 dark:text-neutral-100 mb-2">{t('admin.login.title')}</h1>
          <p className="text-sm text-gray-500 dark:text-neutral-400 mb-6">{t('admin.login.subtitle')}</p>
          <button
            onClick={handleLogin}
            className="w-full px-4 py-2.5 bg-pink-500 text-white rounded-md text-sm font-medium hover:bg-pink-600 flex items-center justify-center gap-2"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="10" /></svg>
            {t('admin.login.button')}
          </button>
          <Link href="/" className="block text-center text-xs text-gray-400 dark:text-neutral-500 mt-4 hover:text-purple-600 dark:hover:text-purple-300">
            {t('admin.user.back')}
          </Link>
          <div className="mt-5 pt-4 border-t border-gray-100 dark:border-neutral-800">
            <p className="text-xs text-gray-400 dark:text-neutral-500 leading-relaxed">
              {t('admin.login.note')}
            </p>
          </div>
        </div>
      </div>
    )
  }

  // ---------- 已登录但无录入权限（readonly）----------
  if (!has('contributor')) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-neutral-950 flex items-center justify-center">
        <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm p-8 w-96">
          <h1 className="text-lg font-bold text-gray-900 dark:text-neutral-100 mb-2">{t('admin.permission.title')}</h1>
          <p className="text-sm text-gray-500 dark:text-neutral-400 mb-1">
            {t('admin.permission.signedIn', { name: user.username, uid: user.uid })}
          </p>
          <p className="text-sm text-gray-500 dark:text-neutral-400 mb-6">
            {t('admin.permission.role', { role: t(ROLE_LABEL_KEYS[user.role]) })}
          </p>
          <p className="text-xs text-gray-400 dark:text-neutral-500 mb-6 leading-relaxed">
            {t('admin.permission.howto', { uid: user.uid })}
          </p>
          <div className="flex gap-2">
            <button
              onClick={handleLogout}
              className="flex-1 px-4 py-2 bg-gray-100 dark:bg-neutral-800 text-gray-700 dark:text-neutral-200 rounded-md text-sm font-medium hover:bg-gray-200 dark:hover:bg-neutral-700"
            >
              {t('admin.permission.logout')}
            </button>
            <Link href="/" className="flex-1 px-4 py-2 bg-purple-600 text-white rounded-md text-sm font-medium hover:bg-purple-700 text-center">
              {t('admin.permission.back')}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // ---------- 已登录且有权限 ----------
  const tabBtn = (key: Tab, label: string) => (
    <button
      onClick={() => {
        if (key === tab) return
        // 正在 create 栏且有未保存修改时,离开前确认
        if (tab === 'create' && formDirty && key !== 'create') {
          if (!window.confirm(t('admin.leaveUnsaved'))) return
          setFormDirty(false)
        }
        // 正在 upload 栏且有暂存未保存的元数据时,离开前确认
        if (tab === 'upload' && uploadDirty && key !== 'upload') {
          if (!window.confirm(t('admin.leaveUnsaved'))) return
          setUploadDirty(false)
        }
        if (key === 'create') handleNewTournament()
        if (key === 'manage') fetchList()
        setTab(key)
      }}
      className={`px-4 py-2 rounded-md text-sm font-medium ${tab === key ? 'bg-purple-600 text-white' : 'bg-white dark:bg-neutral-900 text-gray-700 dark:text-neutral-200 border border-gray-200 dark:border-neutral-700'}`}
    >
      {label}
    </button>
  )

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-neutral-950">
      <header className="bg-white dark:bg-neutral-900 border-b border-gray-200 dark:border-neutral-800 px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-neutral-100">{t('admin.title')}</h1>
            <p className="text-sm text-gray-500 dark:text-neutral-400 mt-0.5">{t('admin.subtitle')}</p>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-sm text-gray-700 dark:text-neutral-200">{user.username}</div>
              <div className="text-xs text-gray-400 dark:text-neutral-500">{t(ROLE_LABEL_KEYS[user.role])} · #{user.uid}</div>
            </div>
            <button onClick={handleLogout} className="text-sm text-gray-500 hover:text-gray-700 dark:text-neutral-400 dark:hover:text-neutral-200">{t('admin.user.logout')}</button>
            <Link href="/" className="text-sm text-purple-600 hover:text-purple-800 dark:text-purple-300 dark:hover:text-purple-200">{t('admin.user.back')}</Link>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-6">
        <div className="flex flex-wrap gap-3 mb-6">
          {tabBtn('create', editingId ? t('admin.tab.editing') : t('admin.tab.create'))}
          {tabBtn('manage', t('admin.tab.manage', { n: existingList.length }))}
          {tabBtn('references', t('admin.tab.references'))}
          {tabBtn('refLadder', t('admin.tab.refLadder'))}
          {tabBtn('difficultyFit', t('admin.tab.difficultyFit'))}
          {tabBtn('upload', t('admin.tab.upload'))}
          {tabBtn('packs', t('admin.tab.packs'))}
          {tabBtn('realTypeMaps', t('admin.tab.realTypeMaps'))}
          {tabBtn('rtConflict', t('admin.tab.rtConflict'))}
          {isAdmin && tabBtn('trash', t('admin.tab.trash'))}
          {isAdmin && tabBtn('admins', t('admin.tab.admins'))}
          {isAdmin && tabBtn('feedback', t('admin.tab.feedback'))}
          {isAdmin && tabBtn('audit', t('admin.tab.audit'))}
        </div>

        {drafts.error && <p role="alert" className="mb-4 text-red-600">{drafts.error}</p>}
        {drafts.legacy && <div className="mb-4 rounded border border-amber-300 p-3 text-sm">{t('admin.legacy.banner')}<button className="ml-3 underline" onClick={claimLegacyDrafts}>{t('admin.legacy.bannerButton')}</button></div>}
        {pendingFeedback && tab !== 'feedback' && <p className="mb-4 text-amber-700">{t('admin.pendingBatch.banner')}</p>}
        {tab === 'feedback' && isAdmin && stagedChangesLoaded && <SuggestionReview
          draftId={draftId} onStage={handleAcceptSuggestion} onSave={handleSubmitStaged} onClear={handleClearStaged}
          count={Object.keys(stagedChanges).length} busy={batchSubmitting} status={submitStatus?.message}
          linked={Object.values(stagedChanges).flatMap(e => (e.suggestions ?? []).map(s => s.ref))}
          onRelease={handleReleaseSuggestion} pending={pendingFeedback} onRecover={handleFeedbackSave} onSync={syncFeedback}
        />}
        <fieldset disabled={!stagedChangesLoaded || batchSubmitting || pendingFeedback}>
        {tab === 'create' && (
          <>
            {editingId && (
              <div className="mb-4 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 rounded-md p-3 flex items-center justify-between">
                <span className="text-sm text-blue-800 dark:text-blue-200">{t('admin.editing.banner', { id: editingId })}</span>
                <button onClick={handleNewTournament} className="text-xs text-blue-600 hover:text-blue-800 dark:text-blue-300 dark:hover:text-blue-100">{t('admin.editing.cancel')}</button>
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <TournamentForm
                onUpdate={handleTournamentUpdate}
                initialData={editInitialData}
                saveSignal={saveSignal}
                onDirtyChange={setFormDirty}
                baseSha={editingSha}
                baseline={editingBaseline}
                onRestoreBase={handleRestoreBase}
                preserveDirty={preserveDirty}
              />
              <JsonPreview
                tournament={tournament}
                onSubmit={handleSubmit}
                onStage={handleStage}
                onSubmitStaged={handleSubmitStaged}
                onClearStaged={handleClearStaged}
                submitting={submitting}
                batchSubmitting={batchSubmitting}
                submitStatus={submitStatus}
                onRefreshBase={handleRefreshBase}
                isEditing={!!editingId}
                stagedCount={Object.keys(stagedChanges).length}
                legacyStagedIds={Object.entries(stagedChanges).filter(([, entry]) => entry.legacy).map(([id]) => id)}
                conflicts={conflicts}
                onExportDraft={handleExportDraft}
                onReloadLatest={handleReloadLatest}
                currentStaged={!!tournament && !!stagedChanges[tournament.id]}
              />
            </div>
          </>
        )}

        {tab === 'manage' && (
          <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm">
            <div className="px-4 py-3 border-b border-gray-200 dark:border-neutral-800">
              <h3 className="text-sm font-medium text-gray-900 dark:text-neutral-100">{t('admin.list.title')}</h3>
              <p className="text-xs text-gray-400 dark:text-neutral-500 mt-0.5">
                {isAdmin ? t('admin.list.subtitle.admin') : t('admin.list.subtitle.contributor')}
              </p>
            </div>
            {loadingList && <div className="p-8 text-center text-gray-400 dark:text-neutral-500 text-sm">{t('admin.loading')}</div>}
            {!loadingList && existingList.length === 0 && (
              <div className="p-8 text-center text-gray-400 dark:text-neutral-500 text-sm">{t('admin.list.empty')}</div>
            )}
            {!loadingList && existingList.length > 0 && (
              <div className="divide-y divide-gray-100 dark:divide-neutral-800">
                {existingList.map((item) => (
                  <div key={item.id} className="px-4 py-3 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-neutral-800/40">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm text-gray-700 dark:text-neutral-200 font-mono truncate">{item.id}</span>
                      {stagedChanges[item.id] && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-900/30 text-[10px] text-blue-700 dark:text-blue-200">
                          {t('json.stagedCurrent')}
                        </span>
                      )}
                      {stagedChanges[item.id]?.legacy && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-900/30 text-[10px] text-amber-800 dark:text-amber-200">
                          {t('admin.stage.legacyBadge')}
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleEdit(item.id)}
                        className="px-3 py-1 text-xs bg-blue-50 text-blue-700 rounded hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-200 dark:hover:bg-blue-900/50"
                      >
                        {t('admin.list.edit')}
                      </button>
                      {isAdmin && (
                        <button
                          onClick={() => handleDelete(item.id, item.sha)}
                          className="px-3 py-1 text-xs bg-red-50 text-red-700 rounded hover:bg-red-100 dark:bg-red-900/30 dark:text-red-200 dark:hover:bg-red-900/50"
                        >
                          {t('admin.list.delete')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'references' && <ReferencesEditor />}

        {tab === 'refLadder' && <RefLadderEditor />}

        {tab === 'difficultyFit' && <DifficultyFitTool />}

        {tab === 'upload' && <MapUploader onDirtyChange={setUploadDirty} />}

        {tab === 'packs' && <PackLinksEditor />}

        {tab === 'realTypeMaps' && (
          <RealTypeMapBrowser
            tournaments={browserTournaments}
            canStage={has('contributor')}
            stagedCount={Object.keys(stagedChanges).length}
            onStageMapChange={handleStageMapChange}
            onStagePackAsChange={handleStagePackAs}
          />
        )}

        {tab === 'rtConflict' && <RealTypeConflictChecker canSave={isAdmin} />}

        {tab === 'trash' && isAdmin && <TrashManager />}
        {tab === 'admins' && isAdmin && <AdminsManager />}
        {tab === 'audit' && isAdmin && <AuditLog />}
        </fieldset>
      </main>
    </div>
  )
}
