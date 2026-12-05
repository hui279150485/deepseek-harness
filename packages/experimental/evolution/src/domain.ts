/**
 * Experimental Session records and live events of the evolution domain.
 *
 * Experimental packages write durable facts as `plugin:` records, not as
 * `SessionEventMap` members, so the released persistence catalog and replay
 * readers stay unchanged.
 * @module @deepseek-ai/dsh-evolution/domain
 */

import type { CandidateId, EpisodeId } from './types.ts'

/** One folded episode persisted under `plugin:evolution/episode`. */
export interface EpisodeRecord {
  readonly kind: 'evolution/episode'
  readonly version: 1
  readonly id: EpisodeId
  readonly domain: string
  readonly turn: number
  readonly toolCount: number
  readonly failedCalls: number
  readonly completed: boolean
}

/** One candidate evaluated in a cycle, persisted under `plugin:evolution/candidate`. */
export interface CandidateRecord {
  readonly kind: 'evolution/candidate'
  readonly version: 1
  readonly id: CandidateId
  readonly domain: string
  readonly generation: number
  readonly geneKinds: readonly string[]
}

/** One promotion persisted under `plugin:evolution/promotion`. */
export interface PromotionRecord {
  readonly kind: 'evolution/promotion'
  readonly version: 1
  readonly domain: string
  readonly generation: number
  readonly candidate: CandidateId
  readonly delta: number
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** One completed turn folded into a training episode. */
    'plugin:evolution/episode': EpisodeRecord
    /** One candidate evaluated during a cycle. */
    'plugin:evolution/candidate': CandidateRecord
    /** One promoted candidate. */
    'plugin:evolution/promotion': PromotionRecord
  }
}
