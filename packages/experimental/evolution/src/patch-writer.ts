/**
 * Writes the learned tool set into the profile patch with a comment-preserving
 * YAML edit and a file lock. Only a bounded set of booleans is written; the
 * engine never edits its own code or the agent loop.
 * @module @deepseek-ai/dsh-evolution/patch-writer
 */

import { mkdir, readFile } from 'node:fs/promises'
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { writeFileAtomic, withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { isMap, isSeq, parseDocument } from 'yaml'
import type { Decision, Gene } from './types.ts'

/** Row id the evolution engine owns in the profile patch. */
export const EVOLUTION_ROW_ID = 'evolution-applied'

/** Result of one patch write. */
export interface PatchResult {
  readonly path: string
  readonly changed: boolean
}

/** Applies learned tool decisions to the active profile patch. */
export class ProfilePatchWriter {
  /** @param profile - launcher-owned profile context. */
  constructor(private readonly profile: ProfileContext) {}

  /**
   * Apply learned tool decisions to the profile patch.
   * @param decision - accepted promotion.
   * @param genes - genes to persist.
   * @returns the patch path and whether the file changed.
   */
  async write(decision: Decision, genes: readonly Gene[]): Promise<PatchResult> {
    const filename = this.profile.patchPath
    // `withFileLock` requires the parent directory to exist for its lock file.
    await mkdir(this.profile.dir, { recursive: true })
    return withFileLock(filename, async () => {
      let text: string
      try {
        text = await readFile(filename, 'utf8')
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        text = '[]\n'
      }
      const document = parseDocument(text, {
        customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
      })
      const error = document.errors[0]
      if (error !== undefined) throw new Error(`Profile patch is not valid YAML: ${error.message}`)
      if (!isSeq(document.contents)) throw new Error('Profile patch must be a YAML sequence')
      const items = document.contents.items
      const index = items.findIndex((item, at) =>
        isMap(item) && document.getIn([at, 'id']) === EVOLUTION_ROW_ID && !item.has('insert'))
      const config: Record<string, boolean> = {}
      for (const gene of genes) {
        if (gene.kind === 'tool') config[`tool:${gene.name}`] = gene.enabled
      }
      const next = {
        id: EVOLUTION_ROW_ID,
        disabled: false,
        config: {
          domain: decision.domain,
          generation: decision.generation,
          ...config,
        },
      }
      if (index >= 0) {
        document.setIn([index], next)
      } else {
        document.addIn([], next)
      }
      const output = document.toString()
      if (output === text) return { path: filename, changed: false }
      await writeFileAtomic(filename, output, { mode: 0o600 })
      return { path: filename, changed: true }
    })
  }
}
