import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register(new URL('./_analyser-loader.mjs', import.meta.url))

const sampleChart = (holdPercent = 0, keyCount = 4, stepMs = 125) => [
  'osu file format v14', '[General]', 'Mode:3', '[Difficulty]',
  `CircleSize:${keyCount}`, 'OverallDifficulty:8', '[TimingPoints]',
  '0,500,4,2,1,100,1,0', '[HitObjects]',
  ...Array.from({ length: 240 }, (_, index) => {
    const time = index * stepMs
    const x = Math.floor((index % keyCount + 0.5) * 512 / keyCount)
    return index % 10 < holdPercent * 10
      ? `${x},192,${time},128,0,${time + 375}:0:0:0:0:`
      : `${x},192,${time},1,0,0:0:0:0:`
  }),
].join('\n')

test('high-difficulty RC estimates retain Mixed output without loading the optional model', async () => {
  const { runDefaultEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimate.js')
  const { runMixedEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimator/mixedEstimator.js')
  const text = sampleChart(0, 4, 15)
  const expected = runMixedEstimatorFromText(text)
  const result = await runDefaultEstimatorFromText(text, {}, {
    loadCompanella: () => assert.fail('RC must not load the neural model'),
  })
  assert.equal(result.estDiff, expected.estDiff)
  assert.equal(result.numericDifficulty, expected.numericDifficulty)
  assert.equal(result.lnStar, 0)
})

test('7K Mixed estimates use the Polaris calibration without loading the model', async () => {
  const { runDefaultEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimate.js')
  const result = await runDefaultEstimatorFromText(sampleChart(0, 7, 30), {}, {
    loadCompanella: () => assert.fail('7K must not load the neural model'),
  })
  assert.equal(result.actualEstimatorAlgorithm, 'Polaris')
  assert.equal(result.columnCount, 7)
  assert.match(result.estDiff, /Regular/)
  assert.ok(Number.isFinite(result.numericDifficulty))
})

test('the website compares raw Sunny and SunnyWindow LN scores from the same chart', async () => {
  const { runWebsiteEstimate } = await import('../public/mania-analyser/3.0.3/estimate.js')
  const result = await runWebsiteEstimate(sampleChart(0.3))
  assert.match(result.estDiff, /Reform/)
  assert.ok(Number.isFinite(result.numericDifficulty))
  assert.match(result.ln.sunny.label, /LN/)
  assert.match(result.ln.sunnyWindow.label, /LN/)
  assert.match(result.ln.mixedBlocks.label, /LN/)
  assert.notEqual(result.ln.sunny.star, result.ln.sunnyWindow.star)

  const scattered = await runWebsiteEstimate(sampleChart(0.1).replaceAll(/,(\d+),128,0,\d+:/g, (_, time) => `,${time},128,0,${Number(time) + 50}:`))
  assert.match(scattered.ln.sunny.label, /LN/)
  assert.equal(scattered.ln.sunnyWindow, null)
  assert.equal(scattered.ln.mixedBlocks, undefined)
})

test('SWR discounts sustained regular LN switches without changing Mixed RC, Sunny or SW', async () => {
  const { runWebsiteEstimate, runDefaultEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimate.js')
  const { parseEstimatorLabel } = await import('../src/lib/estimatorScale.ts')
  const chart = step => [
    'osu file format v14', '[General]', 'Mode:3', '[Difficulty]', 'CircleSize:4',
    'OverallDifficulty:8', '[TimingPoints]', '0,500,4,2,1,100,1,0', '[HitObjects]',
    ...Array.from({ length: 1200 }, (_, i) =>
      `${64 + i % 4 * 128},192,${i * step},128,0,${(i + 2) * step}:0:0:0:0:`),
  ].join('\n')

  const regular = await runWebsiteEstimate(chart(22))
  const { calculateLN } = await import('../public/mania-analyser/3.0.3/rework/sunnyWindowAlgorithm.js')
  const sw = calculateLN(chart(22))
  assert.equal(regular.ln.sunnyWindow.star, sw.star)
  assert.ok(Math.abs(sw.star - 8.648741) < 1e-6)
  assert.ok(Math.abs(regular.ln.sunny.star - 8.648168) < 1e-6)
  assert.ok(regular.ln.mixedBlocks.star < sw.star - 0.08)
  assert.ok(regular.ln.mixedBlocks.star >= sw.star - 0.10)
  assert.ok(parseEstimatorLabel(regular.ln.mixedBlocks.label) < 15.5)
  const text = chart(18)
  const upstream = await runDefaultEstimatorFromText(text, { forceSunnyWindow: false })
  const result = await runWebsiteEstimate(text)
  assert.equal(result.numericDifficulty, upstream.numericDifficulty)
  assert.equal(result.estDiff, `${upstream.estDiff.split('||')[0].trim()} || ${result.ln.sunny.label}`)
  for (const { label, star } of Object.values(result.ln)) {
    assert.ok(star > 9.589)
    assert.ok(parseEstimatorLabel(label) > 17.5)
  }
  const beyond = await runWebsiteEstimate(chart(15))
  for (const { label } of Object.values(beyond.ln)) {
    assert.match(label, /^>/)
    assert.equal(parseEstimatorLabel(label), null)
  }
})

test('4K SWR distinguishes split releases from simultaneous releases with identical global timings', async () => {
  const { adjustSwrStar } = await import('../public/mania-analyser/3.0.3/rework/swrRhythm.js')
  // Each row has two short and two long holds. Only the hand assignment changes.
  function pattern(split) {
    let time = 0
    return Array.from({ length: 120 }, (_, i) => {
      time += i % 2 ? 165 : 225
      return [0, 1, 2, 3].map(key => {
        const phase = (split ? key % 2 : key >> 1) ^ (i % 2)
        return [key, time, time + 65 + 40 * phase]
      })
    }).flat()
  }
  const rate = (notes, star = 8.6, ratio = 1) =>
    adjustSwrStar(star, notes, notes.slice().sort((a, b) => a[2] - b[2]), ratio)
  const split = pattern(true)
  const together = pattern(false)
  assert.equal(rate(together), 8.6)
  assert.ok(rate(split) > 8.6 && rate(split) <= 8.8)
  assert.equal(rate(split.map(([k, h, t]) => [3 - k, h, t])), rate(split))
  assert.equal(rate(split.map(([k, h, t]) => [k, h + 10000, t + 10000])), rate(split))
  assert.equal(rate(split, 8.6, 0.4), 8.6)
  assert.equal(rate(split.slice(0, 32)), 8.6)
  for (const star of [7.8, 8.18, 9.25, 10.2]) assert.equal(rate(split, star), star)
})

test('SWR requires repeated cross-lane hold switches and preserves shields and jacks', async () => {
  const { adjustSwrStar } = await import('../public/mania-analyser/3.0.3/rework/swrRhythm.js')
  function rate(step, lane, length, tap = false) {
    const notes = Array.from({ length: 600 }, (_, i) => {
      const t = i * step
      return [lane(i), t, tap && i % 3 === 2 ? -1 : t + length(i)]
    })
    const tails = notes.filter(n => n[2] > 0).sort((a, b) => a[2] - b[2])
    return adjustSwrStar(8.7, notes, tails, tails.length / notes.length)
  }
  const cycle = i => i % 4
  assert.equal(rate(60, () => 0, () => 55), 8.7)
  // Every third note is a tap 10 ms after the preceding same-lane release.
  assert.equal(rate(60, i => i % 3 === 2 ? cycle(i - 1) : cycle(i), () => 50, true), 8.7)
  assert.equal(rate(60, cycle, i => i < 100 ? 120 : 90), 8.7)
  assert.ok(rate(60, cycle, () => 120) < 8.62)
  assert.ok(Math.abs(rate(100, cycle, () => 200) - rate(101, cycle, () => 202)) < 0.02)
})

test('HB and LN finish the deferred model stage and preserve the SunnyWindow LN label', async () => {
  const { runDefaultEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimate.js')
  const { runSunnyWindowEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimator/sunnyWindowEstimator.js')
  for (const ratio of [0.3, 0.7, 1]) {
    const text = sampleChart(ratio)
    const window = runSunnyWindowEstimatorFromText(text)
    let calls = 0
    const result = await runDefaultEstimatorFromText(text, {}, {
      loadCompanella: async () => ({
        estimateCompanella: async (input, sunnyStar) => {
          assert.equal(input, text)
          assert.ok(Number.isFinite(sunnyStar) && sunnyStar < 9)
          calls++
          return { estDiff: 'Reform 7 mid', numericDifficulty: 7, numericDifficultyHint: null }
        },
      }),
    })
    assert.equal(calls, 1)
    assert.equal(result.estDiff, `Reform 7 mid || ${window.estDiff.split('||')[1].trim()}`)
    assert.equal(result.numericDifficulty, 7)
    assert.equal(result.lnStar, window.lnStar)
    assert.equal(result.mixedCompanellaPlan, null)
  }
})

test('a failed optional stage is reported and can be retried without returning a partial estimate', async () => {
  const { runDefaultEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimate.js')
  let calls = 0
  const dependencies = { loadCompanella: async () => ({ estimateCompanella: async () => {
    if (++calls === 1) throw new Error('model download failed')
    return { estDiff: 'Reform 6 mid', numericDifficulty: 6 }
  } }) }
  await assert.rejects(runDefaultEstimatorFromText(sampleChart(0.7), {}, dependencies), /model download failed/)
  const recovered = await runDefaultEstimatorFromText(sampleChart(0.7), {}, dependencies)
  assert.equal(recovered.numericDifficulty, 6)
  assert.equal(calls, 2)
})

test('the browser worker recovers after failure, reuses successful workers, and removes request listeners', async (t) => {
  const previousWorker = globalThis.Worker
  t.after(() => {
    if (previousWorker === undefined) delete globalThis.Worker
    else globalThis.Worker = previousWorker
  })
  const workers = []
  class TestWorker extends EventTarget {
    terminated = false
    constructor() { super(); workers.push(this) }
    terminate() { this.terminated = true }
    postMessage({ id }) {
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
        data: workers.length === 1
          ? { id, error: 'model download failed' }
          : { id, result: { estDiff: 'Reform 7 mid', numericDifficulty: 7 } },
      })))
    }
  }
  globalThis.Worker = TestWorker
  const { getEventListeners } = await import('node:events')
  const { runManiaEstimator } = await import('../src/lib/maniaEstimator.ts')
  await assert.rejects(runManiaEstimator(sampleChart(0.7)), /model download failed/)
  assert.equal(workers[0].terminated, true)
  assert.equal((await runManiaEstimator(sampleChart(0.7))).numericDifficulty, 7)
  assert.equal((await runManiaEstimator(sampleChart(1))).numericDifficulty, 7)
  assert.equal(workers.length, 2)
  for (const worker of workers) for (const event of ['message', 'error', 'messageerror']) {
    assert.equal(getEventListeners(worker, event).length, 0)
  }
})

test('browser Mixed estimator bundle analyses a small 4K mania chart', async () => {
  const { runDefaultEstimatorFromText } = await import('../public/mania-analyser/3.0.3/estimate.js')
  const rows = Array.from(
    { length: 120 },
    (_, index) => `${64 + (index % 4) * 128},192,${index * 100},1,0,0:0:0:0:`,
  )
  const osuText = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 3',
    '',
    '[Difficulty]',
    'CircleSize: 4',
    'OverallDifficulty: 8',
    '',
    '[TimingPoints]',
    '0,500,4,2,1,100,1,0',
    '',
    '[HitObjects]',
    ...rows,
  ].join('\n')

  const result = await runDefaultEstimatorFromText(osuText, {
    estimatorAlgorithm: 'Mixed',
    speedRate: 1,
    cvtFlag: '',
    withGraph: false,
  })

  assert.equal(result.columnCount, 4)
  assert.equal(result.lnRatio, 0)
  assert.match(String(result.estDiff), /Reform|Alpha|Beta|Gamma|Delta|Epsilon|Zeta|Eta|Theta|Iota|Kappa/)
  assert.equal(Number.isFinite(Number(result.numericDifficulty)), true)
})

test('a rate-limited map does not poison later queued estimates', async () => {
  globalThis.window = { setTimeout, clearTimeout }
  const validMap = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 3',
    '',
    '[Difficulty]',
    'CircleSize: 4',
    'OverallDifficulty: 8',
    '',
    '[TimingPoints]',
    '0,500,4,2,1,100,1,0',
    '',
    '[HitObjects]',
    ...Array.from({ length: 40 }, (_, index) => `${64 + (index % 4) * 128},192,${index * 100},1,0,0:0:0:0:`),
  ].join('\n')

  const calls = []
  globalThis.fetch = async (url) => {
    const id = Number(new URL(url, 'https://example.test').searchParams.get('id'))
    calls.push(id)
    if (id === 990001) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } })
    return new Response(validMap, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }

  const { estimateBeatmapDifficulty } = await import('../src/lib/maniaAnalyserClient.ts')
  const failed = estimateBeatmapDifficulty(990001)
  const later = estimateBeatmapDifficulty(990002)
  await assert.rejects(failed, /HTTP 429|unavailable/i)
  const result = await later

  assert.equal(result.beatmapId, 990002)
  assert.equal(result.columnCount, 4)
  assert.deepEqual(result.ln, { sunny: null, sunnyWindow: null })
  assert.equal(calls.filter((id) => id === 990001).length, 3)
  assert.ok(calls.includes(990002), `later BID was never requested: ${calls.join(',')}`)
})

test('an invalid BID does not block the next queued estimate', async () => {
  globalThis.window = { setTimeout, clearTimeout }
  const validMap = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 3',
    '',
    '[Difficulty]',
    'CircleSize: 4',
    'OverallDifficulty: 8',
    '',
    '[TimingPoints]',
    '0,500,4,2,1,100,1,0',
    '',
    '[HitObjects]',
    ...Array.from({ length: 40 }, (_, index) => `${64 + (index % 4) * 128},192,${index * 100},1,0,0:0:0:0:`),
  ].join('\n')

  const calls = []
  globalThis.fetch = async (url) => {
    const id = Number(new URL(url, 'https://example.test').searchParams.get('id'))
    calls.push(id)
    if (id === 990003) return new Response('not found', { status: 404 })
    return new Response(validMap, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }

  const { estimateBeatmapDifficulty } = await import('../src/lib/maniaAnalyserClient.ts')
  const invalid = estimateBeatmapDifficulty(990003)
  const later = estimateBeatmapDifficulty(990004)
  await assert.rejects(invalid, /HTTP 404/i)
  const result = await later

  assert.equal(result.beatmapId, 990004)
  assert.equal(calls.filter((id) => id === 990003).length, 1)
  assert.ok(calls.includes(990004), `later BID was never requested: ${calls.join(',')}`)
})
