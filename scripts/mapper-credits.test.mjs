import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

import * as tsCredits from '../src/lib/mapperCredits.ts'

const require = createRequire(import.meta.url)
const cjsCredits = require('./mapper-credits.js')

test('TS 与 CJS 两份 mapperCredits 镜像核心输出完全一致', () => {
  const credits = {
    renames: { myst: 'NewMyst', Archaic: 'ArchaicNew', OldSolo: 'NewSolo' },
    keepCreator: ['cup/r1/RC9'],
    mapOverrides: {
      'version:g--uis..-e\'s ..-.in..-s-a..-ne.-. (ed.it)': 'guise',
      'beatmapId:4635660': 'CrewK',
    },
  }
  const cases = [
    { creator: 'Lott', version: 'myst\'s "Barrage of LN" (edit)' },
    { creator: 'Lott', version: 'Salty Mermaid\'s \'Exploiting IQs\' (edit)' },
    { creator: 'Lott', version: 'Eclipse vs. Archaic\'s WORLD\'S END (edit) 1.05x' },
    { creator: 'Poity', version: 'g--uis..-e\'s ..-.in..-s-a..-ne.-. (ed.it)' },
    { creator: 'Various Mappers', version: 'NSV', beatmapId: 4635660 },
    { creator: 'OldSolo', version: 'Insane' },
    { creator: 'Host', version: 'Other\'s Diff', slotKey: 'cup/r1/RC9' },
    { creator: '0DZ0', version: 'DZ\'s 1000 Years of Pain 1.1x' },
  ]
  for (const input of cases) {
    assert.deepEqual(
      cjsCredits.resolveMapperCredit(input, credits),
      tsCredits.resolveMapperCredit(input, credits),
      `两份镜像在 ${JSON.stringify(input)} 上必须完全一致`,
    )
  }
})

test('parseMapNameParts 正确拆分曲师、曲名与嵌套方括号难度名', () => {
  assert.deepEqual(tsCredits.parseMapNameParts('Camellia - Alpha [Another]'), {
    artist: 'Camellia',
    title: 'Alpha',
    version: 'Another',
  })
  assert.deepEqual(tsCredits.parseMapNameParts('MisoilePunch - Makear [[GB]Reisen\'s Insane [1.1x]]'), {
    artist: 'MisoilePunch',
    title: 'Makear',
    version: '[GB]Reisen\'s Insane [1.1x]',
  })
  assert.deepEqual(tsCredits.parseMapNameParts('NoDashTitle'), {
    artist: '',
    title: 'NoDashTitle',
    version: '',
  })
})

test('extractPossessiveMapper 精准提取各类重传/GD/合谱，并保留战队标签、清理模式前缀', () => {
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('myst\'s "Barrage of LN" (edit)', 'Lott'),
    { owner: 'myst', cleanVersion: '"Barrage of LN" (edit)', isSelf: false, isDualCollab: false },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('Salty Mermaid\'s \'Exploiting IQs\' (edit)', 'Lott'),
    { owner: 'Salty Mermaid', cleanVersion: '\'Exploiting IQs\' (edit)', isSelf: false, isDualCollab: false },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('[GB]Reisen\'s Timing Paradise', 'chxu'),
    { owner: '[GB]Reisen', cleanVersion: 'Timing Paradise', isSelf: false, isDualCollab: false },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('[[Crz]hinako1804\'s Arcadia x1.1 (ASC edit)]', '[-Leon-]'),
    { owner: '[Crz]hinako1804', cleanVersion: 'Arcadia x1.1 (ASC edit)', isSelf: false, isDualCollab: false },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('4K | Pairo\'s Avanzado', ''),
    { owner: 'Pairo', cleanVersion: '4K | Avanzado', isSelf: false, isDualCollab: false },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('4K // RuleBlazing\'s Fountain of Youth', '_Yiiiii'),
    { owner: 'RuleBlazing', cleanVersion: '4K // Fountain of Youth', isSelf: false, isDualCollab: false },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('Eclipse vs. Archaic\'s WORLD\'S END (edit) 1.05x', 'Lott'),
    { owner: 'Eclipse vs. Archaic', cleanVersion: 'WORLD\'S END (edit) 1.05x', isSelf: false, isDualCollab: false },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('Imperial\'s Homura vs. Pat\'s Madoka', 'Paturages'),
    { owner: 'Imperial vs. Pat', cleanVersion: 'Imperial\'s Homura vs. Pat\'s Madoka', isSelf: false, isDualCollab: true },
  )
  assert.deepEqual(
    tsCredits.extractPossessiveMapper('Oceanus\' Smiling', 'OtherHost'),
    { owner: 'Oceanus', cleanVersion: 'Smiling', isSelf: false, isDualCollab: false },
  )
  // 本人简称自指（0DZ0 ↔ DZ）不降级覆盖原 Creator
  const self = tsCredits.extractPossessiveMapper('DZ\'s 1000 Years of Pain 1.1x', '0DZ0')
  assert.equal(self?.isSelf, true)
  assert.equal(self?.owner, '0DZ0')
})

test('extractPossessiveMapper 拒绝常见英文缩写与非人名所有格，绝不误判', () => {
  const nonMappers = [
    'Let\'s Dance 1.3x (250bpm) OD8',
    '(Let\'s Go!)',
    'RC2 Let\'s become a comet tonight Lv.42',
    'O.f course, it\'s the SV\'s fault I lost',
    'Tell V1do there\'s a problem with my AI',
    'Girls\' Night Out',
    'The Devil\'s Particle Collider',
    'No Man\'s Land 1.05x (242bpm)',
    'By God\'s Grace (cut)',
    'Schrodinger\'s cat',
    'Journey\'s Start',
    'Fallen Angel\'s Punishment (edit)',
    'It\'s just a burning memory',
  ]
  for (const v of nonMappers) {
    assert.equal(tsCredits.extractPossessiveMapper(v, 'SomeMapper'), null, `不应误提取: ${v}`)
  }
})

test('resolveMapperCredit 三层优先级（显式覆盖 > 自动提取 > 原 Creator）+ 改名表对单人与合谱生效', () => {
  const credits = {
    renames: {
      myst: 'MystNew',
      Archaic: 'Archaic2027',
      OldV1do: 'V1do-',
    },
    keepCreator: ['cup/r1/RC2'],
    mapOverrides: {
      'beatmapId:9999': 'OverrideMapper',
    },
  }

  // 1. 提取 + 改名 + 清理重复前缀 + 保留新旧名与上传者用于搜索
  const extracted = tsCredits.resolveMapperCredit(
    { creator: 'Lott', version: 'myst\'s "Barrage of LN" (edit)' },
    credits,
  )
  assert.equal(extracted.source, 'extracted')
  assert.equal(extracted.mapper, 'MystNew')
  assert.equal(extracted.cleanVersion, '"Barrage of LN" (edit)')
  assert.ok(extracted.searchNames.includes('MystNew'))
  assert.ok(extracted.searchNames.includes('myst'))
  assert.ok(extracted.searchNames.includes('Lott'))

  // 2. 合谱成员逐个改名
  const collab = tsCredits.resolveMapperCredit(
    { creator: 'Lott', version: 'Eclipse vs. Archaic\'s WORLD\'S END (edit)' },
    credits,
  )
  assert.equal(collab.mapper, 'Eclipse vs. Archaic2027')
  assert.ok(collab.searchNames.includes('Archaic'))
  assert.ok(collab.searchNames.includes('Archaic2027'))

  // 3. map.mapper 显式覆盖优先级最高（高于 mapOverrides 与自动提取）
  const explicit = tsCredits.resolveMapperCredit(
    { creator: 'Lott', version: 'myst\'s Insane', mapperOverride: 'OldV1do', beatmapId: 9999 },
    credits,
  )
  assert.equal(explicit.source, 'override')
  assert.equal(explicit.mapper, 'V1do-')
  assert.equal(explicit.cleanVersion, 'Insane')

  // 4. keepCreator 跳过自动提取并继续套用改名表
  const kept = tsCredits.resolveMapperCredit(
    { creator: 'OldV1do', version: 'Someone\'s Diff', slotKey: 'cup/r1/RC2' },
    credits,
  )
  assert.equal(kept.source, 'creator')
  assert.equal(kept.mapper, 'V1do-')
  assert.equal(kept.cleanVersion, 'Someone\'s Diff')
})

test('buildPackTags 去重并拼接曲师、Unicode 曲师/曲名与谱师新旧别名', () => {
  const tags = tsCredits.buildPackTags({
    artist: 'Camellia',
    artistUnicode: 'かめりあ',
    title: 'Exit This Earth\'s Atomosphere',
    titleUnicode: 'Exit This Earth\'s Atomosphere',
    mapper: 'MystNew',
    searchNames: ['Lott', 'myst', 'MystNew'],
  })
  assert.equal(tags, 'Camellia かめりあ Exit This Earth\'s Atomosphere MystNew Lott myst')
})

test('data/mapper-credits.json 结构合法且能正常加载', () => {
  const loaded = cjsCredits.loadMapperCredits()
  assert.equal(typeof loaded.renames, 'object')
  assert.equal(Array.isArray(loaded.keepCreator), true)
  assert.equal(typeof loaded.mapOverrides, 'object')
})
