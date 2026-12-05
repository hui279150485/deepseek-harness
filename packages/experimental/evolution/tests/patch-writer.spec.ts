/** Behavior tests for profile patch persistence. */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { EVOLUTION_ROW_ID, ProfilePatchWriter } from '../src/patch-writer.ts'
import type { Decision, Gene } from '../src/index.ts'

const directories: string[] = []

async function fixture(): Promise<ProfileContext> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-evolution-'))
  directories.push(dir)
  const patchPath = join(dir, 'cordis.patch.yml')
  await writeFile(patchPath, '# header\n- id: other\n  disabled: true\n', 'utf8')
  return {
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
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

const decision: Decision = {
  domain: 'test',
  generation: 3,
  promoted: true,
  reason: 'margin-met',
  delta: 0.1,
}

describe('ProfilePatchWriter', () => {
  it('adds one owned row with bounded tool booleans', async () => {
    const profile = await fixture()
    const genes: Gene[] = [
      { kind: 'tool', name: 'bash', enabled: false },
      { kind: 'tool', name: 'read', enabled: true },
    ]
    const result = await new ProfilePatchWriter(profile).write(decision, genes)
    expect(result.changed).toBe(true)
    const text = await readFile(profile.patchPath, 'utf8')
    expect(text).toContain(`id: ${EVOLUTION_ROW_ID}`)
    expect(text).toContain('generation: 3')
    expect(text).toContain('tool:bash: false')
    expect(text).toContain('tool:read: true')
    expect(text).toContain('# header')
  })

  it('replaces the owned row on a later generation', async () => {
    const profile = await fixture()
    const writer = new ProfilePatchWriter(profile)
    await writer.write(decision, [{ kind: 'tool', name: 'bash', enabled: false }])
    await writer.write({ ...decision, generation: 4 }, [{ kind: 'tool', name: 'bash', enabled: true }])
    const text = await readFile(profile.patchPath, 'utf8')
    expect(text.match(new RegExp(`id: ${EVOLUTION_ROW_ID}`, 'g'))).toHaveLength(1)
    expect(text).toContain('generation: 4')
    expect(text).toContain('tool:bash: true')
  })
})
