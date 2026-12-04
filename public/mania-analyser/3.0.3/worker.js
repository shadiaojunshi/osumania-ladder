import { runWebsiteEstimate } from './estimate.js'

self.onmessage = async ({ data }) => {
  try {
    const result = await runWebsiteEstimate(data.osuText)
    self.postMessage({ id: data.id, result })
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error?.message || error) })
  }
}
