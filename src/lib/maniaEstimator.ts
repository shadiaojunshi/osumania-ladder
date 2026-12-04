export interface EstimatorResult {
  estDiff?: string
  numericDifficulty?: number | null
  lnRatio?: number
  columnCount?: number
  ln: { mixedBlocks?: { label: string; star: number } } & Record<'sunny' | 'sunnyWindow', { label: string; star: number } | null>
}

type EstimatorModule = {
  runWebsiteEstimate: (osuText: string) => Promise<EstimatorResult>
}

export const ESTIMATOR_VERSION = '3.0.3'
const ANALYSIS_TIMEOUT_MS = 60_000
let estimatorModule: Promise<EstimatorModule> | undefined
let worker: Worker | undefined
let nextId = 0

// Callers already serialize maps. Reuse one worker and its loaded model across
// the batch; a failed request releases the worker so the next retry starts clean.
export async function runManiaEstimator(osuText: string): Promise<EstimatorResult> {
  const runtimeRoot = `/mania-analyser/${ESTIMATOR_VERSION}`
  if (typeof Worker === 'undefined' || typeof Worker.prototype.addEventListener !== 'function') {
    if (!estimatorModule) {
      const moduleUrl = `${runtimeRoot}/estimate.js`
      estimatorModule = (import(/* webpackIgnore: true */ /* turbopackIgnore: true */ moduleUrl) as Promise<EstimatorModule>)
        .catch(error => { estimatorModule = undefined; throw error })
    }
    return (await estimatorModule).runWebsiteEstimate(osuText)
  }

  const activeWorker = worker ??= new Worker(`${runtimeRoot}/worker.js`, { type: 'module' })
  const id = ++nextId
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout)
      activeWorker.removeEventListener('message', onMessage)
      activeWorker.removeEventListener('error', onError)
      activeWorker.removeEventListener('messageerror', onError)
    }
    const fail = (error: Error) => {
      cleanup()
      activeWorker.terminate()
      if (worker === activeWorker) worker = undefined
      reject(error)
    }
    const onMessage = (event: MessageEvent) => {
      if (event.data.id !== id) return
      if (event.data.error) { fail(new Error(event.data.error)); return }
      cleanup()
      resolve(event.data.result)
    }
    const onError = () => fail(new Error('estimator worker failed'))
    const timeout = setTimeout(() => fail(new Error('estimation timed out')), ANALYSIS_TIMEOUT_MS)
    activeWorker.addEventListener('message', onMessage)
    activeWorker.addEventListener('error', onError)
    activeWorker.addEventListener('messageerror', onError)
    try { activeWorker.postMessage({ id, osuText }) } catch (error) { fail(error as Error) }
  })
}
