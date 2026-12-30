import { SWR_YEEHEE_STAR } from '../rework/swrRhythm.js'

// Ladder 4K LN, 1x full courses. Each column uses its own star
// calculation. Keep upstream labels below Yume and use the upstream 17 high
// upper boundary as the start of LN 18 on the centered scale.
const anchors = [
  // level   Sunny       SW          SWR
  [15,     8.366800,   8.346979,   8.362459], // Yume
  [17,     9.246196,   9.247976,   SWR_YEEHEE_STAR], // Lnlism's Yeehee
  [17.5,   9.589,      9.589,      9.589],
  [19,    10.301078,  10.241938,  10.298563], // Kanji
  [20,    10.933201,  10.859565,  10.916332], // Ketsuron
]
const columns = { sunny: 1, sunnyWindow: 2, mixedBlocks: 3 }

// Return null to keep the original label below the join. Round to the
// precision of the readings so the last reference stays in range.
export function websiteLnLabel(source, star) {
  const column = columns[source]
  if (!column || !Number.isFinite(star)) return null
  const score = Number(star.toFixed(6))
  if (score < anchors[0][column]) return null
  for (let i = 1; i < anchors.length; i++) {
    const lo = anchors[i - 1]
    const hi = anchors[i]
    if (score > hi[column]) continue
    const fraction = (score - lo[column]) / (hi[column] - lo[column])
    return 'LN ' + (lo[0] + fraction * (hi[0] - lo[0])).toFixed(2)
  }
  return '> LN 20'
}
