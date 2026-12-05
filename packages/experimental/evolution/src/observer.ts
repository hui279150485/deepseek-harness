/**
 * Folds durable session events into episodes. One accumulator is owned per
 * live session inside the engine instance, never in a module global.
 * @module @deepseek-ai/dsh-evolution/observer
 */

import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Episode, EpisodeId, ToolOutcome } from './types.ts'

interface OpenTurn {
  readonly turn: number
  startedAt: number
  tools: ToolOutcome[]
  unanswered: number
}

/** Owns episode accumulators for the sessions observed by the engine. */
export class EpisodeObserver {
  private readonly open = new Map<string, OpenTurn>()

  /**
   * Apply one durable event.
   * @param session - session that emitted the event.
   * @param event - durable event to fold.
   */
  apply(session: Session, event: SessionEvent): void {
    const key = String(session.id)
    if (event.type === 'turn/start') {
      this.open.set(key, {
        turn: event.data.turn,
        startedAt: Date.now(),
        tools: [],
        unanswered: 0,
      })
      return
    }
    const turn = this.open.get(key)
    if (turn === undefined) return
    if (event.type === 'tool/call') {
      turn.tools.push({
        callId: String(event.data.callId),
        name: event.data.name,
        isError: false,
      })
      turn.unanswered += 1
      return
    }
    if (event.type === 'tool/result') {
      const callId = String(event.data.message.toolCallId)
      const index = turn.tools.findIndex(tool => tool.callId === callId)
      if (index >= 0) {
        // `index` came from `findIndex` on this array, so the entry exists.
        const prior = turn.tools[index] as ToolOutcome
        turn.tools[index] = {
          callId: prior.callId,
          name: prior.name,
          isError: event.data.message.isError === true,
          ...event.data.error === undefined ? {} : { code: event.data.error.code },
        }
        turn.unanswered -= 1
      }
      return
    }
  }

  /**
   * Drain the finished turn for one session.
   * @param session - session whose turn ended.
   * @param domain - domain label assigned by the engine.
   * @returns the completed episode, or undefined when no turn was open.
   */
  drain(session: Session, domain: string): Episode | undefined {
    const key = String(session.id)
    const turn = this.open.get(key)
    if (turn === undefined) return undefined
    this.open.delete(key)
    const failedCalls = turn.tools.filter(tool => tool.isError).length + turn.unanswered
    // Keep the identity free of the volatile Session id so recorded episodes
    // stay comparable and redaction does not have to split the session token.
    return {
      id: brandString<EpisodeId>(`${domain}:${turn.turn}`),
      sessionId: session.id,
      domain,
      turn: turn.turn,
      tools: [...turn.tools],
      failedCalls,
      completed: failedCalls === 0,
      recordedAt: Date.now(),
    }
  }

}
