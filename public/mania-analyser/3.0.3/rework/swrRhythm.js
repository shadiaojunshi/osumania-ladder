// Limit the trial to the high 4K LN band covered by the course comparisons.
export const SWR_YEEHEE_STAR = 9.245836

function ramp(value, low, high) {
  return Math.max(0, Math.min(1, (value - low) / (high - low)))
}

function rhythm() {
  return { time: -Infinity, gap: Infinity, changes: 0, count: 0, run: 0 }
}

function advance(state, time) {
  const gap = time - state.time
  const diff = Math.abs(gap - state.gap)
  const shorter = Math.min(gap, state.gap)
  // Ignore breaks and tolerate timestamp rounding on fast subdivisions.
  if (Math.max(gap, state.gap) < 350) {
    state.changes += ramp(diff, Math.max(5, 0.15 * shorter), Math.max(12, 0.45 * shorter))
    state.count++
  }
  // Accumulate three matching gaps after the first one. Taper near
  // the cutoffs so a millisecond of rate rounding can't flip a whole run.
  state.run = gap < 120 ? Math.min(3, state.run + 1) * (1 - ramp(diff, 4, 10)) : 0
  state.gap = gap
  state.time = time
}

function recordHand(hand, time, mask, hasHead) {
  // A lone release close to an action on the other finger counts once,
  // whether the other action precedes it or follows it.
  const near = time - hand.time <= 110
  if (near && hand.pending && (mask & ~hand.pending)) hand.split++
  hand.pending = 0
  if (!hasHead && mask !== 3) {
    if (near && (hand.mask & ~mask)) hand.split++
    else hand.pending = mask
  }
  hand.mask = mask
  advance(hand, time)
}

// Both lists contain the same retained section as the base SWR calculation.
// Merge by head/tail time in one pass, using one bit per lane within a row.
export function adjustSwrStar(star, notes, tails, lnRatio) {
  if (star <= 8.2 || Number(star.toFixed(6)) >= SWR_YEEHEE_STAR || tails.length <= 64) return star
  const coverage = ramp(Math.min(lnRatio, tails.length / notes.length), 0.55, 0.75)
  if (!coverage) return star

  const heads = rhythm()
  const hands = [0, 1].map(() => ({ ...rhythm(), mask: 0, pending: 0, split: 0 }))
  let switches = 0
  let i = 0
  let j = 0
  while (i < notes.length || j < tails.length) {
    const time = Math.min(notes[i]?.[1] ?? Infinity, tails[j]?.[2] ?? Infinity)
    if (!Number.isFinite(time)) return star
    let down = 0
    let holds = 0
    let up = 0
    while (i < notes.length && notes[i][1] <= time + 5) {
      const [key, start, end] = notes[i++]
      down |= 1 << key
      if (end > start) holds |= 1 << key
    }
    while (j < tails.length && tails[j][2] <= time + 5) up |= 1 << tails[j++][0]

    if (down) {
      advance(heads, time)
      // At least four successive fast intervals. A tap or same-lane
      // re-press alone is not a switch to a different hold.
      if (heads.run > 2 && holds && up) {
        const strength = ramp(heads.run, 2, 3) * (1 - ramp(heads.gap, 90, 120))
        for (let key = 0; key < 4; key++) {
          if ((up & ~down) & (1 << key)) switches += strength
        }
      }
    }
    for (let h = 0; h < 2; h++) {
      const mask = ((up | down) >> (2 * h)) & 3
      if (mask) recordHand(hands[h], time, mask, down !== 0)
    }
  }

  const [left, right] = hands
  const handChange = (left.changes + right.changes) / Math.max(1, left.count + right.count)
  const headChange = heads.changes / Math.max(1, heads.count)
  const splitRate = (left.split + right.split) / tails.length
  // Require all three signals so that repeated short rests alone earn no bonus.
  const irregular = ramp(handChange, 0.30, 0.55) * ramp(headChange, 0.25, 0.40) * ramp(splitRate, 0.15, 0.35)
  const regular = ramp(switches / tails.length, 0.60, 0.85) * (1 - ramp(handChange, 0.20, 0.35))

  // Fade at the edges of the trial and avoid discounting lower grades.
  const weight = coverage * ramp(tails.length, 64, 256) * (1 - ramp(star, 8.90, SWR_YEEHEE_STAR))
  const bonus = 0.20 * irregular * ramp(star, 8.20, 8.45)
  const discount = 0.10 * regular * ramp(star, 8.36, 8.65)
  return star + weight * (bonus - discount)
}
