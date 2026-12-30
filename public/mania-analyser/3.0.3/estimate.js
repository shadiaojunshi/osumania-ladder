import { OsuFileParser } from './parser/osuFileParser.js'
import { runSunnyEstimatorFromText } from './estimator/sunnyEstimator.js'
import { runSunnyWindowEstimatorFromText } from './estimator/sunnyWindowEstimator.js'
import { runMixedEstimatorFromText, applyCompanellaToMixedResult } from './estimator/mixedEstimator.js'
import { estDiff } from './estimator/reworkEstimatorUtils.js'
import { websiteLnLabel } from './estimator/websiteLnScale.js'
import { calculateLN } from './rework/sunnyWindowAlgorithm.js'
import { APP_CONFIG } from './config.js'

// Match the Mixed stages of the upstream analysis pipeline. Native ESM lets the WASM loaders
// resolve their own assets relative to import.meta.url, outside the Next bundle.
export async function runDefaultEstimatorFromText(osuText, options = {}, {
  loadCompanella = () => import('./companella.js'),
} = {}) {
  const defaults = APP_CONFIG.defaults
  const settings = {
    speedRate: 1, cvtFlag: '', withGraph: false,
    forceSunnyWindow: defaults.forceSunnyWindow,
    enableAnalyzeLN: defaults.enableAnalyzeLN,
    enableAlwaysShowLNDifficulty: defaults.enableAlwaysShowLNDifficulty,
    extendedEstimationRange: defaults.extendedEstimationRange,
    etternaVersion: defaults.etternaVersion,
    ...options,
  }
  const parser = options.parsed ?? new OsuFileParser(osuText)
  if (!options.parsed) parser.process()
  const { columnCount, noteStarts } = parser.getParsedData()
  if (columnCount === 4 && noteStarts.length > 1) {
    let first = Infinity
    let last = -Infinity
    for (const start of noteStarts) {
      first = Math.min(first, start)
      last = Math.max(last, start)
    }
    const durationS = (last - first) / 1000
    if (durationS > 300) {
      try {
        const { analyzeEtternaFromText } = await import('./ett/index.js')
        const { values } = await analyzeEtternaFromText(osuText, {
          musicRate: settings.speedRate,
          cvtFlag: settings.cvtFlag,
          etternaVersion: settings.etternaVersion,
        })
        settings.marathonCorrection = { durationS, ettValues: values }
      } catch {
        // Upstream uses the base estimate if MinaCalc cannot analyse the chart.
      }
    }
  }
  const sunny = options.sunny ?? runSunnyEstimatorFromText(osuText, settings, parser)
  let result = runMixedEstimatorFromText(osuText, {
    ...settings,
    precomputedSunnyResult: sunny,
  }, parser)
  let sunnyWindow = null
  if (settings.forceSunnyWindow && sunny.lnRatio > 0) {
    try {
      sunnyWindow = runSunnyWindowEstimatorFromText(osuText, {
        ...settings,
        precomputedSunnyResult: settings.classicMod ? null : sunny,
      }, parser)
    } catch {
      // SunnyWindow is an optional LN refinement.
    }
  }

  const windowLnLabel = sunnyWindow?.estDiff.split('||').map(label => label.trim()).filter(Boolean)[1]
  if (windowLnLabel && !result.unsupported && (
    result.actualEstimatorAlgorithm !== 'XDC1' || result.lnRatio >= 0.15 || settings.enableAlwaysShowLNDifficulty
  )) {
    result = {
      ...result,
      estDiff: `${result.estDiff.split('||')[0].trim()} || ${windowLnLabel}`,
      mixedCompanellaPlan: result.mixedCompanellaPlan ? {
        ...result.mixedCompanellaPlan,
        lnDifficulty: windowLnLabel,
        // Upstream keeps the SunnyWindow LN label even below the usual LN% gate.
        lnRatio: 4e65,
      } : null,
    }
  }

  if (result.mixedCompanellaPlan) {
    const { estimateCompanella } = await loadCompanella()
    const prediction = await estimateCompanella(osuText, Number(sunny.star), settings)
    result = applyCompanellaToMixedResult(result, prediction)
  }

  const lnStar = sunnyWindow?.lnStar ?? (settings.enableAlwaysShowLNDifficulty || result.lnRatio > 0.15 ? sunny.star : 0)
  return { ...result, star: sunny.star, lnStar }
}

export async function runWebsiteEstimate(osuText) {
  const defaults = APP_CONFIG.defaults
  const settings = { extendedEstimationRange: defaults.extendedEstimationRange }
  const parser = new OsuFileParser(osuText)
  parser.process()
  const sunny = runSunnyEstimatorFromText(osuText, settings, parser)
  const { star, columnCount, lnRatio } = sunny
  const ln = { sunny: null, sunnyWindow: null }
  if (lnRatio > 0) {
    const sunnyLabel = estDiff(star, lnRatio, columnCount, settings.extendedEstimationRange, true).split('||')[1]?.trim()
    if (sunnyLabel) ln.sunny = { label: sunnyLabel, star }
    try {
      const sw = runSunnyWindowEstimatorFromText(osuText, {
        ...settings,
        enableAlwaysShowLNDifficulty: true,
        precomputedSunnyResult: sunny,
      }, parser)
      const label = sw.estDiff.split('||')[1]?.trim()
      if (label && sw.lnStar > 0) ln.sunnyWindow = { label, star: sw.lnStar }
    } catch {
      // Preserve the other estimates if SunnyWindow cannot calculate a result.
    }
  }
  if (columnCount === 4 && lnRatio > 0) {
    try {
      const result = calculateLN(osuText, 1, null, null, { mixedBlocks: true }, parser)
      if (Number.isFinite(result.star) && result.star > 0) {
        const label = estDiff(result.star, lnRatio, 4, settings.extendedEstimationRange, true).split('||')[1]?.trim()
        if (label) ln.mixedBlocks = { label, star: result.star }
      }
    } catch {
      // Keep the official estimates available if the optional reference fails.
    }
  }
  let mixed
  try {
    mixed = await runDefaultEstimatorFromText(osuText, { ...settings, forceSunnyWindow: false, parsed: parser, sunny })
  } catch (error) {
    if (!ln.sunny && !ln.sunnyWindow) throw error
  }
  let label = mixed?.estDiff
  if (columnCount === 4 && lnRatio > 0) {
    for (const [source, estimate] of Object.entries(ln)) {
      if (estimate) estimate.label = websiteLnLabel(source, estimate.star) ?? estimate.label
    }
    // Mixed uses Sunny for the LN half here (forceSunnyWindow: false).
    if (ln.sunny && label?.includes('||')) {
      label = `${label.split('||')[0].trim()} || ${ln.sunny.label}`
    }
  }
  return { estDiff: label, numericDifficulty: mixed?.numericDifficulty, columnCount, lnRatio, ln }
}
