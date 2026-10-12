import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  DOWNLOAD_TYPE_GUIDE,
  DOWNLOAD_TYPE_GUIDE_GROUPS,
  typeGuideBrief,
  typeGuideFull,
  typeGuideName,
} from '../src/lib/downloadTypeGuide.ts'

// 下载页顶部「键型说明」图鉴 + 每个包卡片下那一行小字，文案都在 `downloadTypeGuide.ts`。
//
// 这个文件锁的是**"文案表与合包清单不许漂移"**，不是文案写得好不好：
//   · 合包是按 realType 归类的，`data/packs-manifest.json` 里出现过哪些 realType，
//     下载页上就会出现哪些包 —— 那些包必须有说明，否则卡片上会缺一行、图鉴里会缺一条；
//   · 反过来，表里多出来的条目一辈子不会显示。多一条少一条都是静默的，
//     只有把两边对着比才能发现。
//
// 另外锁住 SV 的展示名：`realTypeCatalog.ts` 里 SV1 叫 `Pattern`（不是 `SV1`），
// 图鉴显示的是这个短名。把名字抄一份到文案表里就会漂移，所以这里从目录反查。

const GUIDE_KEYS = Object.keys(DOWNLOAD_TYPE_GUIDE)

function manifestPacks() {
  const file = path.join(process.cwd(), 'data', 'packs-manifest.json')
  return JSON.parse(fs.readFileSync(file, 'utf8')).packs || []
}

test('合包清单里出现过的 realType 都有键型说明（不多不少）', () => {
  const manifestTypes = [...new Set(manifestPacks().map((pack) => pack.realType))].sort()
  assert.ok(manifestTypes.length >= 20, `合包清单应该有不少键型（实际 ${manifestTypes.length}）`)

  const missing = manifestTypes.filter((type) => !DOWNLOAD_TYPE_GUIDE[type])
  assert.deepEqual(
    missing,
    [],
    `这些键型在下载页有包、却没有说明文案：${missing.join(', ')}`,
  )

  // 反向：没有包却写了说明 —— 页面上永远不会显示，趁早删掉或补包。
  const unused = [...GUIDE_KEYS].filter((key) => !manifestTypes.includes(key)).sort()
  assert.deepEqual(unused, [], `这些键型没有自己的包、说明文案不会被显示：${unused.join(', ')}`)
})

test('图鉴分组覆盖全部键型，且每个键型只出现一次', () => {
  const grouped = DOWNLOAD_TYPE_GUIDE_GROUPS.flatMap((group) => group.keys)

  const duplicated = grouped.filter((key, index) => grouped.indexOf(key) !== index)
  assert.deepEqual(duplicated, [], `图鉴里重复出现的键型：${[...new Set(duplicated)].join(', ')}`)

  const notGrouped = [...GUIDE_KEYS].filter((key) => !grouped.includes(key)).sort()
  assert.deepEqual(notGrouped, [], `有说明文案但没进图鉴分组的键型：${notGrouped.join(', ')}`)

  const dangling = grouped.filter((key) => !DOWNLOAD_TYPE_GUIDE[key]).sort()
  assert.deepEqual(dangling, [], `图鉴里列了、但文案表里没有的键型：${dangling.join(', ')}`)

  // 每个分组都要有内容，空分组会在页面上渲染成一个点开是空白的按钮。
  for (const group of DOWNLOAD_TYPE_GUIDE_GROUPS) {
    assert.ok(group.keys.length > 0, `${group.catKey} 是空分组`)
    assert.match(group.catKey, /^download\.cat\./)
  }
})

test('每条说明都是非空的中英文：一句话和完整解释都不许留白', () => {
  for (const [key, entry] of Object.entries(DOWNLOAD_TYPE_GUIDE)) {
    for (const field of ['brief', 'full', 'briefEn', 'fullEn']) {
      const value = entry[field]
      assert.equal(typeof value, 'string', `${key}.${field} 必须是字符串`)
      assert.ok(value.trim().length > 0, `${key}.${field} 是空的`)
      assert.equal(value, value.trim(), `${key}.${field} 首尾不该有空白`)
    }
    // brief **不要求**比 full 短：有几条的原文本来就只有一句话（CJ / MTC / HB2 / SVMX …），
    // 为了凑"更短"去补 full 等于无中生有。真正要守的是**卡片那一行放得下** ——
    // 一行小字超过 40 字就会在窄屏折成三行，把卡片撑得高低不齐。
    assert.ok(entry.brief.length <= 40, `${key} 的 brief 太长（${entry.brief.length} 字），卡片上会折行`)
    assert.ok(entry.full.length >= entry.brief.length, `${key} 的 full 不该比 brief 还短`)
  }
})

test('取文案的接口按语言返回，未知键型返回 undefined（页面据此不渲染）', () => {
  assert.equal(typeGuideBrief('zh', 'SS'), DOWNLOAD_TYPE_GUIDE.SS.brief)
  assert.equal(typeGuideBrief('en', 'SS'), DOWNLOAD_TYPE_GUIDE.SS.briefEn)
  assert.equal(typeGuideFull('zh', 'TE'), DOWNLOAD_TYPE_GUIDE.TE.full)
  assert.equal(typeGuideFull('en', 'TE'), DOWNLOAD_TYPE_GUIDE.TE.fullEn)

  // 没有包的键型（例：SATC / LNWL / PDRC 都被 packRouting 并进了别的包）
  // 不该有文案，页面靠 `undefined` 决定不占位。
  assert.equal(typeGuideBrief('zh', 'SATC'), undefined)
  assert.equal(typeGuideFull('zh', 'PDRC'), undefined)
  assert.equal(typeGuideBrief('zh', ''), undefined)
})

test('展示名从 realTypeCatalog 反查，不在这张表里重抄', () => {
  // SV1 的官方短名是 `Pattern` 而不是 `SV1` —— 抄错 / 抄漏都会在这里红。
  assert.equal(typeGuideName('SV1'), 'Pattern')
  assert.equal(typeGuideName('HB2'), 'Mid-tempo/Jack/Shield')
  assert.equal(typeGuideName('LNWC'), 'LN Wildcard')
  assert.equal(typeGuideName('TB'), 'Tiebreaker')
  // 目录里没有的值原样返回，不抛错（下载页的 realType 来自 JSON，不能因为一个脏值崩掉整页）。
  assert.equal(typeGuideName('NOT-A-TYPE'), 'NOT-A-TYPE')
})
