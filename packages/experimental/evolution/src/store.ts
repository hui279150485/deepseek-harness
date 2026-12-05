/**
 * On-disk lineage state. Writes are atomic and reader-isolated; the root is
 * configurable and never hard-coded in a plugin constant.
 * @module @deepseek-ai/dsh-evolution/store
 */

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic, withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { dshPath, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import type { Config } from './config.ts'
import type { DomainState } from './types.ts'

/** Owns the persisted lineage state for all domains. */
export class StateStore {
  /** Root directory under which state is kept. */
  readonly directory: string
  /** Path of the state JSON file. */
  readonly filename: string

  /** @param config - validated engine configuration. */
  constructor(config: Config) {
    this.directory = config.root ?? dshPath({
      category: 'data',
      dshHome: config.dshHome ?? resolveDshHome(),
    }, 'evolution')
    this.filename = join(this.directory, 'state.json')
  }

  /**
   * Load all persisted domain states.
   * @returns all persisted domain states, or an empty record before the first write.
   */
  async read(): Promise<Record<string, DomainState>> {
    try {
      const text = await readFile(this.filename, 'utf8')
      const value: unknown = JSON.parse(text)
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
      return value as Record<string, DomainState>
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      throw error
    }
  }

  /**
   * Commit one domain state under a cross-process lock.
   * @param state - state to persist.
   */
  async write(state: DomainState): Promise<void> {
    // `withFileLock` requires the parent directory to exist for its lock file.
    await mkdir(this.directory, { recursive: true })
    await withFileLock(this.filename, async () => {
      const all = await this.read()
      all[state.domain] = state
      await writeFileAtomic(
        this.filename,
        `${JSON.stringify(all, null, 2)}\n`,
        { mode: 0o600 },
      )
    })
  }
}
