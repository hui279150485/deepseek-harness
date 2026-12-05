/**
 * Model-free candidate scoring. A candidate is evaluated by replaying recorded
 * episodes through its tool policy. Disabled tools turn their recorded
 * outcomes into failures; parameter genes add a small bounded, deterministic
 * bias. The replay is a pure function of episode and candidate, so equal
 * inputs always score identically. No model is called and no Agent is created.
 * @module @deepseek-ai/dsh-evolution/evaluator
 */

import type { Candidate, Episode, Evaluation, Fitness, Gene, ToolOutcome } from './types.ts'

/**
 * Compute fitness from a set of episodes.
 * @param episodes - episodes to score.
 * @returns aggregate success, error, and overall quality.
 */
export function fitnessOf(episodes: readonly Episode[]): Fitness {
  if (episodes.length === 0) {
    return { episodes: 0, successRate: 0, errorRate: 1, failedCalls: 0, overall: 0 }
  }
  let failed = 0
  let calls = 0
  let completed = 0
  for (const episode of episodes) {
    failed += episode.failedCalls
    calls += episode.tools.length
    if (episode.completed) completed += 1
  }
  const successRate = completed / episodes.length
  const errorRate = calls === 0 ? 0 : failed / calls
  return {
    episodes: episodes.length,
    successRate,
    errorRate,
    failedCalls: failed,
    overall: successRate - errorRate * 0.5,
  }
}

/**
 * Tool names a candidate disables.
 * @param genes - candidate genes.
 * @returns the set of disabled tool names.
 */
export function disabledToolsOf(genes: readonly Gene[]): ReadonlySet<string> {
  return new Set(genes.flatMap(gene =>
    gene.kind === 'tool' && !gene.enabled ? [gene.name] : []))
}

/** Parameter bias: a small deterministic contribution from finite parameters. */
function parameterBias(genes: readonly Gene[]): number {
  let sum = 0
  let count = 0
  for (const gene of genes) {
    if (gene.kind !== 'param' || !Number.isFinite(gene.value)) continue
    sum += gene.value
    count += 1
  }
  return count === 0 ? 0 : (sum / count) * 0.01
}

/**
 * Project one tool outcome through a candidate's deny list.
 * @param tool - recorded outcome.
 * @param disabled - tools the candidate disables.
 * @returns the projected outcome.
 */
export function projectTool(tool: ToolOutcome, disabled: ReadonlySet<string>): ToolOutcome {
  if (!disabled.has(tool.name)) return tool
  return { ...tool, isError: true, code: 'EVOLUTION_TOOL_DISABLED' }
}

/**
 * Replay one candidate against recorded episodes.
 * @param candidate - candidate under evaluation.
 * @param episodes - recorded episodes forming the replay set.
 * @returns the candidate's fitness.
 */
export function replay(candidate: Candidate, episodes: readonly Episode[]): Fitness {
  const disabled = disabledToolsOf(candidate.genes)
  const projected = episodes.map((episode): Episode => {
    const tools = episode.tools.map(tool => projectTool(tool, disabled))
    const failedCalls = tools.filter(tool => tool.isError).length
    return {
      ...episode,
      tools,
      failedCalls,
      completed: failedCalls === 0,
    }
  })
  const base = fitnessOf(projected)
  return { ...base, overall: base.overall + parameterBias(candidate.genes) }
}

/** Evaluates candidates by replaying recorded episodes. */
export class ReplayEvaluator {
  /**
   * Evaluate one candidate by replaying recorded episodes.
   * @param candidate - candidate to evaluate.
   * @param episodes - replay set.
   * @returns the candidate's evaluation.
   */
  evaluate(candidate: Candidate, episodes: readonly Episode[]): Evaluation {
    // `replay` is a pure projection of its inputs and cannot throw, so there is
    // no failure branch to report here.
    return { candidate: candidate.id, fitness: replay(candidate, episodes) }
  }
}
