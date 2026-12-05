/**
 * Configuration for the deterministic evolution engine. Every deployment-
 * varying choice is a validated Config field, not a module constant.
 * @module @deepseek-ai/dsh-evolution/config
 */

import z from '@deepseek-ai/schemastery'

/** One parameter key and its bounded search range. */
export interface ParamSpec {
  /** Stable parameter name the mutator emits as a gene key. */
  readonly key: string
  /** Inclusive lower bound of the values the mutator may choose. */
  readonly min: number
  /** Inclusive upper bound of the values the mutator may choose. */
  readonly max: number
}

/** Resolved configuration. */
export interface Config {
  /** Master switch; the engine is inert until true. */
  enabled: boolean
  /** Domains the engine cycles for. Empty means no automatic work. */
  domains: string[]
  /** Run a cycle at the end of each observed turn. */
  autoTrigger: boolean
  /** Enforce the selected tool set through tools/pre-execute. */
  enforceToolSet: boolean
  /** Candidate count per cycle. */
  population: number
  /** Minimum episodes before a cycle runs. */
  minEpisodes: number
  /** Relative improvement a winner must beat the incumbent by. */
  improvementMargin: number
  /** Number of top fitness values averaged as the challenger score. */
  eliteSize: number
  /** Max episodes retained per domain. */
  maxEpisodes: number
  /** Parameters the mutator may tune, with explicit bounds. */
  params: ParamSpec[]
  /** Tools the mutator may enable or disable. */
  tools: string[]
  /** Named seed salt; changing it starts a new lineage. */
  seedSalt: string
  /** State/patch root; defaults to the `data` category of the Harness home. */
  root?: string
  /** Harness home used when root is absent. */
  dshHome?: string
}

/** Native config schema. */
export const Config: z<Config> = z.object({
  enabled: z.boolean().default(false),
  domains: z.array(z.string()),
  autoTrigger: z.boolean().default(false),
  enforceToolSet: z.boolean().default(false),
  population: z.number().step(1).min(1).max(64).default(8),
  minEpisodes: z.number().step(1).min(1).max(10000).default(5),
  improvementMargin: z.number().min(0).max(1).default(0.05),
  eliteSize: z.number().step(1).min(1).max(64).default(2),
  maxEpisodes: z.number().step(1).min(1).max(100000).default(500),
  params: z.array(z.object({
    key: z.string(),
    min: z.number(),
    max: z.number(),
  })),
  tools: z.array(z.string()),
  seedSalt: z.string().default('evolution'),
  root: z.string(),
  dshHome: z.string(),
})
