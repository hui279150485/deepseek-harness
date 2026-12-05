/**
 * The deterministic evolution loop: folding, bounded mutation, model-free
 * replay, selection, and durable persistence.
 * @module @deepseek-ai/dsh-evolution/engine
 */

import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { Config } from './config.ts'
import { EpisodeObserver } from './observer.ts'
import { Mutator } from './mutator.ts'
import { ReplayEvaluator, disabledToolsOf } from './evaluator.ts'
import { Selector } from './selector.ts'
import { StateStore } from './store.ts'
import { ProfilePatchWriter, type PatchResult } from './patch-writer.ts'
import type { Candidate, CycleCompleted, Decision, DomainState, Episode, Evaluation } from './types.ts'
import type { CandidateRecord, EpisodeRecord, PromotionRecord } from './domain.ts'
/** Internal engine state and loop, owned by the plugin fiber. */
export class Engine {
  private readonly observer = new EpisodeObserver()
  private readonly mutator: Mutator
  private readonly evaluator = new ReplayEvaluator()
  private readonly selector: Selector
  private readonly store: StateStore
  private readonly episodes = new Map<string, Episode[]>()
  private readonly candidates = new Map<string, Candidate>()
  private readonly disabledTools = new Map<string, ReadonlySet<string>>()
  private readonly applied = new Map<string, DomainState>()
  private readonly sources = new Map<string, Session>()
  private writer: ProfilePatchWriter | undefined

  /**
   * The single domain this engine tracks. An empty configuration still folds
   * episodes under `default`, which keeps the cycle reachable for a profile
   * that enables the plugin before naming a domain.
   */
  private get domain(): string {
    return this.config.domains[0] ?? 'default'
  }

  /** @param ctx - owning context. @param config - validated config. */
  constructor(private readonly ctx: Context, private readonly config: Config) {
    this.mutator = new Mutator(config)
    this.selector = new Selector(config)
    this.store = new StateStore(config)
  }

  /** Mount listeners and optional tool policy. */
  mount(): void {
    if (!this.config.enabled) return
    // `profileContext` exists only in a launcher-owned profile. It stays
    // optional: an unconditional injection would hang activation in any
    // composition without one, so a present service is read here and its
    // absence simply skips profile persistence.
    const profile = this.ctx.get('profileContext')
    if (profile !== undefined) this.writer = new ProfilePatchWriter(profile)

    // Fold durable tool observations; recording happens at turn-stopping.
    this.ctx.on('session/event', (session: Session, event: SessionEvent) => {
      this.observer.apply(session, event)
    })

    // `agent/turn-stopping` runs serially before `turn/end` is appended, so a
    // plugin record written here is both outside another append's publication
    // and inside the turn the runner flushes before exiting.
    this.ctx.on('agent/turn-stopping', async ({ agent }: { agent: Agent }) => {
      const episode = this.observer.drain(agent.session, this.domain)
      if (episode === undefined) return
      this.remember(episode, agent.session)
      this.appendEpisode(episode, agent.session)
      if (this.config.autoTrigger) await this.runCycle(this.domain)
    })

    if (this.config.enforceToolSet) {
      this.ctx.on('tools/pre-execute', (exec, next): Promise<PreToolDecision> => {
        const disabled = this.disabledTools.get(this.domain)
        if (disabled?.has(exec.name) === true) {
          return Promise.resolve<PreToolDecision>({
            kind: 'deny',
            reason: 'disabled by evolution',
            info: { name: 'EvolutionError', code: 'EVOLUTION_TOOL_DISABLED' },
          })
        }
        return next()
      })
    }
  }

  /**
   * Run one full deterministic cycle for a domain.
   * @param domain - domain to observe, mutate, evaluate, and promote for.
   * @returns the cycle's generation, winner, promotion outcome, and reason.
   */
  async runCycle(domain: string): Promise<CycleCompleted> {
    if (!this.config.enabled || !this.config.domains.includes(domain)) {
      return {
        domain,
        generation: 0,
        episodes: 0,
        candidates: 0,
        winner: undefined,
        promoted: false,
        patchPath: undefined,
        reason: 'disabled-or-unknown-domain',
      }
    }
    // A cycle records its outcome on the session that produced the episodes.
    // Before the first turn there is none, which is a refusal, not a failure.
    const session = this.sources.get(domain)
    if (session === undefined) {
      return {
        domain,
        generation: 0,
        episodes: 0,
        candidates: 0,
        winner: undefined,
        promoted: false,
        patchPath: undefined,
        reason: 'no-recorded-session',
      }
    }
    await this.ensureState(domain)
    const state = this.applied.get(domain)
    // `remember` appended at least one episode before this cycle was reachable.
    const recorded = this.episodes.get(domain) as Episode[]
    if (recorded.length < this.config.minEpisodes) {
      return {
        domain,
        generation: state?.generation ?? 0,
        episodes: recorded.length,
        candidates: 0,
        winner: undefined,
        promoted: false,
        patchPath: undefined,
        reason: 'insufficient-episodes',
      }
    }
    const generation = (state?.generation ?? 0) + 1
    const candidates = this.mutator.mutate(domain, generation, this.config.population)
    for (const candidate of candidates) this.candidates.set(String(candidate.id), candidate)
    const incumbent = state?.bestOverall ?? 0
    const evaluations = candidates.map((candidate): Evaluation => {
      this.appendCandidate(session, candidate, domain, generation)
      return this.evaluator.evaluate(candidate, recorded)
    })
    const decision = this.selector.select(evaluations, generation, domain, incumbent)
    const winner = candidates.find(candidate => candidate.id === decision.winner) as Candidate
    const patch = decision.promoted
      ? await this.promote(decision, winner, recorded, session)
      : undefined
    return {
      domain,
      generation,
      episodes: recorded.length,
      candidates: candidates.length,
      winner: decision.winner,
      promoted: decision.promoted,
      patchPath: patch?.path,
      reason: decision.reason,
    }
  }

  /** Persist one winning decision. */
  private async promote(
    decision: Decision,
    winner: Candidate,
    episodes: readonly Episode[],
    source: Session,
  ): Promise<PatchResult | undefined> {
    const evaluation = this.evaluator.evaluate(winner, episodes)
    const previous = this.applied.get(decision.domain)
    const state: DomainState = {
      domain: decision.domain,
      generation: decision.generation,
      bestOverall: Math.max(previous?.bestOverall ?? 0, evaluation.fitness.overall),
      applied: winner.genes,
      updatedAt: Date.now(),
    }
    this.applied.set(decision.domain, state)
    await this.store.write(state)
    this.disabledTools.set(decision.domain, disabledToolsOf(winner.genes))
    this.appendPromotion(decision, winner, source)
    // A composition without a launcher-owned profile has nothing to patch.
    return this.writer?.write(decision, winner.genes)
  }

  /** Load persisted state once per domain. */
  private async ensureState(domain: string): Promise<void> {
    if (this.applied.has(domain)) return
    const all = await this.store.read()
    const state = all[domain]
    if (state === undefined) return
    this.applied.set(domain, state)
    this.disabledTools.set(domain, disabledToolsOf(state.applied))
  }

  /** Retain a bounded episode window and remember the owning session. */
  private remember(episode: Episode, session: Session): void {
    const recorded = this.episodes.get(episode.domain) ?? []
    recorded.push(episode)
    if (recorded.length > this.config.maxEpisodes) recorded.shift()
    this.episodes.set(episode.domain, recorded)
    this.sources.set(episode.domain, session)
  }

  /** Append one folded episode to the owning session's durable log. */
  private appendEpisode(episode: Episode, session: Session): void {
    const record: EpisodeRecord = {
      kind: 'evolution/episode',
      version: 1,
      id: episode.id,
      domain: episode.domain,
      turn: episode.turn,
      toolCount: episode.tools.length,
      failedCalls: episode.failedCalls,
      completed: episode.completed,
    }
    appendPluginRecord(session, 'plugin:evolution/episode', record)
  }

  /** Append one evaluated candidate to the owning session's durable log. */
  private appendCandidate(session: Session, candidate: Candidate, domain: string, generation: number): void {
    const record: CandidateRecord = {
      kind: 'evolution/candidate',
      version: 1,
      id: candidate.id,
      domain,
      generation,
      geneKinds: candidate.genes.map(gene => gene.kind),
    }
    appendPluginRecord(session, 'plugin:evolution/candidate', record)
  }

  /** Append one promotion to the owning session's durable log. */
  private appendPromotion(decision: Decision, candidate: Candidate, session: Session): void {
    const record: PromotionRecord = {
      kind: 'evolution/promotion',
      version: 1,
      domain: decision.domain,
      generation: decision.generation,
      candidate: candidate.id,
      delta: decision.delta,
    }
    appendPluginRecord(session, 'plugin:evolution/promotion', record)
  }
}
