// 实际谱师解析、改名统一与合包 Tags 构造的 CJS 镜像实现（供 scripts/generate-pack.js 使用）。
//
// ⚠️ 与 `src/lib/mapperCredits.ts` 严格同步，两份由 `scripts/mapper-credits.test.mjs` 交叉锁死。

const fs = require('fs')
const path = require('path')

const EMPTY_MAPPER_CREDITS = {
  renames: {},
  keepCreator: [],
  mapOverrides: {},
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

const NON_MAPPER_PREFIX_RE = /^((?:\[(?:4K|7K|5K|6K|8K|SV|LN|RC|HB|TB|NSV|NM|HD|HR|DT|FM|EX|Stage\s*\d+|RO\d+|QF|SF|GF|Quals?)\]\s*(?:[|:/-]+\s*)?|\((?:4K|7K|SV|LN|RC|HB|NSV)\)\s*(?:[|:/-]+\s*)?|(?:4K|7K)\s+(?:[|:/-]+\s*)?|(?:Stage\s*\d+|RO\d+|QF|SF|GF|Quals?)\s*[:：-]\s*|(?:RC|LN|HB|SV|TB|EX|FM|NM|HD|HR|DT)\d+\s+)*)(.*)$/i

const LEADING_NON_PERSON_WORD_RE = /^(?:the|a|an|my|your|our|his|her|this|that|no|by|in|on|at|of|for|to|from|with|without|into|upon|under|over|trapped|getting|tell|when|where|if)\s+/i

const COLLAB_SPLIT_RE = /(\s+(?:vs\.?|&|x|×|and|w\/)\s+|\s*\/\s*|\s*,\s*)/i

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/^[\s\u00a0\u200b\ufeff]+|[\s\u00a0\u200b\ufeff]+$/g, '') : ''
}

function unwrapOuterBrackets(text) {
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

function normId(value) {
  return value.toLowerCase().replace(/[\s_\-.[\](){}'’"`~,:;!?/\\|]+/g, '')
}

function parseMapNameParts(name) {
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

function isSelfOwner(owner, creator) {
  const on = normId(owner)
  const cn = normId(creator)
  if (!on || !cn) return false
  if (on === cn) return true
  if (/\b(?:vs\.?|&|x|×|and|w\/)\b|\//i.test(owner)) return false
  if (on.length >= 2 && cn.includes(on) && on.length / cn.length >= 0.35) return true
  if (cn.length >= 3 && on.includes(cn) && cn.length / on.length >= 0.5) return true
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

function isNonPersonOwner(owner) {
  const trimmed = owner.trim()
  if (!trimmed) return true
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

function extractPossessiveMapper(version, creator) {
  const raw = cleanText(version)
  if (!raw) return null

  const unwrapped = unwrapOuterBrackets(raw)
  const pm = unwrapped.match(NON_MAPPER_PREFIX_RE)
  const prefix = pm ? pm[1] : ''
  const rest = cleanText(pm ? pm[2] : unwrapped)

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

function buildRenameLookup(renames) {
  const toCanonical = new Map()
  const aliasesByCanonical = new Map()
  if (!renames) return { toCanonical, aliasesByCanonical }
  for (const [oldName, newName] of Object.entries(renames)) {
    const oldClean = cleanText(oldName)
    const newClean = cleanText(newName)
    if (!oldClean || !newClean) continue
    toCanonical.set(oldClean.toLowerCase(), newClean)
    const canonKey = newClean.toLowerCase()
    let set = aliasesByCanonical.get(canonKey)
    if (!set) {
      set = new Set()
      aliasesByCanonical.set(canonKey, set)
    }
    set.add(oldClean)
    set.add(newClean)
  }
  return { toCanonical, aliasesByCanonical }
}

function applyMapperRenames(mapper, renames) {
  const raw = cleanText(mapper)
  if (!raw) return { canonical: '', aliases: [] }
  const { toCanonical, aliasesByCanonical } = buildRenameLookup(renames)
  const aliases = new Set([raw])

  const collectAliases = (name) => {
    const clean = cleanText(name)
    if (!clean) return
    aliases.add(clean)
    const mapped = toCanonical.get(clean.toLowerCase())
    if (mapped) aliases.add(mapped)
    const canonKey = (mapped || clean).toLowerCase()
    const known = aliasesByCanonical.get(canonKey)
    if (known) for (const a of known) aliases.add(a)
  }

  const whole = toCanonical.get(raw.toLowerCase())
  if (whole) {
    collectAliases(raw)
    collectAliases(whole)
    return { canonical: whole, aliases: [...aliases] }
  }

  const parts = raw.split(COLLAB_SPLIT_RE)
  if (parts.length > 1) {
    const mappedParts = parts.map((part, idx) => {
      if (idx % 2 === 1) return part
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

function candidateKeysOf(input) {
  const keys = []
  if (input.slotKey) keys.push(input.slotKey)
  if (input.beatmapId && Number.isInteger(input.beatmapId) && input.beatmapId > 1) {
    keys.push(`beatmapId:${input.beatmapId}`)
  }
  if (input.contentKey) keys.push(`contentKey:${input.contentKey}`)
  const v = cleanText(input.version)
  if (v) keys.push(`version:${v}`)
  return keys
}

function resolveMapperCredit(input, credits = EMPTY_MAPPER_CREDITS) {
  const rawCreator = cleanText(input.creator)
  const rawVersion = cleanText(input.version)
  const explicitOverride = cleanText(input.mapperOverride)
  const keys = candidateKeysOf(input)
  const searchSet = new Set()
  const addSearch = (name) => {
    const c = cleanText(name)
    if (c) searchSet.add(c)
  }

  if (rawCreator) addSearch(rawCreator)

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
    const ext = extractPossessiveMapper(rawVersion, rawCreator)
    const cleanVersion = ext && !ext.isSelf && !ext.isDualCollab ? ext.cleanVersion : rawVersion
    return {
      mapper: renamed.canonical,
      cleanVersion,
      source: 'override',
      searchNames: [...searchSet],
    }
  }

  const keepSet = new Set((credits.keepCreator || []).map((k) => k.trim()))
  const forceKeepCreator = keys.some((k) => keepSet.has(k))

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

function buildPackTags(input) {
  const seen = new Set()
  const tokens = []
  const push = (value) => {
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

function loadMapperCredits(filePath = path.join(__dirname, '..', 'data', 'mapper-credits.json')) {
  if (!fs.existsSync(filePath)) return EMPTY_MAPPER_CREDITS
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  return {
    renames: raw && typeof raw.renames === 'object' && raw.renames ? raw.renames : {},
    keepCreator: Array.isArray(raw && raw.keepCreator) ? raw.keepCreator : [],
    mapOverrides: raw && typeof raw.mapOverrides === 'object' && raw.mapOverrides ? raw.mapOverrides : {},
  }
}

module.exports = {
  EMPTY_MAPPER_CREDITS,
  parseMapNameParts,
  extractPossessiveMapper,
  applyMapperRenames,
  resolveMapperCredit,
  buildPackTags,
  loadMapperCredits,
}
