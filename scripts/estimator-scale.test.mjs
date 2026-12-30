import assert from 'node:assert/strict'
import test from 'node:test'
import { websiteLnLabel } from '../public/mania-analyser/3.0.3/estimator/websiteLnScale.js'
import {
  isApplicableEstimate,
  normalizeAnalyzerRcEstimate,
  normalizeAnalyzerRcNumeric,
  parseEstimatorLabel,
} from '../src/lib/estimatorScale.ts'

test('normalizeAnalyzerRcNumeric maps v3.0.3 Intro negative/zero values onto reform-dan scale', () => {
  assert.equal(normalizeAnalyzerRcNumeric(12.345), 12.35)
  assert.equal(normalizeAnalyzerRcNumeric(1), 1)
  assert.equal(normalizeAnalyzerRcNumeric(0), 0.75)
  assert.equal(normalizeAnalyzerRcNumeric(-1), 0.5)
  assert.equal(normalizeAnalyzerRcNumeric(-2), 0.25)
  assert.equal(normalizeAnalyzerRcNumeric(-4), 0.1)
  assert.equal(normalizeAnalyzerRcNumeric(Number.NaN), null)
})

test('normalizeAnalyzerRcEstimate shifts Daniel [N, N+1) uppercase labels onto site centered axis', () => {
  assert.deepEqual(normalizeAnalyzerRcEstimate(16.63, 'Emik Zeta Mid'), {
    label: 'Emik Zeta mid/high',
    value: 16.13,
  })
  assert.deepEqual(normalizeAnalyzerRcEstimate(15.78, 'Epsilon High'), {
    label: 'Epsilon mid/high',
    value: 15.28,
  })
  assert.deepEqual(normalizeAnalyzerRcEstimate(15.03, 'Epsilon Low'), {
    label: 'Epsilon low',
    value: 14.53,
  })
  assert.deepEqual(normalizeAnalyzerRcEstimate(16.63, 'Thaumiel Eta low'), {
    label: 'Thaumiel Eta low',
    value: 16.63,
  })
  assert.deepEqual(normalizeAnalyzerRcEstimate(16.0, 'Emik Zeta mid'), {
    label: 'Emik Zeta mid',
    value: 16,
  })
  assert.deepEqual(normalizeAnalyzerRcEstimate(null, 'Emik Zeta Mid'), {
    label: 'Emik Zeta Mid',
    value: 16,
  })
})

test('parseEstimatorLabel handles Intro, Reform/LN, named Greek levels, and rejects open-ended bounds', () => {
  assert.equal(parseEstimatorLabel('Intro 3'), 0.75)
  assert.equal(parseEstimatorLabel('Intro 2'), 0.5)
  assert.equal(parseEstimatorLabel('Intro 1'), 0.25)
  assert.equal(parseEstimatorLabel('Intro 2 high'), 0.6)
  assert.equal(parseEstimatorLabel('Reform 10 mid/high'), 10.2)
  assert.equal(parseEstimatorLabel('Rework 8 low'), 7.6)
  assert.equal(parseEstimatorLabel('LN 12 high'), 12.4)
  assert.equal(parseEstimatorLabel('Finish mid'), 10)
  assert.equal(parseEstimatorLabel('Alpha low'), 10.6)
  assert.equal(parseEstimatorLabel('Lambda mid'), 21)
  assert.equal(parseEstimatorLabel('> LN 20 high'), null)
  assert.equal(parseEstimatorLabel('< Intro 1 low'), null)
  assert.equal(parseEstimatorLabel('unknown'), null)
  assert.equal(parseEstimatorLabel('-'), null)
})

test('4K LN course readings land on the same applicable site levels for Sunny, SW and SWR', () => {
  const readings = [
    [15, 8.3667998, 8.3469787, 8.3624588],
    [17, 9.2461962, 9.2479759, 9.2458356],
    [20, 10.9332011, 10.8595654, 10.9163315],
  ]
  for (const [i, source] of ['sunny', 'sunnyWindow', 'mixedBlocks'].entries()) {
    // xfpsb 6th is a cross-check, not a knot. Keep its upstream grade.
    assert.equal(websiteLnLabel(source, [8.1912361, 8.1555805, 8.1790503][i]), null)
    // Only Yume and Yeehee anchor 15–17. Final and Snow are observations.
    const yume = readings[0][i + 1]
    const yeehee = readings[1][i + 1]
    for (const step of [0.25, 0.5, 0.75]) {
      assert.equal(parseEstimatorLabel(websiteLnLabel(source, yume + step * (yeehee - yume))), 15 + 2 * step)
    }
    assert.equal(websiteLnLabel(source, [8.685546, 8.672607, 8.657258][i]), ['LN 15.72', 'LN 15.72', 'LN 15.67'][i])
    assert.equal(websiteLnLabel(source, [8.808933, 8.791132, 8.801795][i]), ['LN 16.01', 'LN 15.99', 'LN 15.99'][i])
    for (const [level, ...stars] of readings) {
      const value = parseEstimatorLabel(websiteLnLabel(source, stars[i]))
      assert.equal(value, level, source)
      assert.ok(isApplicableEstimate(value))
    }
    let previous = 15
    for (let n = Math.ceil(readings[0][i + 1] * 1000); n <= 10859; n++) {
      const value = parseEstimatorLabel(websiteLnLabel(source, n / 1000))
      assert.ok(value >= previous && value - previous < 0.011, `${source} at ${n / 1000}`)
      previous = value
    }
    assert.equal(parseEstimatorLabel(websiteLnLabel(source, 11)), null)
  }
})

test('isApplicableEstimate enforces (0, DIFFICULTY_MAX]', () => {
  assert.equal(isApplicableEstimate(null), false)
  assert.equal(isApplicableEstimate(0), false)
  assert.equal(isApplicableEstimate(-1.2), false)
  assert.equal(isApplicableEstimate(0.25), true)
  assert.equal(isApplicableEstimate(25), true)
  assert.equal(isApplicableEstimate(25.1), false)
})
