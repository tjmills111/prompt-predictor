// Existing local eligibility check, kept independent of sampling.
export function policyDecision(metadata, policy) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) return null;
    if (policy.st != null && (typeof policy.st !== 'object' || Array.isArray(policy.st) || Object.values(policy.st).some(v => typeof v !== 'number'))) return null;
    for (const k of ['ubl', 'abl']) if (policy[k] != null && (!Array.isArray(policy[k]) || policy[k].some(v => typeof v !== 'string'))) return null;
    const scores = {}, promptLabels = new Set(), outputLabels = new Set();
    const validPhase = groups => groups == null || typeof groups === 'object' && !Array.isArray(groups) && Object.values(groups).every(g => Array.isArray(g?.outputs) && g.outputs.every(o => Array.isArray(o?.results) && o.results.every(r => r && (r.labels == null || Array.isArray(r.labels) && r.labels.every(v => typeof v === 'string')) && (r._modapi_scores == null || typeof r._modapi_scores === 'object' && !Array.isArray(r._modapi_scores) && Object.values(r._modapi_scores).every(v => typeof v === 'number')))));
    for (const entry of metadata ?? []) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !validPhase(entry.prompt) || !validPhase(entry.generation)) continue;
      for (const phase of ['prompt', 'generation']) {
        const groups = entry[phase];
        if (!groups || typeof groups !== 'object' || Array.isArray(groups)) continue;
        for (const group of Object.values(groups)) for (const output of group.outputs) for (const item of output.results) {
          const configured = phase === 'prompt' ? policy.ubl : policy.abl;
          for (const label of item.labels ?? []) if (configured?.includes(label)) (phase === 'prompt' ? promptLabels : outputLabels).add(label);
          if (phase === 'prompt' && item._modapi_scores && policy.st) for (const [key, threshold] of Object.entries(policy.st)) {
            const score = item._modapi_scores[key];
            if (score >= threshold) scores[key] = { score: Math.max(scores[key]?.score ?? score, score), threshold };
          }
        }
      }
    }
    return Object.keys(scores).length || promptLabels.size || outputLabels.size ? { st: scores, ubl: [...promptLabels], abl: [...outputLabels] } : null;
  }
