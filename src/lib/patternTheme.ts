export type PatternFamilyKey = 'RC' | 'HB' | 'LN' | 'SV' | 'TB' | 'EX' | 'OTHER'

export interface PatternFamilyTheme {
  key: PatternFamilyKey
  hex: string
  dotClass: string
  badgeClass: string
  borderLeftClass: string
}

/**
 * 全站统一的 4K 键型家族语义色（贯穿主页筛选、图池槽位徽章、下载页分区与反馈列表）：
 * - RC：蓝色
 * - HB：偏橙色的黄色
 * - LN：红色
 * - SV：紫色
 * - TB：淡绿色
 * - EX：洋红色（独立 EX 框与筛选）
 * - 其他 / 自定义键型：绿色
 */
export const PATTERN_FAMILY_THEMES: Record<PatternFamilyKey, PatternFamilyTheme> = {
  RC: {
    key: 'RC',
    hex: '#0ea5e9',
    dotClass: 'bg-sky-500',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-400/25',
    borderLeftClass: 'border-l-sky-500',
  },
  HB: {
    key: 'HB',
    hex: '#f59e0b',
    dotClass: 'bg-amber-500',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-400/25',
    borderLeftClass: 'border-l-amber-500',
  },
  LN: {
    key: 'LN',
    hex: '#ef4444',
    dotClass: 'bg-red-500',
    badgeClass:
      'bg-red-50 text-red-700 border-red-200/80 dark:bg-red-500/15 dark:text-red-300 dark:border-red-400/25',
    borderLeftClass: 'border-l-red-500',
  },
  SV: {
    key: 'SV',
    hex: '#8b5cf6',
    dotClass: 'bg-violet-500',
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-400/25',
    borderLeftClass: 'border-l-violet-500',
  },
  TB: {
    key: 'TB',
    hex: '#4ade80',
    dotClass: 'bg-emerald-400',
    badgeClass:
      'bg-emerald-50/90 text-emerald-600 border-emerald-200/80 dark:bg-emerald-400/15 dark:text-emerald-300 dark:border-emerald-300/25',
    borderLeftClass: 'border-l-emerald-400',
  },
  EX: {
    key: 'EX',
    hex: '#ec4899',
    dotClass: 'bg-pink-500',
    badgeClass:
      'bg-pink-50 text-pink-700 border-pink-200/80 dark:bg-pink-500/15 dark:text-pink-300 dark:border-pink-400/25',
    borderLeftClass: 'border-l-pink-500',
  },
  OTHER: {
    key: 'OTHER',
    hex: '#16a34a',
    dotClass: 'bg-green-600',
    badgeClass:
      'bg-green-50 text-green-700 border-green-300/80 dark:bg-green-600/20 dark:text-green-300 dark:border-green-500/30',
    borderLeftClass: 'border-l-green-600',
  },
}

export function getPatternFamilyTheme(type: string | null | undefined): PatternFamilyTheme {
  switch (type) {
    case 'RC':
      return PATTERN_FAMILY_THEMES.RC
    case 'HB':
      return PATTERN_FAMILY_THEMES.HB
    case 'LN':
      return PATTERN_FAMILY_THEMES.LN
    case 'SV':
      return PATTERN_FAMILY_THEMES.SV
    case 'TB':
      return PATTERN_FAMILY_THEMES.TB
    case 'EX':
      return PATTERN_FAMILY_THEMES.EX
    default:
      return PATTERN_FAMILY_THEMES.OTHER
  }
}
