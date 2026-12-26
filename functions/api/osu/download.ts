interface Env {}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }
}

function errorResponse(msg: string, status = 500) {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    // R21：错误响应更不该被缓存（否则一次抖动会被留着）。
    // 注意下面的 200 附件流是刻意保留差异的：它有自己的 Content-Disposition，
    // 不加 no-store。
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...corsHeaders() },
  })
}

export const onRequestOptions: PagesFunction<Env> = async () => {
  return new Response(null, { status: 204, headers: corsHeaders() })
}

interface MirrorSpec {
  name: string
  buildUrl: (id: string) => string
  maxAttempts?: number
}

const MIRRORS: readonly MirrorSpec[] = [
  // 本端点跑在海外 Cloudflare Workers 边缘节点（前端浏览器已先直连 sayobot / osu.direct）。
  // 服务端作为兜底优先走海外镜像，最后再尝试 sayobot，避免海外节点跨洋倒拉国内移动线路。
  { name: 'osu.direct', buildUrl: (id) => `https://osu.direct/api/d/${id}` },
  { name: 'nerinyan', buildUrl: (id) => `https://api.nerinyan.moe/d/${id}?nv=1` },
  { name: 'catboy', buildUrl: (id) => `https://catboy.best/d/${id}` },
  { name: 'sayobot', buildUrl: (id) => `https://dl.sayobot.cn/beatmaps/download/novideo/${id}`, maxAttempts: 1 },
]

const USER_AGENT = 'osumania-ladder/1.0 (+https://osumania-ladder.pages.dev)'

function isNonArchiveContentType(contentType: string | null): boolean {
  if (!contentType) return false
  return /^(?:text\/|application\/json\b)/i.test(contentType.trim())
}

async function cancelBody(res: Response) {
  try {
    await res.body?.cancel()
  } catch {
    // 忽略已关闭/已消费流的取消错误
  }
}

export async function downloadFromMirrors(
  setId: string,
  options: {
    mirrors?: readonly MirrorSpec[]
    fetchImpl?: typeof fetch
    sleep?: (ms: number) => Promise<void>
    timeoutMs?: number
  } = {},
): Promise<Response> {
  const mirrors = options.mirrors ?? MIRRORS
  const fetchImpl = options.fetchImpl ?? fetch
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const timeoutMs = options.timeoutMs ?? 60_000

  const errors: string[] = []
  for (const mirror of mirrors) {
    const targetUrl = mirror.buildUrl(setId)
    const maxAttempts = mirror.maxAttempts ?? 2
    let mirrorErr = ''
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const upstream = await fetchImpl(targetUrl, {
          headers: { 'User-Agent': USER_AGENT },
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!upstream.ok) {
          await cancelBody(upstream)
          mirrorErr = `${mirror.name} -> ${upstream.status}`
          if (upstream.status >= 400 && upstream.status < 500) break
          if (attempt + 1 < maxAttempts) await sleep(400)
          continue
        }
        const contentType = upstream.headers.get('Content-Type')
        if (isNonArchiveContentType(contentType)) {
          await cancelBody(upstream)
          mirrorErr = `${mirror.name} -> unexpected ${contentType?.split(';')[0].trim()}`
          break
        }
        if (!upstream.body) {
          mirrorErr = `${mirror.name} -> empty body`
          if (attempt + 1 < maxAttempts) await sleep(400)
          continue
        }
        return new Response(upstream.body, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${setId}.osz"`,
            ...corsHeaders(),
          },
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        mirrorErr = `${mirror.name} -> ${msg}`
        if (attempt + 1 < maxAttempts) await sleep(400)
      }
    }
    if (mirrorErr) errors.push(mirrorErr)
  }

  return errorResponse(`all mirrors failed: ${errors.join('; ')}`, 502)
}

export const onRequestGet: PagesFunction<Env> = async ({ request }) => {
  const url = new URL(request.url)
  const setId = url.searchParams.get('setId')
  if (!setId || !/^\d+$/.test(setId)) return errorResponse('invalid setId', 400)
  return downloadFromMirrors(setId)
}
