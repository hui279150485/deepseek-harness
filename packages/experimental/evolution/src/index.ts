/**
 * Deterministic model-free evolution engine.
 *
 * Observations come from durable session events, mutation is bounded to
 * configured parameters and tool toggles, evaluation replays recorded
 * episodes without a model, and winners are persisted to the active profile
 * patch. Every step is pure code driven by a named seed.
 *
 * The engine is a plain function plugin: it contributes listeners and effects
 * only. It deliberately exposes no `ctx` service and no live Cordis event, so
 * it adds no catalog surface; all observable output is durable plugin records.
 * @module @deepseek-ai/dsh-evolution
 */

import type { Context } from '@deepseek-ai/cordis'
import { Config } from './config.ts'
import { Engine } from './engine.ts'

/** Plugin identity. */
export const name = 'evolution'

/**
 * Services this plugin observes. It reads sessions from the `session/event`
 * and `agent/turn-stopping` payloads it already receives, so it injects none:
 * an unused injection would only delay activation behind a service it never
 * reads.
 */
export const inject: readonly string[] = []

/**
 * Plugin entry: mount one engine on the owning fiber.
 * @param ctx - owning context.
 * @param config - native config.
 */
export function apply(ctx: Context, config: Config): void {
  new Engine(ctx, Config(config)).mount()
}

/** Native config schema consumed by the Loader. */
export { Config }

export type * from './types.ts'
export type * from './domain.ts'
