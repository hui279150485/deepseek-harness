/**
 * Pure value types of the deterministic evolution domain.
 * @module @deepseek-ai/dsh-evolution/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'

/** Identifies one folded episode. */
export type EpisodeId = Branded<'EpisodeId'>

/** Identifies one immutable candidate. */
export type CandidateId = Branded<'CandidateId'>

/** One durable tool observation inside an episode. */
export interface ToolOutcome {
  readonly callId: string
  readonly name: string
  readonly isError: boolean
  readonly code?: string
}

/** One completed turn folded from session events. */
export interface Episode {
  readonly id: EpisodeId
  readonly sessionId: SessionId
  readonly domain: string
  readonly turn: number
  readonly tools: readonly ToolOutcome[]
  readonly failedCalls: number
  readonly completed: boolean
  readonly recordedAt: number
}

/** Observable quality of one candidate evaluation. */
export interface Fitness {
  readonly episodes: number
  readonly successRate: number
  readonly errorRate: number
  readonly failedCalls: number
  readonly overall: number
}

/** One bounded mutation. The mutator never emits arbitrary source. */
export type Gene =
  | { readonly kind: 'param'; readonly key: string; readonly value: number }
  | { readonly kind: 'tool'; readonly name: string; readonly enabled: boolean }

/** One immutable candidate generated from a named seed. */
export interface Candidate {
  readonly id: CandidateId
  readonly domain: string
  readonly generation: number
  readonly genes: readonly Gene[]
  readonly seed: string
}

/** Result of evaluating one candidate. */
export interface Evaluation {
  readonly candidate: CandidateId
  readonly fitness: Fitness
  readonly rejected?: string
}

/** Decision produced by the selector. */
export interface Decision {
  readonly domain: string
  readonly generation: number
  readonly winner?: CandidateId
  readonly promoted: boolean
  readonly reason: string
  readonly delta: number
}

/** One completed cycle, reported by the engine and its manual entry. */
export interface CycleCompleted {
  readonly domain: string
  readonly generation: number
  readonly episodes: number
  readonly candidates: number
  /** Winning candidate, absent when the cycle produced no usable evaluation. */
  readonly winner: CandidateId | undefined
  readonly promoted: boolean
  /** Written profile patch, absent when no profile or no promotion applied. */
  readonly patchPath: string | undefined
  readonly reason: string
}

/** Persisted state for one domain's lineage. */
export interface DomainState {
  readonly domain: string
  readonly generation: number
  readonly bestOverall: number
  readonly applied: readonly Gene[]
  readonly updatedAt: number
}

/** Source-free state of one domain. */
export interface Snapshot {
  readonly domain: string
  readonly generation: number
  readonly episodes: number
  readonly applied: readonly Gene[]
  readonly bestOverall: number
}
