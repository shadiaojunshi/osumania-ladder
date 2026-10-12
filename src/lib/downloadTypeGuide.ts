// 下载页的**键型说明**文案 —— 唯一来源。
//
// 为什么单独一个文件（而不是塞进 messages.zh.ts / messages.en.ts）：
// 这张表是**结构化**的（键型 → { 展示名, 一句话, 完整解释 }），下载页要按大类成组渲染、
// 还要在单个包卡片上按 realType 取那一句话。塞进那两个大字符串表只能落成一条巨型
// `key: 'RC\nSS ...'` 文本，页面就得自己切字符串、切错了还没人拦得住。
//
// 为什么**不**列全部 43 个 realType（`realTypeCatalog.ts` 里那些）：
// 只列**真的会出现在下载栏**的键型。合包是按 realType 归类的，而 SATC / LNWL / IN /
// OLN / ORC / HB5 / PDSV / PDRC / PDLN / PDHB / PDEX 这些没有自己的包 ——
// 它们的谱面被 `packRouting` 并进了别的包（见 data/packs-manifest.json 的 `packRouting`，
// 例：LNWL → DE/JW、SATC → SA、PDSV → SVMX）。给没有下载框的键型写说明，
// 页面上一辈子不会显示，改起来还要先猜"这键型到底有没有包"。
//
// 与 `data/packs-manifest.json` 的一致性由 `scripts/download-type-guide.test.mjs` 锁住：
// 清单里出现过的 realType 必须有条目，反之不准有多余条目。新增键型或重排大类时，
// 该测试会直接红给你看，而不是让下载页悄悄少一行说明。
//
// `full` 是卡片展开后 / 顶部图鉴里显示的详细版；`brief` 是卡片标题下那一行小字。
// 两者都保留原作者（站长）附件里的原意，brief 只做**压缩**：删掉不影响判读的修饰，
// 绝不改判定标准。附件里 SV 一段作者自己注明"可能部分或完全错误"，这里照原意保留。

// `.ts` 后缀是必须的：这个模块会被 `scripts/download-type-guide.test.mjs` 用
// `node --test --experimental-strip-types` 直接导入，Node 的 ESM 解析器不会自动补后缀
// （与 `ladderScope.ts`、`packAs.ts` 同一约定 —— 值导入带后缀，`import type` 可省）。
import { REAL_TYPES, type MapCategory } from './realTypeCatalog.ts'

export interface TypeGuideEntry {
  /** 中文一句话（卡片标题下那一行）。 */
  brief: string
  /** 中文完整解释（图鉴 / 展开后）。 */
  full: string
  briefEn: string
  fullEn: string
}

/**
 * 顺序 = 下载页大类的顺序，也 = 各大类内部键型的展示顺序。
 * 键名（如 `SS`）必须与 `data/packs-manifest.json` 的 `realType` 完全一致。
 * `catKey` 指向 messages.*.ts 里已有的下载页文案，避免再造一套大类名。
 */
export const DOWNLOAD_TYPE_GUIDE: Record<string, TypeGuideEntry> = {
  // ---------------- RC ----------------
  SS: {
    brief: '单乱、子弹乱、大乱为主，考验稳定性。',
    full: '以单乱、子弹乱、大乱为主的键型，考验稳定性。',
    briefEn: 'Single, bullet and large jacks mixed; a consistency test.',
    fullEn: 'Built on single, bullet and large jacks; tests consistency.',
  },
  JS: {
    brief: '双押切或三押切为主，偏爆发与切速而非耐力。',
    full: '以双押切或三押切为主的切换键型，通常更考验爆发与切速而非耐力。',
    briefEn: 'Two- or three-chord switches; burst and switch speed over stamina.',
    fullEn:
      'A switching pattern built on two- or three-chord switches; usually tests burst and switch speed rather than stamina.',
  },
  SA: {
    brief: '切换为主、休息少或无，考验耐力与稳定。',
    full: '以切换键型为主，偶在切换之间掺杂乱或子弹等键型。休息段少或无，考验耐力与稳定性。',
    briefEn: 'Endless switching with little or no rest; stamina and consistency.',
    fullEn:
      'Mainly switching patterns, occasionally mixing jacks or bullets between switches. Few or no breaks; tests stamina and consistency.',
  },
  CJ: {
    brief: '以常规段位叠键为主。',
    full: '以常规段位叠键为主的键型。',
    briefEn: 'Conventional chordjacks throughout.',
    fullEn: 'Built on conventional chordjacks.',
  },
  SJ: {
    brief: '多为小叠，考验叠速与切指能力。',
    full: '多为小叠，考验叠速和切指能力。',
    briefEn: 'Mostly short jacks; tests jack speed and finger switching.',
    fullEn: 'Mostly short jacks; tests jack speed and the ability to switch fingers.',
  },
  FCJ: {
    brief: '较卡手的叠键，需要更好的手指控制才能全连。',
    full: '比较卡手的叠键，需要更佳的手指控制能力才能保证全连。',
    briefEn: 'Awkward jacks; needs better finger control to stay unbroken.',
    fullEn: 'Rather awkward jacks; holding a full combo needs better finger control.',
  },
  MX: {
    brief: '多种键型混合但不特别混乱：碎切、叠切、叠乱混杂。',
    full: '注重不同键型的混合但不特别混乱的谱面，碎切、叠切混杂，叠乱混杂均在此中。',
    briefEn: 'Mixed pattern types without real chaos: broken switches, jack switches, jack-scatter.',
    fullEn:
      'Mixes different pattern types without being especially chaotic — broken switches, jack switches and jack-scatter all belong here.',
  },
  DP: {
    brief: '以模糊踩音为主，主要包括人声 Dump。',
    full: '以模糊踩音为主的键型，主要包括人声 Dump。',
    briefEn: 'Blurred note placement, mainly vocal dumps.',
    fullEn: 'Built on blurred note placement; mainly vocal dumps.',
  },
  ADP: {
    brief: '以精确 dump 式踩音为主，并非指要抓准。',
    full: '并非指需要抓准的键型。以精确 dump 式踩音为主，以 terminal 11 作曲的谱面最常见。',
    briefEn: 'Precise dump-style placement — not a pattern that demands accuracy.',
    fullEn:
      'Not a pattern that asks for accuracy. Built on precise dump-style placement; most common in maps composed by terminal 11.',
  },
  STC: {
    brief: '优先分类。乱键为主但不完全为乱键，多在 vocal dump 以多级乱出现。',
    full: '优先分类。以乱键为主但不完全为乱键的谱面，最经常在 vocal dump 以多级乱键型出现。',
    briefEn: 'Priority class. Mostly, but not purely, random — often multi-level jacks in vocal dumps.',
    fullEn:
      'Priority class. Random-note maps that are not purely random; most often appears as multi-level jacks inside vocal dumps.',
  },
  MTC: {
    brief: '优先分类。以子弹为难点的 tech。',
    full: '优先分类。以子弹为难点的 tech。',
    briefEn: 'Priority class. Tech whose difficulty comes from bullets.',
    fullEn: 'Priority class. Tech where bullets are the difficulty.',
  },
  JTC: {
    brief: '以非大量子弹的叠键为主或难点，有较多叠键与锚但不被标准叠键主导。',
    full: '以非大量子弹叠键为主或难点的 tech，充斥较大量叠键与锚，但并非完全以标准叠键主导。',
    briefEn: 'Jacks and anchors carry it, without being standard chordjack-led.',
    fullEn:
      'Tech where jacks other than large bullet runs are the focus or difficulty; plenty of jacks and anchors, but not fully led by standard chordjacks.',
  },
  WTC: {
    brief: '最优先分类。涵盖所有极端卡手 / 爆发等非常规或极难谱面。',
    full: '最优先分类。基本包括了所有的极端卡手 / 爆发等非常规或极难谱面。',
    briefEn: 'Top priority. All extremely awkward, burst-heavy or otherwise extreme maps.',
    fullEn:
      'Top priority. Covers essentially every extremely awkward, burst-heavy or otherwise unusual and very hard map.',
  },
  TC: {
    brief: '不适用于上述 RC 键型的其余键型：乱排键、高难读谱、大量爆发。',
    full: '包括不适用于上述 RC 键型的所有键型。以混乱的排键、高难的读谱与大量的爆发著称。',
    briefEn: 'Everything else in RC: chaotic layouts, hard reading, heavy bursts.',
    fullEn:
      'Covers every pattern that does not fit the RC types above. Known for chaotic layouts, hard reading and heavy bursts.',
  },

  // ---------------- HB ----------------
  HB1: {
    brief: 'BPM 较高，米面切换的流式切为主，乱键爆发最常见。',
    full: 'BPM 较高。以米面切换的流式切为主，常有乱键或叠键爆发，乱键爆发最常见。',
    briefEn: 'High BPM flowing rice/LN switches; random-note bursts are the most common burst.',
    fullEn:
      'Higher BPM. Mainly flowing rice-to-LN switches, often with random-note or jack bursts; random-note bursts are the most common.',
  },
  HB2: {
    brief: '以盾叠为主的叠式 Hybrid，较为卡手。',
    full: '以盾叠为主的叠式 Hybrid，较为卡手。',
    briefEn: 'Jack-style hybrid built on shield chords; fairly awkward.',
    fullEn: 'A jack-style hybrid built on shield chords; fairly awkward.',
  },
  HB3: {
    brief: '爆发米接面盾或较抽象的 Hybrid 排列为主，最为卡手。',
    full: '以爆发米接面盾或相对抽象的 Hybrid 排列为主的键型，最为卡手。',
    briefEn: 'Burst rice into shield chords or abstract hybrid layouts; the most awkward.',
    fullEn:
      'Built on burst rice into shield chords or relatively abstract hybrid layouts; the most awkward of all.',
  },
  HB4: {
    brief: '不同 HB 键型的混合，或不属于其他 HB 键型的其他键型。',
    full: '不同 HB 键型的混合，或不属于别的 HB 键型的其他键型。',
    briefEn: 'A mix of hybrid types, or hybrids that fit none of the others.',
    fullEn: 'A mix of different hybrid types, or hybrids that belong to none of the others.',
  },
  MXHB: {
    brief: '不同于 Generic，更常见于一段米一段面的混合键型。',
    full: '不同于 Generic，更常见于一段米一段面的混合键型。',
    briefEn: 'Unlike Generic: rice sections and LN sections alternating.',
    fullEn: 'Unlike Generic: more often a rice section alternating with an LN section.',
  },
  MNTB: {
    brief: '时长大多较长，键型更全面，接近但非正式 TB。',
    full: '时长大多较长，键型更为全面，接近但非正式 TB 的 Hybrid 键型。',
    briefEn: 'Usually longer and broader; close to an official TB without being one.',
    fullEn:
      'Usually longer with more complete pattern coverage; a hybrid close to, but not, an official TB.',
  },
  RCmainHB: {
    brief: '以米键型为主的 HB，多见于 2 HB slot 的较早比赛与较简单图池。',
    full: '以米键型为主的 HB 谱面，常出现在只有 2 HB slot、较早年份比赛和相对简单的图池中。',
    briefEn: 'Hybrid led by rice; typical of older 2-HB-slot tournaments and easier pools.',
    fullEn:
      'Hybrid maps led by rice patterns; common in tournaments with only 2 HB slots, in earlier years and in relatively simple pools.',
  },
  LNmainHB: {
    brief: '以面键型为主的 HB，多见于 2 HB slot 的较早比赛与较简单图池。',
    full: '以面键型为主的 HB 谱面，常出现在只有 2 HB slot、较早年份比赛和相对简单的图池中。',
    briefEn: 'Hybrid led by LN; typical of older 2-HB-slot tournaments and easier pools.',
    fullEn:
      'Hybrid maps led by LN patterns; common in tournaments with only 2 HB slots, in earlier years and in relatively simple pools.',
  },

  // ---------------- LN ----------------
  RE: {
    brief: '以低速放手为难点，BPM 一般较低。',
    full: '以低速放手为难点的 LN 谱面，非常考验对稀疏但不整齐面尾松手时机的掌控。BPM 一般较低。',
    briefEn: 'Low-speed releases; BPM is usually low.',
    fullEn:
      'LN maps where low-speed releases are the difficulty; heavily tests control over when to let go of sparse but uneven LN tails. BPM is usually low.',
  },
  CO: {
    brief: '以协调或放手为难点，BPM 介于 Release 与 Timinghell 之间',
    full: '以协调或放手为难点的 LN 谱面，BPM 介于 Release 与 Timinghell 之间。考验能否按住面条，同时考验对面尾的判定能力。',
    briefEn: 'Coordination or releases; BPM sits between Release and Timinghell.',
    fullEn:
      'LN maps where coordination or releases are the difficulty; BPM sits between Release and Timinghell. Tests holding notes while judging LN tails.',
  },
  TE: {
    brief: '复杂难抓准的协调键型，BPM 通常高于 250，叠与锚比前两种更多。',
    full: '复杂难以抓准的协调键型。BPM 通常高于 250。极端考验面条抓判定与体力，单手双手叠或锚键比前两种协调键型更多。',
    briefEn: 'Complex, hard-to-time coordination; BPM usually above 250, with more jacks and anchors.',
    fullEn:
      'Complex coordination that is hard to time precisely. BPM is usually above 250. Extremely demanding on LN timing and stamina, with more one- and two-hand jacks or anchors than the two coordination types above.',
  },
  DE: {
    brief: '以密度为难点，LN 切换在其中最常见。',
    full: '以密度为难点的 LN 键型。LN 切换在其中最为常见。',
    briefEn: 'Density is the difficulty; LN switches are the most common texture.',
    fullEn: 'An LN type where density is the difficulty. LN switches are the most common texture in it.',
  },
  JW: {
    brief: '优先分类。以面叠或面盾为主或难点。',
    full: '优先分类。以面叠或面盾为主或难点的 LN 键型。',
    briefEn: 'Priority class. LN chords or shields are the focus or difficulty.',
    fullEn: 'Priority class. An LN type where LN chords or shields are the focus or difficulty.',
  },
  SW: {
    brief: '优先分类。以单乱或大乱的反键为主或难点，也可含大量 LN Dump。',
    full: '优先分类。以单乱或大乱的反键为主或难点的 LN 键型，也可以包括以大量 LN Dump 为难点的 LN 键型。',
    briefEn: 'Priority class. Inverse single/large jacks, or heavy LN dumps.',
    fullEn:
      'Priority class. LN maps where inverse single or large jacks are the focus or difficulty; also includes maps whose difficulty is heavy LN dumps.',
  },
  LNMX: {
    brief: '各种其他键型的组合而非混乱组合，目前包括大量 Wildcard。',
    full: '各种其他键型的组合而非混乱组合，相比下述两种键型更不考验读谱与放手能力。目前包括大量 Wildcard。',
    briefEn: 'Combinations of other types rather than chaos; currently holds many Wildcards.',
    fullEn:
      'Combinations of other pattern types rather than chaotic ones; less demanding on reading and release than the two types below. Currently contains many Wildcards.',
  },
  LNWC: {
    brief: '比 LN Mixed 更混乱自由，仍比 LN tech 整齐，常见于 LN3。',
    full: '相比于 LN Mixed 更为混乱与自由，但仍然比 LN tech 要整齐得多。常见于 3 LN slot 中的 LN3。',
    briefEn: 'Freer and messier than LN Mixed, still far tidier than LN tech; common as LN3.',
    fullEn:
      'More chaotic and freer than LN Mixed, but still far tidier than LN tech. Common in LN3 of a 3-LN-slot pool.',
  },
  LNTC: {
    brief: '以面头面尾非常不整齐著称，包含一些创新性 LN 谱面。',
    full: '以面头面尾的非常不整齐著称。谱面更混乱，且不像 Timinghell 有明显的协调叠键主导，也包括一些创新性的 LN 谱面。',
    briefEn: 'Very uneven LN heads and tails, including inventive LN maps.',
    fullEn:
      'Known for very uneven LN heads and tails. The maps are more chaotic and, unlike Timinghell, have no clear coordination-jack lead; also covers some inventive LN maps.',
  },

  // ---------------- SV ----------------
  SV1: {
    brief: '存在藏键，常带有记忆要素，常见于 MWC SV1。',
    full: '存在藏键，常带有记忆要素，常见于 MWC SV1。',
    briefEn: 'Hidden notes and memorisation; common in MWC SV1.',
    fullEn: 'Contains hidden notes and often memorisation; common in MWC SV1.',
  },
  SV2: {
    brief: '以节奏为难点，常带有欺骗要素，常见于 MWC SV2。',
    full: '以节奏为难点的 SV，常带有欺骗要素，常见于 MWC SV2。',
    briefEn: 'Rhythm is the difficulty and often misleads; common in MWC SV2.',
    fullEn: 'An SV where rhythm is the difficulty, often with deceptive elements; common in MWC SV2.',
  },
  SI: {
    brief: '以直读为主，不考验记忆，但更考验读谱与抓准。',
    full: '以直读为主的变速谱面，不考验记忆能力，但一般更考验选手的读谱和抓准能力。',
    briefEn: 'Straight-read SV: no memorisation, but harder reading and timing.',
    fullEn:
      'A sightread-focused SV map; does not test memory, but generally tests reading and timing harder.',
  },
  ME: {
    brief: '以记忆要素为难点。',
    full: '以记忆要素为难点的 SV 键型。',
    briefEn: 'Memorisation is the difficulty.',
    fullEn: 'An SV type where memorisation is the difficulty.',
  },
  SVMX: {
    brief: '顾名思义，什么都有一些。',
    full: '顾名思义，什么都有一些。',
    briefEn: 'A bit of everything, as the name says.',
    fullEn: 'A bit of everything, as the name says.',
  },
  GM: {
    brief: '以欺骗要素为主或难点，常误导初见或练习不足的玩家低判或 Miss。',
    full: '以欺骗要素为主或难点的键型，通常会错误诱导初见或练习不足的玩家使其低判或 Miss。',
    briefEn: 'Deception is the difficulty; misleads first-tries into bad judgements or misses.',
    fullEn:
      'A type where deception is the focus or difficulty; it usually misleads first-tries or under-practised players into bad judgements or misses.',
  },

  // ---------------- 其他 ----------------
  TB: {
    brief: '赛点同时触发时启用，时长一般超 5 分钟，难度高于图池平均。',
    full: '当比赛双方同时达到赛点时会启用的谱面。时长一般大于 5 分钟，难度一般大于其所在的图池平均难度。非常考验准度、耐力和稳定性。',
    briefEn: 'Played at match point; usually over 5 minutes and above the pool average.',
    fullEn:
      'The map played when both sides reach match point. Usually longer than 5 minutes and harder than the pool average. Heavily tests accuracy, stamina and consistency.',
  },
}

/** 图鉴分组。顺序 = 下载页大类的顺序；`catKey` 复用下载页已有的大类文案。 */
export const DOWNLOAD_TYPE_GUIDE_GROUPS: { catKey: string; keys: string[] }[] = [
  {
    catKey: 'download.cat.rice',
    keys: ['SS', 'JS', 'SA', 'CJ', 'SJ', 'FCJ', 'MX', 'DP', 'ADP', 'STC', 'MTC', 'JTC', 'WTC', 'TC'],
  },
  {
    catKey: 'download.cat.hb',
    keys: ['HB1', 'HB2', 'HB3', 'HB4', 'MXHB', 'MNTB', 'RCmainHB', 'LNmainHB'],
  },
  { catKey: 'download.cat.ln', keys: ['RE', 'CO', 'TE', 'DE', 'JW', 'SW', 'LNMX', 'LNWC', 'LNTC'] },
  { catKey: 'download.cat.sv', keys: ['SV1', 'SV2', 'SI', 'ME', 'SVMX', 'GM'] },
  { catKey: 'download.cat.other', keys: ['TB'] },
]

/**
 * realType → 展示名。**不**在文案表里重抄一遍英文名，改从 `realTypeCatalog.ts` 取，
 * 那边改名（例如 `HB5 Old-school` 调整）这里自动跟上，不会两处漂移。
 */
const TYPE_NAMES: Record<string, string> = Object.fromEntries(
  (Object.keys(REAL_TYPES) as MapCategory[]).flatMap((category) =>
    REAL_TYPES[category].map((option) => [
      option.id,
      // `'Inverse (IN)'` → `'Inverse'`：括号前的才是名字，规则同 `src/lib/packAs.ts`。
      option.name.replace(/\s*\([^()]*\)\s*$/, '').trim(),
    ]),
  ),
)

export function typeGuideName(realType: string): string {
  return TYPE_NAMES[realType] ?? realType
}

/** 按语言取卡片标题下的那一句话；没有该键型时返回 `undefined`，由调用方决定不渲染。 */
export function typeGuideBrief(lang: 'zh' | 'en', realType: string): string | undefined {
  const entry = DOWNLOAD_TYPE_GUIDE[realType]
  if (!entry) return undefined
  return lang === 'en' ? entry.briefEn : entry.brief
}

/** 按语言取完整解释（图鉴里显示）。 */
export function typeGuideFull(lang: 'zh' | 'en', realType: string): string | undefined {
  const entry = DOWNLOAD_TYPE_GUIDE[realType]
  if (!entry) return undefined
  return lang === 'en' ? entry.fullEn : entry.full
}
