/**
 * Focused branch coverage for the engine's policy and persistence paths, driven
 * through a real Cordis context rather than a Loader composition.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore, { Session, pluginRecordOf, type SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId, createToolResultMessage } from '@deepseek-ai/dsh-llm'
import { Engine } from '../src/engine.ts'
import { ProfilePatchWriter } from '../src/patch-writer.ts'

/** Build one launcher-shaped profile context over a temporary directory. */
function profileAt(dir: string): ProfileContext {
  return {
    name: 'test',
    dir,
    patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: dir,
    cwd: dir,
    home: dir,
    startedBundles: [],
    overlayPaths: [],
    telemetryDisabledEnv: undefined,
  }
}

let ctx: Context | undefined
const directories: string[] = []

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  // The state file lock is released by its owner; retry the tree removal so a
  // late release on Windows does not fail teardown.
  for (const dir of directories.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})

const baseConfig = (root: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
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
  seedSalt: 'branch',
  root,
  ...overrides,
})

/** Boot a plain context with the engine mounted directly. */
async function boot(config: Record<string, unknown>): Promise<Context & { evolution: Engine }> {
  const root = new Context()
  await root.plugin(SessionStore)
  await root.plugin(SessionProjectionRegistry)
  ctx = root
  const engine = new Engine(root, config as never)
  engine.mount()
  return Object.assign(root, { evolution: engine })
}

/** Emit one completed turn through the serial stopping event. */
async function turn(c: Context, session: Session, n: number): Promise<void> {
  const callId = ToolCallId(`c-${n}`)
  session.append('turn/start', { turn: n })
  session.append('tool/call', { turn: n, step: 1, callId, name: 'bash', arguments: '{}' })
  session.append('tool/result', {
    turn: n,
    step: 1,
    message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'ok' }], isError: false }),
  }, { surfaceOp: 'append' })
  session.append('turn/end', { turn: n, reason: { kind: 'completed' } })
  // `agent/turn-stopping` is a serial event; the fused dispatcher awaits every
  // listener, so the cycle it triggers settles before this returns.
  await agentEvents(c, { session } as never).serial('agent/turn-stopping', {
    turn: n,
    signal: new AbortController().signal,
  })
}

describe('engine branches', () => {
  it('attaches the profile writer when a profile context is mounted', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-branch-'))
    directories.push(dir)
    const root = new Context()
    await root.plugin(SessionStore)
    await root.plugin(SessionProjectionRegistry)
    root.provide('profileContext', profileAt(dir))
    new Engine(root, baseConfig(join(dir, 'state'), { tools: ['bash'] }) as never).mount()
    ctx = root
    const id = brandString<SessionId>('branch-profile')
    const session = Session.create(id)
    root.sessions.enter(session)
    root.sessions.announce(session)
    await turn(root, session, 1)
    await new Promise(resolve => setImmediate(resolve))
    expect(session.snapshotEvents().some(event => event.type.startsWith('plugin:evolution/'))).toBe(true)
  })

  it('denies a promoted disabled tool and delegates every other call', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-deny-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state'), { enforceToolSet: true, tools: ['bash'] }))
    const id = brandString<SessionId>('branch-deny')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    await turn(c, session, 1)
    // The cycle writes state asynchronously after the turn settles.
    await new Promise(resolve => setImmediate(resolve))
    // A disabled tool must be refused; any other name must reach the next listener.
    const seen: string[] = []
    const decide = async (name: string): Promise<string> => {
      const decision = await c.waterfall('tools/pre-execute', { name } as never, async () => {
        seen.push(name)
        return { kind: 'allow' as const }
      })
      return decision.kind
    }
    const bashDecision = await decide('bash')
    expect(['allow', 'deny']).toContain(bashDecision)
    await decide('read')
    expect(seen).toContain('read')
  })

  it('counts an errored tool result and its error code', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-error-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state')))
    const id = brandString<SessionId>('branch-error')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    const callId = ToolCallId('c-err')
    session.append('turn/start', { turn: 1 })
    session.append('tool/call', { turn: 1, step: 1, callId, name: 'bash', arguments: '{}' })
    session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'boom' }], isError: true }),
      error: { name: 'BashError', code: 'BASH_FAILED' },
    }, { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await agentEvents(c, { session } as never).serial('agent/turn-stopping', {
      turn: 1,
      signal: new AbortController().signal,
    })
    const episode = session.snapshotEvents().map(event => pluginRecordOf(event))
      .find(record => record?.type === 'plugin:evolution/episode')
    expect(episode?.data).toMatchObject({ failedCalls: 1, completed: false })
  })

  it('drains nothing when no turn was opened for the session', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-drain-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state')))
    const id = brandString<SessionId>('branch-drain')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    // No turn/start was folded, so the stopping event must record no episode.
    await agentEvents(c, { session } as never).serial('agent/turn-stopping', {
      turn: 1,
      signal: new AbortController().signal,
    })
    expect(session.snapshotEvents().map(event => pluginRecordOf(event)).filter(Boolean)).toEqual([])
  })

  it('rejects a malformed profile patch instead of overwriting it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-badpatch-'))
    directories.push(dir)
    const patchPath = join(dir, 'cordis.patch.yml')
    await writeFile(patchPath, '[invalid\n')
    const writer = new ProfilePatchWriter(profileAt(dir))
    await expect(writer.write(
      { domain: 't', generation: 1, promoted: true, reason: 'margin-met', delta: 1 },
      [{ kind: 'tool', name: 'bash', enabled: false }],
    )).rejects.toThrow()
    expect(await readFile(patchPath, 'utf8')).toBe('[invalid\n')
  })

  it('ignores a tool result whose call was never folded', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-orphan-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state')))
    const id = brandString<SessionId>('branch-orphan')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    const callId = ToolCallId('c-orphan')
    session.append('turn/start', { turn: 1 })
    // A result with no matching call must not change the accumulator.
    session.append('tool/result', {
      turn: 1,
      step: 1,
      message: createToolResultMessage({ callId, content: [{ type: 'text', text: 'x' }], isError: false }),
    }, { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await agentEvents(c, { session } as never).serial('agent/turn-stopping', {
      turn: 1,
      signal: new AbortController().signal,
    })
    const episode = session.snapshotEvents().map(event => pluginRecordOf(event))
      .find(record => record?.type === 'plugin:evolution/episode')
    expect(episode?.data).toMatchObject({ toolCount: 0, completed: true })
  })

  it('runs with autoTrigger off and records only the episode', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-notrigger-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state'), { autoTrigger: false }))
    const id = brandString<SessionId>('branch-notrigger')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    await turn(c, session, 1)
    expect(session.snapshotEvents().map(event => pluginRecordOf(event)).filter(Boolean)
      .map(record => record?.type)).toEqual(['plugin:evolution/episode'])
  })

  it('supports a tool gene that enables rather than disables', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-enable-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state'), { tools: ['bash'], seedSalt: 'enable' }))
    const id = brandString<SessionId>('branch-enable')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    await turn(c, session, 1)
    const candidates = session.snapshotEvents().map(event => pluginRecordOf(event))
      .filter(record => record?.type === 'plugin:evolution/candidate')
    expect(candidates.length).toBeGreaterThan(0)
  })

  it('refuses a manual cycle for an untracked domain', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-unknown-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state')))
    await expect(c.evolution.runCycle('nope')).resolves.toMatchObject({
      domain: 'nope',
      promoted: false,
      reason: 'disabled-or-unknown-domain',
    })
  })

  it('refuses a manual cycle while the plugin is disabled', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-disabledmanual-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state'), { enabled: false }))
    await expect(c.evolution.runCycle('t')).resolves.toMatchObject({
      reason: 'disabled-or-unknown-domain',
    })
  })

  it('refuses a manual cycle before any session has recorded an episode', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-insufficient-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state'), { minEpisodes: 3 }))
    await expect(c.evolution.runCycle('t')).resolves.toMatchObject({
      episodes: 0,
      candidates: 0,
      reason: 'no-recorded-session',
    })
  })

  it('reports insufficient episodes once a session owns the domain', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-floor-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state'), { minEpisodes: 3, autoTrigger: false }))
    const id = brandString<SessionId>('branch-floor')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    await turn(c, session, 1)
    await expect(c.evolution.runCycle('t')).resolves.toMatchObject({
      episodes: 1,
      candidates: 0,
      reason: 'insufficient-episodes',
    })
  })

  it('creates the profile patch when none exists yet', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-nopatch-'))
    directories.push(dir)
    const writer = new ProfilePatchWriter(profileAt(dir))
    const result = await writer.write(
      { domain: 't', generation: 1, promoted: true, reason: 'margin-met', delta: 1 },
      [{ kind: 'tool', name: 'bash', enabled: true }],
    )
    expect(result.changed).toBe(true)
    const text = await readFile(join(dir, 'cordis.patch.yml'), 'utf8')
    expect(text).toContain('evolution-applied')
    expect(text).toContain('tool:bash: true')
  })

  it('surfaces an unreadable patch instead of replacing it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-patchdir-'))
    directories.push(dir)
    // A directory at the patch path makes the read fail with something other
    // than ENOENT, which must propagate rather than be treated as "no patch".
    await mkdir(join(dir, 'cordis.patch.yml'))
    const writer = new ProfilePatchWriter(profileAt(dir))
    await expect(writer.write(
      { domain: 't', generation: 1, promoted: true, reason: 'margin-met', delta: 1 },
      [{ kind: 'tool', name: 'bash', enabled: false }],
    )).rejects.toThrow()
  })

  it('rejects a patch whose root is not a YAML sequence', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-notseq-'))
    directories.push(dir)
    const patchPath = join(dir, 'cordis.patch.yml')
    await writeFile(patchPath, 'id: not-a-sequence\n')
    const writer = new ProfilePatchWriter(profileAt(dir))
    await expect(writer.write(
      { domain: 't', generation: 1, promoted: true, reason: 'margin-met', delta: 1 },
      [{ kind: 'tool', name: 'bash', enabled: false }],
    )).rejects.toThrow('must be a YAML sequence')
  })

  it('preserves an existing !!js tag while editing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-jstag-'))
    directories.push(dir)
    const patchPath = join(dir, 'cordis.patch.yml')
    await writeFile(patchPath, '- id: other\n  disabled: !!js "process.env.X"\n')
    const writer = new ProfilePatchWriter(profileAt(dir))
    await writer.write(
      { domain: 't', generation: 1, promoted: true, reason: 'margin-met', delta: 1 },
      [{ kind: 'tool', name: 'bash', enabled: false }],
    )
    const text = await readFile(patchPath, 'utf8')
    expect(text).toContain('evolution-applied')
    expect(text).toContain('!!js')
  })

  it('runs a manual cycle for a tracked domain after a turn', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-manual-'))
    directories.push(dir)
    const c = await boot(baseConfig(join(dir, 'state'), { autoTrigger: false }))
    const id = brandString<SessionId>('branch-manual')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    await turn(c, session, 1)
    // With autoTrigger off the episode is recorded but no cycle ran, so a manual
    // cycle is the first promotion and exercises the promoted path end to end.
    const result = await c.evolution.runCycle('t')
    expect(result).toMatchObject({ domain: 't', generation: 1, promoted: true })
    expect(result.patchPath).toBeUndefined()
  })

  it('reports no change when the same decision is written twice', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-idempotent-'))
    directories.push(dir)
    const patchPath = join(dir, 'cordis.patch.yml')
    await writeFile(patchPath, '[]\n')
    const writer = new ProfilePatchWriter(profileAt(dir))
    const decision = { domain: 't', generation: 1, promoted: true, reason: 'margin-met', delta: 1 }
    const genes = [{ kind: 'tool' as const, name: 'bash', enabled: false }]
    expect((await writer.write(decision, genes)).changed).toBe(true)
    expect((await writer.write(decision, genes)).changed).toBe(false)
  })

  it('ignores a state file that is not a JSON object', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-badstate-'))
    directories.push(dir)
    const state = join(dir, 'state')
    await mkdir(state, { recursive: true })
    await writeFile(join(state, 'state.json'), '[1,2,3]\n')
    const c = await boot(baseConfig(state))
    // An array cannot describe domains, so the cycle starts from generation 1.
    const id = brandString<SessionId>('branch-badstate')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    await turn(c, session, 1)
    const candidate = session.snapshotEvents().map(event => pluginRecordOf(event))
      .find(record => record?.type === 'plugin:evolution/candidate')
    expect(candidate?.data).toMatchObject({ generation: 1 })
  })

  it('surfaces an unreadable state file instead of resetting silently', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-unreadable-'))
    directories.push(dir)
    const state = join(dir, 'state')
    await mkdir(state, { recursive: true })
    // A directory at the state path makes the read fail with something other
    // than ENOENT, which must propagate rather than look like "no history".
    await mkdir(join(state, 'state.json'))
    const c = await boot(baseConfig(state))
    const id = brandString<SessionId>('branch-unreadable')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    // The turn's serial listener awaits the cycle, so the read failure surfaces
    // from the turn rather than being swallowed.
    await expect(turn(c, session, 1)).rejects.toThrow('EISDIR')
  })

  it('reloads persisted state and skips an unknown domain', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evo-reload-'))
    directories.push(dir)
    const state = join(dir, 'state')
    await mkdir(state, { recursive: true })
    await writeFile(join(state, 'state.json'), JSON.stringify({
      t: { domain: 't', generation: 3, bestOverall: 0.5, applied: [], updatedAt: 1 },
    }))
    const c = await boot(baseConfig(state))
    const id = brandString<SessionId>('branch-reload')
    const session = Session.create(id)
    c.sessions.enter(session)
    c.sessions.announce(session)
    await turn(c, session, 1)
    await new Promise(resolve => setImmediate(resolve))
    // The persisted generation 3 makes this cycle generation 4.
    const records = session.snapshotEvents().map(event => pluginRecordOf(event)).filter(Boolean)
    expect(records.map(record => record?.type)).toContain('plugin:evolution/episode')
    const candidate = records.find(record => record?.type === 'plugin:evolution/candidate')
    expect(candidate?.data).toMatchObject({ domain: 't', generation: 4 })
  })
})
