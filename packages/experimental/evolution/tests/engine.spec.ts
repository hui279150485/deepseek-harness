/** Behavior tests for the deterministic evolution primitives. */

import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { CandidateId, Episode, EpisodeId, Evaluation } from '../src/index.ts'
import { Rng, hashSeed } from '../src/rng.ts'
import { Mutator } from '../src/mutator.ts'
import { ReplayEvaluator, fitnessOf, replay } from '../src/evaluator.ts'
import { Selector } from '../src/selector.ts'

const config = {
  enabled: true,
  domains: ['test'],
  autoTrigger: false,
  enforceToolSet: false,
  population: 4,
  minEpisodes: 2,
  improvementMargin: 0,
  eliteSize: 1,
  maxEpisodes: 10,
  params: [{ key: 'x', min: 0, max: 1 }],
  tools: ['bash', 'read'],
  seedSalt: 'test',
}

function episode(name: string, isError: boolean): Episode {
  return {
    id: brandString<EpisodeId>(`e:${name}:${isError}`),
    sessionId: brandString<SessionId>('s1'),
    domain: 'test',
    turn: 1,
    tools: [{ callId: 'c1', name, isError }],
    failedCalls: isError ? 1 : 0,
    completed: !isError,
    recordedAt: 0,
  }
}

describe('named randomness', () => {
  it('replays the same stream for the same seed', () => {
    const left = new Rng('test:1:0')
    const right = new Rng('test:1:0')
    expect(Array.from({ length: 5 }, () => left.next())).toEqual(
      Array.from({ length: 5 }, () => right.next()),
    )
  })

  it('separates distinct seeds', () => {
    expect(hashSeed('a')).not.toBe(hashSeed('b'))
  })
})

describe('bounded mutation', () => {
  it('emits deterministic candidates from whitelisted genes', () => {
    const first = new Mutator(config).mutate('test', 1, 4)
    const second = new Mutator(config).mutate('test', 1, 4)
    expect(first).toEqual(second)
    expect(first).toHaveLength(4)
    for (const candidate of first) {
      for (const gene of candidate.genes) {
        expect(['param', 'tool']).toContain(gene.kind)
        if (gene.kind === 'param') {
          expect(gene.value).toBeGreaterThanOrEqual(0)
          expect(gene.value).toBeLessThanOrEqual(1)
        }
      }
    }
  })
})

describe('replay evaluation', () => {
  it('scores empty replay sets at zero', () => {
    expect(fitnessOf([]).overall).toBe(0)
  })

  it('penalizes disabling a tool recorded as successful', () => {
    const baseline = replay({
      id: brandString<CandidateId>('keep'),
      domain: 'test',
      generation: 1,
      genes: [{ kind: 'tool', name: 'bash', enabled: true }],
      seed: 'keep',
    }, [episode('bash', false)])
    const disabled = replay({
      id: brandString<CandidateId>('disable'),
      domain: 'test',
      generation: 1,
      genes: [{ kind: 'tool', name: 'bash', enabled: false }],
      seed: 'disable',
    }, [episode('bash', false)])
    expect(disabled.overall).toBeLessThan(baseline.overall)
  })
})

describe('selection', () => {
  it('refuses promotion without evaluations', () => {
    const decision = new Selector(config).select([], 1, 'test', 0)
    expect(decision.promoted).toBe(false)
    expect(decision.winner).toBeUndefined()
    expect(decision.reason).toBe('no-evaluations')
  })

  it('breaks a fitness tie in both id directions', () => {
    const tied = (id: string): Evaluation => ({
      candidate: brandString<CandidateId>(id),
      fitness: { episodes: 1, successRate: 1, errorRate: 0, failedCalls: 0, overall: 0.4 },
    })
    // 'a' sorts before 'b', and the reverse ordering must land on the same id.
    expect(String(new Selector(config).select([tied('b'), tied('a')], 1, 'test', 0).winner)).toBe('a')
    expect(String(new Selector(config).select([tied('a'), tied('b')], 1, 'test', 0).winner)).toBe('a')
  })

  it('promotes a challenger that clears the margin and tie-breaks by id', () => {
    const winner = new Selector(config).select([
      { candidate: brandString<CandidateId>('b'), fitness: { episodes: 1, successRate: 1, errorRate: 0, failedCalls: 0, overall: 0.4 } },
      { candidate: brandString<CandidateId>('a'), fitness: { episodes: 1, successRate: 1, errorRate: 0, failedCalls: 0, overall: 0.4 } },
    ], 1, 'test', 0)
    expect(winner.promoted).toBe(true)
    expect(String(winner.winner)).toBe('a')
  })
})

describe('snapshot determinism', () => {
  // These are the exact values committed in
  // snapshots/session/evolution-observe/session.v4.jsonl. A drift here means the
  // recorded-session fixture must be re-recorded with the new values.
  const snapshotConfig = {
    ...config,
    domains: ['snapshot'],
    population: 4,
    minEpisodes: 1,
    improvementMargin: 0,
    eliteSize: 1,
    params: [{ key: 'weight', min: 0, max: 1 }],
    tools: [],
    seedSalt: 'snapshot',
  }

  it('generates the recorded candidate ids for one cycle', () => {
    expect(new Mutator(snapshotConfig).mutate('snapshot', 1, 4).map(candidate => String(candidate.id)))
      .toEqual([
        'snapshot:snapshot:1:0',
        'snapshot:snapshot:1:1',
        'snapshot:snapshot:1:2',
        'snapshot:snapshot:1:3',
      ])
  })

  it('reproduces the recorded promotion delta', () => {
    const recorded: Episode = {
      id: brandString<EpisodeId>('snapshot:1'),
      sessionId: brandString<SessionId>('s'),
      domain: 'snapshot',
      turn: 1,
      tools: [],
      failedCalls: 0,
      completed: true,
      recordedAt: 0,
    }
    const candidates = new Mutator(snapshotConfig).mutate('snapshot', 1, 4)
    const evaluations = candidates.map(candidate => new ReplayEvaluator().evaluate(candidate, [recorded]))
    const decision = new Selector(snapshotConfig).select(evaluations, 1, 'snapshot', 0)
    expect(decision.promoted).toBe(true)
    expect(String(decision.winner)).toBe('snapshot:snapshot:1:3')
    expect(decision.delta).toBeCloseTo(1.00887147, 8)
  })
})
