/**
 * Bounded deterministic mutation: parameter values and tool-set toggles from
 * configured, finite lists. No mutator emits free-form source.
 * @module @deepseek-ai/dsh-evolution/mutator
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { Candidate, CandidateId, Gene } from './types.ts'
import type { Config } from './config.ts'
import { Rng } from './rng.ts'

/** Generates candidates from named seeds. */
export class Mutator {
  /** @param config - validated engine configuration. */
  constructor(private readonly config: Config) {}

  /**
   * Generate one generation's candidates from a named seed.
   * @param domain - domain to mutate for.
   * @param generation - current generation counter.
   * @param count - candidate count.
   * @returns immutable candidates, one per requested slot.
   */
  mutate(domain: string, generation: number, count: number): readonly Candidate[] {
    const output: Candidate[] = []
    for (let index = 0; index < count; index++) {
      const seed = `${domain}:${this.config.seedSalt}:${generation}:${index}`
      const rng = new Rng(seed)
      const genes: Gene[] = []
      for (const spec of this.config.params) {
        genes.push({
          kind: 'param',
          key: spec.key,
          value: Number((spec.min + rng.next() * (spec.max - spec.min)).toFixed(6)),
        })
      }
      if (this.config.tools.length > 0) {
        // `int()` is bounded by the list length, so the pick is always defined.
        const name = this.config.tools[rng.int(this.config.tools.length)] as string
        genes.push({ kind: 'tool', name, enabled: rng.next() >= 0.5 })
      }
      output.push({
        id: brandString<CandidateId>(seed),
        domain,
        generation,
        genes,
        seed,
      })
    }
    return output
  }
}
