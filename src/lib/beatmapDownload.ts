import { withNetworkRetry } from './fetchRetry.ts'

export interface DirectMirrorSpec {
  name: string
  buildUrl: (setId: number) => string
  headerTimeoutMs: number
  bodyTimeoutMs?: number
}

export const DIRECT_BROWSER_MIRRORS: readonly DirectMirrorSpec[] = [
  // 国内浏览器直连 sayobot 首包 ~0.2s、2-7 MB/s 且真去视频，避免先绕海外 Cloudflare 再倒拉国内移动。
  // 海外用户连不上或慢时 8s 首包超时即切 osu.direct。
  {
    name: 'sayobot',
    buildUrl: (setId) => `https://dl.sayobot.cn/beatmaps/download/novideo/${setId}`,
    headerTimeoutMs: 8_000,
    bodyTimeoutMs: 60_000,
  },
  // osu.direct 同样返回 Access-Control-Allow-Origin: *；浏览器直连少一跳代理，且不消耗 Workers 共享额度。
  {
    name: 'osu.direct',
    buildUrl: (setId) => `https://osu.direct/api/d/${setId}`,
    headerTimeoutMs: 15_000,
    bodyTimeoutMs: 60_000,
  },
]

function isNonArchiveContentType(contentType: string | null): boolean {
  if (!contentType) return false
  return /^(?:text\/|application\/json\b)/i.test(contentType.trim())
}

async function hasZipMagic(blob: Blob): Promise<boolean> {
  if (blob.size < 4) return false
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer())
  return head[0] === 0x50 && head[1] === 0x4b
}

async function tryDirectMirror(
  mirror: DirectMirrorSpec,
  setId: number,
  maxBytes: number,
  fetchImpl: typeof fetch,
): Promise<Blob | null> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | null = setTimeout(
    () => controller.abort(),
    mirror.headerTimeoutMs,
  )
  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  try {
    // 不加自定义请求头，保证是 CORS simple GET（零 OPTIONS 预检）。
    const res = await fetchImpl(mirror.buildUrl(setId), {
      mode: 'cors',
      redirect: 'follow',
      signal: controller.signal,
    })
    clearTimer()
    if (!res.ok || isNonArchiveContentType(res.headers.get('Content-Type'))) {
      await res.body?.cancel().catch(() => {})
      return null
    }
    const contentLength = Number(res.headers.get('Content-Length'))
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await res.body?.cancel().catch(() => {})
      return null
    }
    timer = setTimeout(() => controller.abort(), mirror.bodyTimeoutMs ?? 60_000)
    const blob = await res.blob()
    clearTimer()
    if (blob.size === 0 || blob.size > maxBytes) return null
    if (!(await hasZipMagic(blob))) return null
    return blob
  } catch {
    clearTimer()
    return null
  }
}

export async function downloadBeatmapOszBlob(
  setId: number,
  options: {
    maxBytes?: number
    mirrors?: readonly DirectMirrorSpec[]
    fetchImpl?: typeof fetch
    sleep?: (ms: number) => Promise<void>
    formatProxyError?: (status: number) => string
  } = {},
): Promise<{ blob: Blob; source: string }> {
  const maxBytes = options.maxBytes ?? 100 * 1024 * 1024
  const mirrors = options.mirrors ?? DIRECT_BROWSER_MIRRORS
  const fetchImpl = options.fetchImpl ?? fetch

  for (const mirror of mirrors) {
    const blob = await tryDirectMirror(mirror, setId, maxBytes, fetchImpl)
    if (blob) return { blob, source: mirror.name }
  }

  // 直连均不可用（镜像缺图 / CORS / 本地网络限制）时回落同源服务端代理。
  const blob = await withNetworkRetry(async () => {
    const res = await fetchImpl(`/api/osu/download?setId=${setId}`)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      const fallbackMsg = options.formatProxyError
        ? options.formatProxyError(res.status)
        : `HTTP ${res.status}`
      throw new Error((body as { error?: string }).error || fallbackMsg)
    }
    return await res.blob()
  }, options.sleep ? { sleep: options.sleep } : undefined)

  return { blob, source: 'proxy' }
}

/**
 * 串行队列：把多个异步任务排成严格 1 并发执行（用于保护 128MB 内存上限的
 * Cloudflare Workers 上传端点，避免多个大文件 multipart 同时打进同一个 isolate 触发 503）。
 * 单项抛错不会卡死后续任务。
 */
export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      const next = tail.then(task, task)
      tail = next.then(() => undefined, () => undefined)
      return next
    },
  }
}
