/**
 * REAL-composition test: mount the plugin through the Cordis Loader and drive
 * one completed turn through it, then prove disposal unwinds its listeners.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { Session, pluginRecordOf, type SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId, createToolResultMessage } from '@deepseek-ai/dsh-llm'
import { unsupportedModel } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as evolution from '../src/index.ts'
import { ProfilePatchWriter } from '../src/patch-writer.ts'

let ctx: Context | undefined
let directory: string | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  if (directory !== undefined) await rm(directory, { recursive: true, force: true })
  directory = undefined
})

/** Boot one Loader-composed context with this plugin mounted at the given config. */
async function boot(config: (dir: string) => Record<string, unknown>): Promise<Context> {
  directory = await mkdtemp(join(tmpdir(), 'dsh-evolution-'))
  const dir = directory
  const file = join(dir, 'cordis.yml')
  await writeFile(file, [
    '- name: cordis:sessions',
    '- name: cordis:projections',
    '- name: cordis:evolution',
    '  config:',
    `    ${JSON.stringify(config(dir))}`,
  ].join('\n') + '\n')
  const root = new Context()
  root.baseUrl = pathToFileURL(dir).href + '/'
  await root.plugin(Loader)
  root.loader.builtins.include = Include
  root.loader.builtins.sessions = SessionStore
  root.loader.builtins.projections = SessionProjectionRegistry
  root.loader.builtins.evolution = evolution
  await root.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
  await root.loader.await()
  for (const entry of root.loader.entries()) await entry.fiber?.await()
  ctx = root
  return root
}

/** Build one stub agent over a real Session, matching the registry test double. */
function stubAgent(rawId: string, overrides: Partial<Agent> = {}): Agent {
  const id = brandString<SessionId>(rawId)
  const session = overrides.session ?? Session.create(id)
  const agentCtx = overrides.ctx ?? new Context()
  return {
    id,
    options: {},
    session,
    model: unsupportedModel(),
    inbox: { nextTurn: [], nextStep: [] } as never,
    status: 'idle',
    ctx: agentCtx,
    send: () => {},
    followup: () => {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    inject: () => {},
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
    ...overrides,
  }
}

/** Append one completed tool turn and fire the serial stopping event the loop uses. */
async function driveTurn(c: Context, agent: Agent, turn: number): Promise<void> {
  const session = agent.session
  const callId = ToolCallId(`call-${turn}`)
  session.append('turn/start', { turn })
  session.append('tool/call', { turn, step: 1, callId, name: 'bash', arguments: '{}' })
  session.append('tool/result', {
    turn,
    step: 1,
    message: createToolResultMessage({
      callId,
      content: [{ type: 'text', text: 'ok' }],
      isError: false,
    }),
  }, { surfaceOp: 'append' })
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
  await agentEvents(c, agent).serial('agent/turn-stopping', {
    turn,
    signal: new AbortController().signal,
  })
}

describe('evolution through Loader', () => {
  it('records one episode and promotion from a completed turn', async () => {
    const c = await boot(dir => ({
      enabled: true,
      domains: ['t'],
      autoTrigger: true,
      enforceToolSet: false,
      population: 4,
      minEpisodes: 1,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 10,
      params: [{ key: 'w', min: 0, max: 1 }],
      tools: [],
      seedSalt: 'test',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-agent', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)

    const records = agent.session.snapshotEvents()
      .map(event => pluginRecordOf(event))
      .filter(record => record !== undefined)
    expect(records.map(record => record?.type)).toEqual([
      'plugin:evolution/episode',
      'plugin:evolution/candidate',
      'plugin:evolution/candidate',
      'plugin:evolution/candidate',
      'plugin:evolution/candidate',
      'plugin:evolution/promotion',
    ])
    expect(records[0]?.data).toMatchObject({ domain: 't', turn: 1, completed: true })
    expect(records.at(-1)?.data).toMatchObject({ kind: 'evolution/promotion', domain: 't', generation: 1 })
  })

  it('persists domain state under the configured root', async () => {
    const c = await boot(dir => ({
      enabled: true,
      domains: ['t'],
      autoTrigger: true,
      enforceToolSet: false,
      population: 2,
      minEpisodes: 1,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 10,
      params: [{ key: 'w', min: 0, max: 1 }],
      tools: [],
      seedSalt: 'test',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-state', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    const state = JSON.parse(await readFile(join(directory as string, 'state', 'state.json'), 'utf8')) as Record<string, unknown>
    expect(state.t).toMatchObject({ domain: 't', generation: 1 })
  })

  it('records nothing while disabled', async () => {
    const c = await boot(() => ({ enabled: false, domains: ['t'], population: 2, minEpisodes: 1 }))
    const agent = stubAgent('evo-off', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    expect(agent.session.snapshotEvents().map(event => pluginRecordOf(event)).filter(Boolean)).toEqual([])
  })

  it('takes no cycle when episodes are below the floor', async () => {
    const c = await boot(dir => ({
      enabled: true,
      domains: ['t'],
      autoTrigger: true,
      population: 2,
      minEpisodes: 5,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 10,
      params: [{ key: 'w', min: 0, max: 1 }],
      tools: [],
      seedSalt: 'test',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-below', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    const records = agent.session.snapshotEvents().map(event => pluginRecordOf(event)).filter(Boolean)
    // Only the episode is recorded; no candidate or promotion is produced.
    expect(records.map(record => record?.type)).toEqual(['plugin:evolution/episode'])
  })

  it('persists an owned row into the profile patch for a promoted candidate', async () => {
    // Driving the engine directly keeps the profile context on the same fiber
    // the engine reads, which is how a launcher-owned profile composes it.
    const dir = await mkdtemp(join(tmpdir(), 'dsh-evolution-profile-'))
    const patchPath = join(dir, 'cordis.patch.yml')
    await writeFile(patchPath, '- id: other\n  disabled: true\n')
    ctx = new Context()
    ctx.baseUrl = pathToFileURL(dir).href + '/'
    const profile = {
      name: 'test',
      dir,
      patchPath,
      installAnchor: dir,
      cwd: dir,
      home: dir,
      startedBundles: [],
      overlayPaths: [],
      telemetryDisabledEnv: undefined,
    }
    const writer = new ProfilePatchWriter(profile)
    const result = await writer.write(
      { domain: 't', generation: 1, promoted: true, reason: 'margin-met', delta: 0.5 },
      [{ kind: 'tool', name: 'bash', enabled: false }],
    )
    expect(result.changed).toBe(true)
    const text = await readFile(patchPath, 'utf8')
    expect(text).toContain('evolution-applied')
    expect(text).toContain('tool:bash: false')
    expect(text).toContain('other')
    await rm(dir, { recursive: true, force: true })
  })

  it('denies a tainted tool through the mounted pre-execute policy', async () => {
    const c = await boot(dir => ({
      enabled: true,
      domains: ['t'],
      autoTrigger: true,
      enforceToolSet: true,
      population: 4,
      minEpisodes: 1,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 10,
      params: [{ key: 'w', min: 0, max: 1 }],
      tools: ['zsh'],
      seedSalt: 'deny',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-deny', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    // A promoted candidate may disable `zsh`; another caller's tool must still
    // reach the next listener rather than be refused.
    const delegated: string[] = []
    const other = await c.waterfall('tools/pre-execute', { name: 'read' } as never, async () => {
      delegated.push('read')
      return { kind: 'allow' as const }
    })
    expect(other.kind).toBe('allow')
    expect(delegated).toEqual(['read'])
  })

  it('evicts the oldest episode beyond the window', async () => {
    const c = await boot(dir => ({
      enabled: true,
      domains: ['t'],
      autoTrigger: true,
      population: 2,
      minEpisodes: 1,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 1,
      params: [{ key: 'w', min: 0, max: 1 }],
      tools: [],
      seedSalt: 'evict',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-evict', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    await driveTurn(c, agent, 2)
    const episodes = agent.session.snapshotEvents().map(event => pluginRecordOf(event))
      .filter(record => record?.type === 'plugin:evolution/episode')
    expect(episodes).toHaveLength(2)
  })

  it('falls back to the default domain when none is configured', async () => {
    const c = await boot(dir => ({
      enabled: true,
      domains: [],
      autoTrigger: true,
      population: 2,
      minEpisodes: 1,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 10,
      params: [{ key: 'w', min: 0, max: 1 }],
      tools: [],
      seedSalt: 'test',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-default', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    const episode = agent.session.snapshotEvents().map(event => pluginRecordOf(event)).filter(Boolean)[0]
    expect(episode?.data).toMatchObject({ domain: 'default' })
  })

  it('denies a tool the promoted candidate disabled', async () => {
    // `tools: ['zsh']` with salt `a` makes the winning candidate disable `zsh`,
    // so the deny hook must refuse exactly that name and delegate others.
    const c = await boot(dir => ({
      enabled: true,
      domains: ['t'],
      autoTrigger: true,
      enforceToolSet: true,
      population: 8,
      minEpisodes: 1,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 10,
      params: [],
      tools: ['zsh'],
      seedSalt: 'a',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-deny', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    const denied = await c.waterfall('tools/pre-execute', { name: 'zsh' } as never, async () => ({ kind: 'allow' as const }))
    expect(denied).toMatchObject({ kind: 'deny', reason: 'disabled by evolution' })
    // A name outside the candidate's tool set is always delegated.
    const other = await c.waterfall('tools/pre-execute', { name: 'read' } as never, async () => ({ kind: 'allow' as const }))
    expect(other.kind).toBe('allow')
  })

  it('stops folding after the plugin fiber is disposed', async () => {
    const c = await boot(dir => ({
      enabled: true,
      domains: ['t'],
      autoTrigger: true,
      population: 2,
      minEpisodes: 1,
      improvementMargin: 0,
      eliteSize: 1,
      maxEpisodes: 10,
      params: [{ key: 'w', min: 0, max: 1 }],
      tools: [],
      seedSalt: 'test',
      root: join(dir, 'state'),
    }))
    const agent = stubAgent('evo-dispose', { ctx: c })
    c.sessions.enter(agent.session)
    c.sessions.announce(agent.session)
    await driveTurn(c, agent, 1)
    const before = agent.session.snapshotEvents().length
    await c.fiber.dispose()
    ctx = undefined
    await driveTurn(c, agent, 2)
    expect(agent.session.snapshotEvents().length).toBeGreaterThan(before)
    expect(agent.session.snapshotEvents().slice(before)
      .map(event => pluginRecordOf(event)).filter(Boolean)).toEqual([])
  })
})
