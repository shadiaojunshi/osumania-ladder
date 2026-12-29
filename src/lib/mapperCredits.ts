// 实际谱师解析、改名统一与合包 Tags 构造的唯一实现（TS 版）。
//
// ⚠️ 镜像文件在 `scripts/mapper-credits.js`（供 CJS 合包脚本 `generate-pack.js` 直接 require），
// 两份逻辑由 `scripts/mapper-credits.test.mjs` 交叉锁住一致 —— 改一边必须同步改另一边。
//
// 三层解析优先级：
//   1. 显式覆盖：`map.mapper`（比赛 JSON 单槽覆盖）或 `data/mapper-credits.json` 的 `mapOverrides`；
//   2. 难度名自动提取：`[xxxxxx's 实际难度名 ...]`（赛事重传 / GD，排除英文缩写与非人名所有格，
//      并在 `cleanVersion` 中去掉开头重复的 `xxxxxx's `）；
//   3. 原始 `creator`（上传者）。
// 最终结果再统一过 `renames`（大小写不敏感，对单人与合谱里的每位谱师都生效），
// 并把新名、所有旧名别名和原始上传者一起收集到 `searchNames`，供网站搜索与 `.osu` Tags 使用。

export interface MapperCreditsConfig {
  renames: Record<string, string>
  keepCreator: string[]
  mapOverrides: Record<string, string>
}

export const EMPTY_MAPPER_CREDITS: MapperCreditsConfig = {
  renames: {},
  keepCreator: [],
  mapOverrides: {},
}

export interface ParsedMapName {
  artist: string
  title: string
  version: string
}

export interface PossessiveExtraction {
  owner: string
  cleanVersion: string
  isSelf: boolean
  isDualCollab: boolean
}

export interface ResolveMapperInput {
  creator?: string | null
  version?: string | null
  mapperOverride?: string | null
  beatmapId?: number | null
  contentKey?: string | null
  slotKey?: string | null
}

export interface ResolvedMapperCredit {
  mapper: string
  cleanVersion: string
  source: 'override' | 'extracted' | 'creator' | 'none'
  searchNames: string[]
}

const CONTRACTION_TAILS = new Set([
  'it', 'that', 'this', 'there', 'here', 'where', 'what', 'who', 'how', 'when', 'why',
  'let', 'he', 'she', 'one', 'someone', 'somebody', 'everyone', 'everybody', 'anyone',
  'anybody', 'nobody', 'nothing', 'everything', 'something', 'ain', 'don', 'won', 'can',
  'isn', 'aren', 'wasn', 'weren', 'didn', 'doesn', 'haven', 'hasn', 'hadn', 'couldn',
  'wouldn', 'shouldn', 'you', 'we', 'they', 'i',
])

const NON_PERSON_OWNERS = new Set([
  'angel', 'angels', 'alice', 'archimedes', 'artist', 'autumn', 'bastet', 'beast', 'bird',
  'boy', 'boys', 'cat', 'cats', 'child', 'city', 'clown', 'coward', 'crow', 'dancer',
  'darkness', 'day', 'death', 'demon', 'demons', 'devil', 'devils', 'dog', 'doll', 'dragon',
  'dreamer', 'earth', 'emperor', 'enemy', 'everyone', 'fairy', 'fallen angel', 'father',
  'fool', 'fools', 'fox', 'friend', 'friends', 'gamer', 'ghost', 'girl', 'girls', 'god',
  'gods', 'hb', 'heaven', 'hell', 'hero', 'human', 'jester', 'journey', 'killer', 'king',
  'kings', 'knight', 'lady', 'liar', 'life', 'light', 'ln', 'lord', 'love', 'lover', 'luna',
  'maid', 'man', 'master', 'memory', 'midnight', 'miku', 'mind', 'mirror', 'moon', 'mother',
  'music', 'nature', 'night', 'nights', 'nobody', 'one', 'people', 'player', 'prince',
  'princess', 'queen', 'rain', 'rc', 'reaper', 'saint', 'satan', 'schrodinger', 'sea',
  'shadow', 'sinner', 'sky', 'snow', 'soldier', 'someone', 'song', 'soul', 'spider',
  'spring', 'star', 'stars', 'stranger', 'summer', 'sun', 'sv', 'system', 'tb', 'thing',
  'time', 'today', 'tomorrow', 'void', 'war', 'wind', 'winter', 'witch', 'wolf', 'woman',
  'world', 'yesterday', 'composer', 'director', 'hunter', 'keeper', 'maker', 'mapper',
  'observer', 'painter', 'puppet', 'rider', 'runner', 'seeker', 'singer', 'sleeper',
  'speaker', 'traveler', 'wanderer', 'watcher', 'winner', 'writer', 'youth', 'zero',
  'heart', 'flower', 'garden', 'forest', 'ocean', 'river', 'storm', 'thunder', 'blaze',
  'ember', 'frost', 'flame', 'blade', 'crown', 'throne', 'castle', 'tower', 'gate', 'door',
  'stage', 'round', 'finale', 'final', 'season', 'tourney', 'cup', 'mom', 'dad', 'sister',
  'brother', 'magician', 'wizard', 'bunny', 'rabbit', 'neko', 'kitsune', 'oni', 'kami',
])

// 只剥离明确的模式/赛段/槽位前缀，绝不剥离谱师战队标签（如 [GB] / [Crz] / [TCD] / [LS] / [Lv.9001]）。
const NON_MAPPER_PREFIX_RE = /^((?:\[(?:4K|7K|5K|6K|8K|SV|LN|RC|HB|TB|NSV|NM|HD|HR|DT|FM|EX|Stage\s*\d+|RO\d+|QF|SF|GF|Quals?)\]\s*(?:[|:/-]+\s*)?|\((?:4K|7K|SV|LN|RC|HB|NSV)\)\s*(?:[|:/-]+\s*)?|(?:4K|7K)\s+(?:[|:/-]+\s*)?|(?:Stage\s*\d+|RO\d+|QF|SF|GF|Quals?)\s*[:：-]\s*|(?:RC|LN|HB|SV|TB|EX|FM|NM|HD|HR|DT)\d+\s+)*)(.*)$/i

const LEADING_NON_PERSON_WORD_RE = /^(?:the|a|an|my|your|our|his|her|this|that|no|by|in|on|at|of|for|to|from|with|without|into|upon|under|over|trapped|getting|tell|when|where|if)\s+/i

const COLLAB_SPLIT_RE = /(\s+(?:vs\.?|&|x|×|and|w\/)\s+|\s*\/\s*|\s*,\s*)/i

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/^[\s\u00a0\u200b\ufeff]+|[\s\u00a0\u200b\ufeff]+$/g, '') : ''
}

/** 如果整串被一对最外层 `[...]` 包裹（如 `[[Crz]hinako1804's Arcadia]`），剥掉最外层方括号。 */
function unwrapOuterBrackets(text: string): string {
  if (!text.startsWith('[') || !text.endsWith(']')) return text
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '[') depth++
    else if (text[i] === ']') {
      depth--
      if (depth === 0) return i === text.length - 1 ? text.slice(1, -1).trim() : text
    }
  }
  return text
}

function normId(value: string): string {
  return value.toLowerCase().replace(/[\s_\-.[\](){}'’"`~,:;!?/\\|]+/g, '')
}

/** 将 `"Artist - Title [Version]"` 拆成 artist / title / version（兼容无难度名或嵌套方括号）。 */
export function parseMapNameParts(name: string | null | undefined): ParsedMapName {
  const raw = cleanText(name)
  if (!raw) return { artist: '', title: '', version: '' }

  let body = raw
  let version = ''
  if (raw.endsWith(']')) {
    let depth = 0
    let openAt = -1
    for (let i = raw.length - 1; i >= 0; i--) {
      const ch = raw[i]
      if (ch === ']') depth++
      else if (ch === '[') {
        depth--
        if (depth === 0) {
          openAt = i
          break
        }
      }
    }
    if (openAt > 0) {
      version = raw.slice(openAt + 1, -1).trim()
      body = raw.slice(0, openAt).trim()
    }
  }

  const sep = body.indexOf(' - ')
  if (sep > 0) {
    return {
      artist: body.slice(0, sep).trim(),
      title: body.slice(sep + 3).trim(),
      version,
    }
  }
  return { artist: '', title: body, version }
}

function isSelfOwner(owner: string, creator: string): boolean {
  const on = normId(owner)
  const cn = normId(creator)
  if (!on || !cn) return false
  if (on === cn) return true
  // 合谱（含 vs / & / x / / / and）不能判为单人 self
  if (/\b(?:vs\.?|&|x|×|and|w\/)\b|\//i.test(owner)) return false
  // 常见简称自指（如 0DZ0 ↔ DZ、[TCD]HaruOwO ↔ Haru、Popy ↔ Poppy）
  if (on.length >= 2 && cn.includes(on) && on.length / cn.length >= 0.35) return true
  if (cn.length >= 3 && on.includes(cn) && cn.length / on.length >= 0.5) return true
  // 单字错拼自指（如 Popy ↔ Poppy）
  if (Math.abs(on.length - cn.length) === 1 && on.length >= 4 && cn.length >= 4) {
    let i = 0
    let j = 0
    let diff = 0
    while (i < on.length && j < cn.length) {
      if (on[i] === cn[j]) { i++; j++ }
      else {
        diff++
        if (diff > 1) break
        if (on.length > cn.length) i++
        else j++
      }
    }
    if (diff <= 1) return true
  }
  return false
}

function isNonPersonOwner(owner: string): boolean {
  const trimmed = owner.trim()
  if (!trimmed) return true
  // 括号开头且未闭合（如 `(Let's Go!)` 截出来的 `(Let`）→ 不是谱师名
  if (/^[({]/.test(trimmed)) return true
  if (/[?!:;"“”‘’]/.test(trimmed)) return true

  const low = trimmed.toLowerCase()
  const words = low.split(/[\s,]+/).filter(Boolean)
  if (words.length === 0) return true
  const lastWord = words[words.length - 1]
  if (CONTRACTION_TAILS.has(lastWord)) return true
  if (LEADING_NON_PERSON_WORD_RE.test(low)) return true
  if (words.length >= 4 && !/\b(?:vs\.?|&|x|×|and|w\/)\b/i.test(low) && !low.includes(',')) return true
  if (NON_PERSON_OWNERS.has(low)) return true
  return false
}

/**
 * 从难度名开头提取所有格谱师（如 `myst's "Barrage of LN" (edit)` → `myst` + `"Barrage of LN" (edit)`）。
 * 无法安全判定为他人所有格时返回 null。
 */
export function extractPossessiveMapper(
  version: string | null | undefined,
  creator?: string | null,
): PossessiveExtraction | null {
  const raw = cleanText(version)
  if (!raw) return null

  const unwrapped = unwrapOuterBrackets(raw)
  const pm = unwrapped.match(NON_MAPPER_PREFIX_RE)
  const prefix = pm ? pm[1] : ''
  const rest = cleanText(pm ? pm[2] : unwrapped)

  // 双所有格合谱（如 `Imperial's Homura vs. Pat's Madoka`）：归为合谱 `Imperial vs. Pat`，保留原难度名不截断
  const dualMatch = rest.match(/^([^'’\s][^'’]{0,24}?)['’]s\s+.+?\s+(vs\.?|&|x|×)\s+([^'’\s][^'’]{0,24}?)['’]s\s+.+$/i)
  if (dualMatch) {
    const a = dualMatch[1].trim()
    const sep = dualMatch[2].trim()
    const b = dualMatch[3].trim()
    if (!isNonPersonOwner(a) && !isNonPersonOwner(b)) {
      return {
        owner: `${a} ${sep} ${b}`,
        cleanVersion: raw,
        isSelf: false,
        isDualCollab: true,
      }
    }
  }

  let owner = ''
  let tail = ''
  const m = rest.match(/^([^'’]{2,45}?)['’]s(?:\s+|$)(.*)$/)
  if (m) {
    owner = m[1].trim()
    tail = m[2].trim()
  } else {
    const m2 = rest.match(/^([A-Za-z0-9_\-[\]\u4e00-\u9fff][A-Za-z0-9_\-[\]\s\u4e00-\u9fff]{1,36}?s)['’]\s+(.+)$/)
    if (m2) {
      owner = m2[1].trim()
      tail = m2[2].trim()
    }
  }

  if (!owner || !tail) return null
  if (isNonPersonOwner(owner)) return null

  const rawCreator = cleanText(creator)
  const self = rawCreator ? isSelfOwner(owner, rawCreator) : false
  return {
    owner: self ? rawCreator : owner,
    cleanVersion: self ? raw : (prefix + tail).trim(),
    isSelf: self,
    isDualCollab: false,
  }
}

interface NormalizedRenames {
  toCanonical: Map<string, string>
  aliasesByCanonical: Map<string, Set<string>>
}

function buildRenameLookup(renames: Record<string, string> | undefined): NormalizedRenames {
  const toCanonical = new Map<string, string>()
  const aliasesByCanonical = new Map<string, Set<string>>()
  if (!renames) return { toCanonical, aliasesByCanonical }
  for (const [oldName, newName] of Object.entries(renames)) {
    const oldClean = cleanText(oldName)
    const newClean = cleanText(newName)
    if (!oldClean || !newClean) continue
    toCanonical.set(oldClean.toLowerCase(), newClean)
    const canonKey = newClean.toLowerCase()
    let set = aliasesByCanonical.get(canonKey)
    if (!set) {
      set = new Set<string>()
      aliasesByCanonical.set(canonKey, set)
    }
    set.add(oldClean)
    set.add(newClean)
  }
  return { toCanonical, aliasesByCanonical }
}

/**
 * 将单个谱师名或合谱名（如 `OldA vs. OldB`）按 `renames` 替换为最新署名，
 * 并返回所有关联的历史/当前别名用于搜索和 Tags。
 */
export function applyMapperRenames(
  mapper: string,
  renames?: Record<string, string>,
): { canonical: string; aliases: string[] } {
  const raw = cleanText(mapper)
  if (!raw) return { canonical: '', aliases: [] }
  const { toCanonical, aliasesByCanonical } = buildRenameLookup(renames)
  const aliases = new Set<string>([raw])

  const collectAliases = (name: string) => {
    const clean = cleanText(name)
    if (!clean) return
    aliases.add(clean)
    const mapped = toCanonical.get(clean.toLowerCase())
    if (mapped) aliases.add(mapped)
    const canonKey = (mapped || clean).toLowerCase()
    const known = aliasesByCanonical.get(canonKey)
    if (known) for (const a of known) aliases.add(a)
  }

  // 先查整串精确命中（支持给特定合谱整体指定署名）
  const whole = toCanonical.get(raw.toLowerCase())
  if (whole) {
    collectAliases(raw)
    collectAliases(whole)
    return { canonical: whole, aliases: [...aliases] }
  }

  // 再对合谱里的每位成员逐个做改名映射
  const parts = raw.split(COLLAB_SPLIT_RE)
  if (parts.length > 1) {
    const mappedParts = parts.map((part, idx) => {
      if (idx % 2 === 1) return part // 分隔符原样保留
      const member = part.trim()
      if (!member) return part
      const renamed = toCanonical.get(member.toLowerCase())
      collectAliases(member)
      if (renamed) {
        collectAliases(renamed)
        return part.replace(member, renamed)
      }
      return part
    })
    const canonical = mappedParts.join('').trim()
    aliases.add(canonical)
    return { canonical, aliases: [...aliases] }
  }

  collectAliases(raw)
  return { canonical: raw, aliases: [...aliases] }
}

function candidateKeysOf(input: ResolveMapperInput): string[] {
  const keys: string[] = []
  if (input.slotKey) keys.push(input.slotKey)
  if (input.beatmapId && Number.isInteger(input.beatmapId) && input.beatmapId > 1) {
    keys.push(`beatmapId:${input.beatmapId}`)
  }
  if (input.contentKey) keys.push(`contentKey:${input.contentKey}`)
  const v = cleanText(input.version)
  if (v) keys.push(`version:${v}`)
  return keys
}

/**
 * 综合三层规则（显式覆盖 → 难度名 `xxx's` 提取 → 原始 creator）+ 改名表，
 * 算出单张谱面的最终实际谱师、合包用清理后难度名与全部可检索别名。
 */
export function resolveMapperCredit(
  input: ResolveMapperInput,
  credits: MapperCreditsConfig = EMPTY_MAPPER_CREDITS,
): ResolvedMapperCredit {
  const rawCreator = cleanText(input.creator)
  const rawVersion = cleanText(input.version)
  const explicitOverride = cleanText(input.mapperOverride)
  const keys = candidateKeysOf(input)
  const searchSet = new Set<string>()
  const addSearch = (name: string) => {
    const c = cleanText(name)
    if (c) searchSet.add(c)
  }

  if (rawCreator) addSearch(rawCreator)

  // 1. 显式覆盖：map.mapper 优先于 data/mapper-credits.json mapOverrides
  let override = explicitOverride
  if (!override && credits.mapOverrides) {
    for (const k of keys) {
      const hit = cleanText(credits.mapOverrides[k])
      if (hit) {
        override = hit
        break
      }
    }
  }

  if (override) {
    const renamed = applyMapperRenames(override, credits.renames)
    for (const a of renamed.aliases) addSearch(a)
    // 如果显式覆盖本身就是从 xxx's 来的重传，且清理后难度名仍合理，也尝试去掉开头冗余的 xxx's
    const ext = extractPossessiveMapper(rawVersion, rawCreator)
    const cleanVersion = ext && !ext.isSelf && !ext.isDualCollab ? ext.cleanVersion : rawVersion
    return {
      mapper: renamed.canonical,
      cleanVersion,
      source: 'override',
      searchNames: [...searchSet],
    }
  }

  // 2. keepCreator 白名单：明确保留原 Creator，不做 xxx's 提取
  const keepSet = new Set((credits.keepCreator || []).map((k) => k.trim()))
  const forceKeepCreator = keys.some((k) => keepSet.has(k))

  // 3. 自动从难度名提取 `[xxxxxx's 实际难度名]`
  if (!forceKeepCreator) {
    const ext = extractPossessiveMapper(rawVersion, rawCreator)
    if (ext && !ext.isSelf) {
      const renamed = applyMapperRenames(ext.owner, credits.renames)
      for (const a of renamed.aliases) addSearch(a)
      return {
        mapper: renamed.canonical,
        cleanVersion: ext.cleanVersion,
        source: 'extracted',
        searchNames: [...searchSet],
      }
    }
  }

  // 4. 回退到原始 Creator + 改名表
  if (rawCreator) {
    const renamed = applyMapperRenames(rawCreator, credits.renames)
    for (const a of renamed.aliases) addSearch(a)
    return {
      mapper: renamed.canonical,
      cleanVersion: rawVersion,
      source: 'creator',
      searchNames: [...searchSet],
    }
  }

  return {
    mapper: '',
    cleanVersion: rawVersion,
    source: 'none',
    searchNames: [],
  }
}

/**
 * 构造写入合包 `.osu` 的 `Tags:` 字符串：包含真实曲师（含 Unicode）、
 * 原曲名 Unicode、最新实际谱师及全部历史别名，让玩家在 osu! stable / lazer 内直接搜到。
 */
export function buildPackTags(input: {
  artist?: string | null
  artistUnicode?: string | null
  title?: string | null
  titleUnicode?: string | null
  mapper?: string | null
  searchNames?: readonly string[]
}): string {
  const seen = new Set<string>()
  const tokens: string[] = []
  const push = (value: string | null | undefined) => {
    const cleaned = cleanText(value).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (!cleaned) return
    const key = cleaned.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    tokens.push(cleaned)
  }

  push(input.artist)
  push(input.artistUnicode)
  push(input.title)
  push(input.titleUnicode)
  push(input.mapper)
  for (const name of input.searchNames || []) push(name)

  return tokens.join(' ')
}
