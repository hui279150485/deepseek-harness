/**
 * Deterministic promotion selector. Equal evaluations always produce an equal
 * decision; ties break by candidate id.
 * @module @deepseek-ai/dsh-evolution/selector
 */

import type { Decision, Evaluation } from './types.ts'
import type { Config } from './config.ts'

/** Chooses a winner from recorded evaluations. */
export class Selector {
  /** @param config - validated engine configuration. */
  constructor(private readonly config: Config) {}

  /**
   * Choose a winner from recorded evaluations.
   * @param evaluations - evaluations from one cycle.
   * @param generation - current generation counter.
   * @param domain - domain the cycle belongs to.
   * @param incumbent - best prior fitness for the domain.
   * @returns an immutable decision.
   */
  select(
    evaluations: readonly Evaluation[],
    generation: number,
    domain: string,
    incumbent: number,
  ): Decision {
    const usable = evaluations.filter(evaluation => evaluation.rejected === undefined)
    if (usable.length === 0) {
      return { domain, generation, promoted: false, reason: 'no-evaluations', delta: 0 }
    }
    const eliteSize = Math.min(this.config.eliteSize, usable.length)
    const best = [...usable].sort((left, right) => {
      const delta = right.fitness.overall - left.fitness.overall
      if (delta !== 0) return delta
      return String(left.candidate) < String(right.candidate) ? -1 : 1
    }).slice(0, eliteSize)
    const challenger = best.reduce((sum, item) => sum + item.fitness.overall, 0) / eliteSize
    const delta = challenger - incumbent
    const promoted = delta >= this.config.improvementMargin && challenger > 0
    // `usable` is non-empty here and `eliteSize` is at least 1, so `best` has a
    // first entry.
    return {
      domain,
      generation,
      winner: (best[0] as Evaluation).candidate,
      promoted,
      reason: promoted ? 'margin-met' : 'margin-not-met',
      delta,
    }
  }
}
