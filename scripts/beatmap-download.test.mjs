import assert from 'node:assert/strict'
import test from 'node:test'

import { createSerialQueue, downloadBeatmapOszBlob } from '../src/lib/beatmapDownload.ts'

const VALID_ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])

const TEST_MIRRORS = [
  { name: 'direct-1', buildUrl: (id) => `https://d1.example/${id}`, headerTimeoutMs: 1_000, bodyTimeoutMs: 1_000 },
  { name: 'direct-2', buildUrl: (id) => `https://d2.example/${id}`, headerTimeoutMs: 1_000, bodyTimeoutMs: 1_000 },
]

test('downloadBeatmapOszBlob returns the first valid direct mirror blob without touching proxy', async () => {
  const calls = []
  const { blob, source } = await downloadBeatmapOszBlob(2414592, {
    mirrors: TEST_MIRRORS,
    fetchImpl: async (url) => {
      calls.push(String(url))
      return new Response(VALID_ZIP_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      })
    },
  })

  assert.equal(source, 'direct-1')
  assert.equal(blob.size, VALID_ZIP_BYTES.length)
  assert.deepEqual(calls, ['https://d1.example/2414592'])
})

test('downloadBeatmapOszBlob skips non-zip 200s and CORS errors, then falls back across direct mirrors', async () => {
  const calls = []
  const { blob, source } = await downloadBeatmapOszBlob(2600574, {
    mirrors: TEST_MIRRORS,
    fetchImpl: async (url) => {
      calls.push(String(url))
      if (String(url).includes('d1.example')) {
        // 假 200（既无 HTML Content-Type 又不是 PK zip）也要拦住
        return new Response('not a zip archive', {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      }
      return new Response(VALID_ZIP_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      })
    },
  })

  assert.equal(source, 'direct-2')
  assert.equal(blob.size, VALID_ZIP_BYTES.length)
  assert.deepEqual(calls, ['https://d1.example/2600574', 'https://d2.example/2600574'])
})

test('downloadBeatmapOszBlob falls back to /api/osu/download when all direct mirrors fail', async () => {
  const calls = []
  const { blob, source } = await downloadBeatmapOszBlob(1771861, {
    mirrors: TEST_MIRRORS,
    sleep: async () => {},
    fetchImpl: async (url) => {
      calls.push(String(url))
      if (String(url).includes('d1.example')) return new Response('unavailable', { status: 503 })
      if (String(url).includes('d2.example')) throw new TypeError('Failed to fetch')
      return new Response(VALID_ZIP_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      })
    },
  })

  assert.equal(source, 'proxy')
  assert.equal(blob.size, VALID_ZIP_BYTES.length)
  assert.deepEqual(calls, [
    'https://d1.example/1771861',
    'https://d2.example/1771861',
    '/api/osu/download?setId=1771861',
  ])
})

test('downloadBeatmapOszBlob skips direct mirror when Content-Length exceeds maxBytes and surfaces proxy error', async () => {
  const calls = []
  await assert.rejects(
    () => downloadBeatmapOszBlob(2600630, {
      maxBytes: 10,
      mirrors: TEST_MIRRORS,
      sleep: async () => {},
      fetchImpl: async (url) => {
        calls.push(String(url))
        if (String(url).includes('d1.example')) {
          return new Response(VALID_ZIP_BYTES, {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '9999' },
          })
        }
        if (String(url).includes('d2.example')) {
          return new Response('{"error":"not_found"}', {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ error: 'all mirrors failed: osu.direct -> 404' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        })
      },
    }),
    /all mirrors failed: osu\.direct -> 404/,
  )
  assert.deepEqual(calls, [
    'https://d1.example/2600630',
    'https://d2.example/2600630',
    '/api/osu/download?setId=2600630',
  ])
})

test('createSerialQueue executes tasks strictly one at a time and recovers after errors', async () => {
  const queue = createSerialQueue()
  let active = 0
  let maxActive = 0
  const events = []

  const runTask = (name, fail = false) => queue.run(async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    events.push(`start:${name}`)
    await new Promise((r) => setTimeout(r, 15))
    events.push(`end:${name}`)
    active -= 1
    if (fail) throw new Error(`boom:${name}`)
    return name
  })

  const results = await Promise.allSettled([
    runTask('a'),
    runTask('b', true),
    runTask('c'),
  ])

  assert.equal(maxActive, 1)
  assert.deepEqual(events, ['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c'])
  assert.deepEqual(results[0], { status: 'fulfilled', value: 'a' })
  assert.equal(results[1].status, 'rejected')
  assert.deepEqual(results[2], { status: 'fulfilled', value: 'c' })
})
