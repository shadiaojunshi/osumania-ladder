'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import referencesData from '@data/references.json'
import reformDanData from '@data/scales/reform-dan.json'
import { getDifficultyColor } from '@/lib/difficulty'
import { useT } from '@/lib/i18n'
import { createLadderAxis } from '@/lib/ladderAxis'
import { plotOffsetY } from '@/lib/ladderGeometry'
import {
  createReferencePreviewBounds,
  layoutReferencePreviewPoints,
  REFERENCE_PREVIEW_MAX_DAN,
  REFERENCE_PREVIEW_MIN_DAN,
} from '@/lib/referencePointLayout'
import type { ReferencePoint } from '@/lib/types'
import { useViewStore } from '@/stores/viewStore'

const PREVIEW_PLOT_HEIGHT = 640
const PREVIEW_PAD_Y = 16
const isLocalPreview = process.env.NODE_ENV === 'development'

const PREVIEW_MAJOR_TICKS = (reformDanData.levels as { id: string; name: string; numericValue: number }[])
  .filter((level) =>
    Number.isInteger(level.numericValue)
    && level.numericValue >= REFERENCE_PREVIEW_MIN_DAN
    && level.numericValue <= REFERENCE_PREVIEW_MAX_DAN,
  )

export function ReferencesEditor() {
  const t = useT()
  const tRef = useRef(t)
  useEffect(() => { tRef.current = t }, [t])
  const spacing = useViewStore(state => state.spacing)
  const rfAnchor = useViewStore(state => state.rfAnchor)
  const lnAnchor = useViewStore(state => state.lnAnchor)
  const [points, setPoints] = useState<ReferencePoint[]>(isLocalPreview ? referencesData.points as ReferencePoint[] : [])
  const [sha, setSha] = useState<string | null>(null)
  const [loading, setLoading] = useState(!isLocalPreview)
  const [submitting, setSubmitting] = useState(false)
  const [status, setStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [newLabel, setNewLabel] = useState('')
  const [newDiff, setNewDiff] = useState('')
  const [newType, setNewType] = useState<'rice' | 'ln'>('rice')

  const fetchRefs = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/references')
      if (!res.ok) throw new Error('load failed')
      const { references, sha: s } = await res.json()
      setPoints(references.points || [])
      setSha(s)
    } catch {
      setStatus({ type: 'error', message: tRef.current('refs.loadFailed') })
    } finally {
      setLoading(false)
    }
  }, [])

  // 取数函数必须先声明、再在 effect 里引用（否则命中 react-hooks/immutability
  // 的 "Cannot access variable before it is declared"）。行为不变。
  useEffect(() => {
    // 挂载取数。react-hooks/set-state-in-effect 不建模 await，会把 await 之后的 setState
    // 也算成「同步 setState」，此处属误报（同类先例见 ladder/RoundDetailModal.tsx:122）。
    // eslint-disable-next-line react-hooks/set-state-in-effect -- await 之后的 setState 不是同步 setState
    if (!isLocalPreview) fetchRefs()
  }, [fetchRefs])

  const addPoint = () => {
    const diff = parseFloat(newDiff)
    if (!newLabel.trim() || isNaN(diff)) return
    const point: ReferencePoint = { label: newLabel.trim(), difficulty: diff }
    if (newType === 'ln') point.type = 'ln'
    const updated = [...points, point].sort((a, b) => b.difficulty - a.difficulty)
    setPoints(updated)
    setNewLabel('')
    setNewDiff('')
    setNewType('rice')
  }

  const removePoint = (index: number) => {
    setPoints(points.filter((_, i) => i !== index))
  }

  const handleSubmit = async () => {
    if (!sha) return
    setSubmitting(true)
    setStatus(null)
    try {
      const res = await fetch('/api/references', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ references: { points }, sha }),
      })
      if (!res.ok) throw new Error('save failed')
      setStatus({ type: 'success', message: t('refs.saveSuccess') })
      fetchRefs()
    } catch {
      setStatus({ type: 'error', message: t('refs.saveFailed') })
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return <div className="p-8 text-center text-gray-400 dark:text-neutral-500 text-sm">{t('refs.loading')}</div>
  }

  const axis = createLadderAxis(spacing, rfAnchor, lnAnchor, true)
  const previewBounds = createReferencePreviewBounds(axis)
  const previewPoints = layoutReferencePreviewPoints(points, axis, PREVIEW_PLOT_HEIGHT)
  const previewTicks = PREVIEW_MAJOR_TICKS.map((level) => ({
    ...level,
    y: PREVIEW_PAD_Y + plotOffsetY(axis.project(level.numericValue, 'rf'), PREVIEW_PLOT_HEIGHT, previewBounds),
  }))
  const rfPreviewPoints = previewPoints.filter((item) => item.point.type !== 'ln')
  const lnPreviewPoints = previewPoints.filter((item) => item.point.type === 'ln')
  const previewTotalHeight = PREVIEW_PLOT_HEIGHT + PREVIEW_PAD_Y * 2

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm p-4 space-y-4">
        <h3 className="text-sm font-medium text-gray-900 dark:text-neutral-100">{t('refs.title')}</h3>
        <p className="text-xs text-gray-400 dark:text-neutral-500">{t('refs.hint')}</p>

        <div className="flex gap-2">
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder={t('refs.placeholder.label')}
            className="flex-1 px-2 py-1.5 border border-gray-300 dark:border-neutral-700 rounded text-sm bg-white dark:bg-neutral-900 text-gray-900 dark:text-neutral-100 placeholder:text-gray-400 dark:placeholder:text-neutral-500 focus:outline-none focus:border-purple-400"
          />
          <input
            type="number"
            step="any"
            value={newDiff}
            onChange={(e) => setNewDiff(e.target.value)}
            placeholder={t('refs.placeholder.diff')}
            className="w-20 px-2 py-1.5 border border-gray-300 dark:border-neutral-700 rounded text-sm bg-white dark:bg-neutral-900 text-gray-900 dark:text-neutral-100 placeholder:text-gray-400 dark:placeholder:text-neutral-500 focus:outline-none focus:border-purple-400"
          />
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as 'rice' | 'ln')}
            className="px-2 py-1.5 border border-gray-300 dark:border-neutral-700 rounded text-sm bg-white dark:bg-neutral-900 text-gray-900 dark:text-neutral-100 focus:outline-none focus:border-purple-400"
          >
            <option value="rice">RF</option>
            <option value="ln">LN</option>
          </select>
          <button
            onClick={addPoint}
            className="px-3 py-1.5 bg-green-600 text-white rounded text-sm hover:bg-green-700"
          >
            {t('refs.add')}
          </button>
        </div>

        <div className="divide-y divide-gray-100 dark:divide-neutral-800 max-h-[400px] overflow-y-auto">
          {points.map((point, i) => (
            <div key={i} className="flex items-center justify-between py-2">
              <div className="flex items-center gap-2">
                <div
                  className="difficulty-swatch w-3 h-3 rounded-full"
                  style={{ background: getDifficultyColor(point.difficulty) }}
                />
                <span className="text-sm text-gray-700 dark:text-neutral-200">{point.label}</span>
                <span className="text-xs text-gray-400 dark:text-neutral-500 font-mono">{point.difficulty}</span>
                {point.type === 'ln' && (
                  <span className="text-xs bg-indigo-50 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-200 px-1.5 py-0.5 rounded">LN</span>
                )}
              </div>
              <button
                onClick={() => removePoint(i)}
                className="text-xs text-red-400 hover:text-red-600 dark:text-red-300 dark:hover:text-red-200 px-2 py-0.5"
              >
                {t('refs.remove')}
              </button>
            </div>
          ))}
        </div>

        <button
          onClick={handleSubmit}
          disabled={submitting || !sha}
          className="w-full px-4 py-2 bg-purple-600 text-white rounded-md text-sm font-medium hover:bg-purple-700 disabled:opacity-50"
        >
          {isLocalPreview ? t('refs.preview.local') : submitting ? t('refs.saving') : t('refs.save')}
        </button>

        {status && (
          <div className={`p-2 rounded text-xs ${status.type === 'success' ? 'bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-200' : 'bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-200'}`}>
            {status.message}
          </div>
        )}
      </div>

      <div className="bg-white dark:bg-neutral-900 rounded-lg border border-gray-200 dark:border-neutral-800 shadow-sm p-4">
        <h3 className="text-sm font-medium text-gray-900 dark:text-neutral-100 mb-1.5">{t('refs.preview.title')}</h3>
        <p className="text-xs text-gray-400 dark:text-neutral-500 mb-2">{t('refs.preview.hint')}</p>
        <div className="border border-gray-100 dark:border-neutral-800 rounded overflow-hidden bg-gray-50/40 dark:bg-neutral-950/40">
          <div className="grid grid-cols-[36px_1fr_1fr] border-b border-gray-100 dark:border-neutral-800 text-[11px] font-medium text-gray-400 dark:text-neutral-500">
            <div className="py-1 text-center border-r border-gray-100 dark:border-neutral-800">1–η</div>
            <div className="py-1 px-2 text-purple-600 dark:text-purple-300 border-r border-gray-100 dark:border-neutral-800">RF</div>
            <div className="py-1 px-2 text-indigo-600 dark:text-indigo-300">LN</div>
          </div>
          <div data-reference-preview className="relative" style={{ height: previewTotalHeight }}>
            {/* 1–η 刻度与水平参考线 */}
            {previewTicks.map((tick) => (
              <div
                key={tick.id}
                className="pointer-events-none absolute inset-x-0 flex items-center"
                style={{ top: tick.y, transform: 'translateY(-50%)' }}
              >
                <span className="w-9 shrink-0 pr-1.5 text-right font-mono text-[10px] text-gray-400 dark:text-neutral-500">
                  {tick.name}
                </span>
                <div className="flex-1 border-t border-dashed border-gray-200/80 dark:border-neutral-800/80" />
              </div>
            ))}

            {/* 垂直分隔线：刻度轴 | RF | LN */}
            <div className="pointer-events-none absolute inset-y-0 left-9 w-px bg-gray-200 dark:bg-neutral-800" />
            <div
              className="pointer-events-none absolute inset-y-0 w-px bg-gray-200/70 dark:bg-neutral-800/70"
              style={{ left: 'calc(36px + (100% - 36px) / 2)' }}
            />

            {/* RF 列（真实 Y 位置，允许重叠，悬停置顶） */}
            <div
              className="absolute inset-y-0"
              style={{ left: 36, width: 'calc((100% - 36px) / 2)' }}
            >
              {rfPreviewPoints.map(({ point, y, height, wrapped, outOfRange }, i) => (
                <div
                  key={`rf-${point.label}-${i}`}
                  title={`${point.label} (${point.difficulty})`}
                  className="group absolute left-0 right-0 flex items-center px-1.5 rounded transition-colors hover:z-20 hover:bg-white/95 dark:hover:bg-neutral-900/95"
                  style={{ top: PREVIEW_PAD_Y + y - height / 2, height }}
                >
                  <div className="w-2.5 h-px mr-1.5 shrink-0 bg-purple-400" />
                  <span className={`text-[11px] text-gray-700 dark:text-neutral-200 ${wrapped ? 'leading-[13px] whitespace-normal break-words line-clamp-3' : 'truncate'}`}>
                    {outOfRange === 'above' ? '↑ ' : outOfRange === 'below' ? '↓ ' : ''}{point.label}
                  </span>
                  <span className="ml-auto pl-1.5 shrink-0 font-mono text-[10px] text-gray-400 dark:text-neutral-500">
                    {point.difficulty}
                  </span>
                </div>
              ))}
            </div>

            {/* LN 列（真实 Y 位置，允许重叠，悬停置顶） */}
            <div
              className="absolute inset-y-0 right-0"
              style={{ width: 'calc((100% - 36px) / 2)' }}
            >
              {lnPreviewPoints.map(({ point, y, height, wrapped, outOfRange }, i) => (
                <div
                  key={`ln-${point.label}-${i}`}
                  title={`${point.label} (LN ${point.difficulty})`}
                  className="group absolute left-0 right-0 flex items-center px-1.5 rounded transition-colors hover:z-20 hover:bg-white/95 dark:hover:bg-neutral-900/95"
                  style={{ top: PREVIEW_PAD_Y + y - height / 2, height }}
                >
                  <div className="w-2.5 h-px mr-1.5 shrink-0 bg-indigo-400" />
                  <span className={`text-[11px] text-indigo-600 dark:text-indigo-300 ${wrapped ? 'leading-[13px] whitespace-normal break-words line-clamp-3' : 'truncate'}`}>
                    {outOfRange === 'above' ? '↑ ' : outOfRange === 'below' ? '↓ ' : ''}{point.label}
                  </span>
                  <span className="ml-auto pl-1.5 shrink-0 font-mono text-[10px] text-gray-400 dark:text-neutral-500">
                    {point.difficulty}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
