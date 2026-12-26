import assert from 'node:assert/strict'
import test from 'node:test'

import { downloadFromMirrors } from '../functions/api/osu/download.ts'

function streamFromText(text) {
  let cancelled = false
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
    cancel() {
      cancelled = true
    },
  })
  return { stream, wasCancelled: () => cancelled }
}

const TEST_MIRRORS = [
  { name: 'm1', buildUrl: (id) => `https://m1.example/d/${id}` },
  { name: 'm2', buildUrl: (id) => `https://m2.example/d/${id}` },
  { name: 'm3', buildUrl: (id) => `https://m3.example/d/${id}` },
]

test('downloadFromMirrors falls back across 4xx, bogus HTML 200, and returns the first valid archive', async () => {
  const calls = []
  const body1 = streamFromText('{"error":""}')
  const body2 = streamFromText('<html>blocked</html>')
  const body3 = streamFromText('PK\x03\x04fake-osz')

  const res = await downloadFromMirrors('1771861', {
    mirrors: TEST_MIRRORS,
    sleep: async () => {},
    fetchImpl: async (url) => {
      calls.push(String(url))
      if (String(url).includes('m1.example')) {
        return new Response(body1.stream, { status: 403, headers: { 'Content-Type': 'application/json' } })
      }
      if (String(url).includes('m2.example')) {
        return new Response(body2.stream, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      }
      return new Response(body3.stream, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } })
    },
  })

  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="1771861.osz"')
  assert.equal(await res.text(), 'PK\x03\x04fake-osz')
  assert.deepEqual(calls, [
    'https://m1.example/d/1771861',
    'https://m2.example/d/1771861',
    'https://m3.example/d/1771861',
  ])
  assert.equal(body1.wasCancelled(), true, 'rejected 4xx body must be cancelled')
  assert.equal(body2.wasCancelled(), true, 'rejected HTML body must be cancelled')
})

test('downloadFromMirrors retries 5xx once, skips retry on 4xx, and reports all mirror failures', async () => {
  const calls = []
  const sleeps = []

  const res = await downloadFromMirrors('2600630', {
    mirrors: TEST_MIRRORS,
    sleep: async (ms) => { sleeps.push(ms) },
    fetchImpl: async (url) => {
      calls.push(String(url))
      if (String(url).includes('m1.example')) return new Response('not found', { status: 404 })
      if (String(url).includes('m2.example')) return new Response('unavailable', { status: 503 })
      return new Response('{"error":""}', { status: 403, headers: { 'Content-Type': 'application/json' } })
    },
  })

  assert.equal(res.status, 502)
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  const payload = await res.json()
  assert.equal(payload.error, 'all mirrors failed: m1 -> 404; m2 -> 503; m3 -> 403')
  assert.deepEqual(calls, [
    'https://m1.example/d/2600630',
    'https://m2.example/d/2600630',
    'https://m2.example/d/2600630',
    'https://m3.example/d/2600630',
  ])
  assert.deepEqual(sleeps, [400])
})

test('downloadFromMirrors honors per-mirror maxAttempts=1 without sleeping on 503', async () => {
  const calls = []
  const sleeps = []

  const res = await downloadFromMirrors('2600574', {
    mirrors: [
      { name: 'fast-fail', buildUrl: (id) => `https://m1.example/d/${id}`, maxAttempts: 1 },
      { name: 'fallback', buildUrl: (id) => `https://m2.example/d/${id}` },
    ],
    sleep: async (ms) => { sleeps.push(ms) },
    fetchImpl: async (url) => {
      calls.push(String(url))
      if (String(url).includes('m1.example')) return new Response('unavailable', { status: 503 })
      return new Response('PK\x03\x04ok', { status: 200, headers: { 'Content-Type': 'application/octet-stream' } })
    },
  })

  assert.equal(res.status, 200)
  assert.deepEqual(calls, [
    'https://m1.example/d/2600574',
    'https://m2.example/d/2600574',
  ])
  assert.deepEqual(sleeps, [])
})
