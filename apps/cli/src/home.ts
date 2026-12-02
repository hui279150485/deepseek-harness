/**
 * Launcher-level user-data root selection. `--home <dir>` points the whole
 * harness — configuration, sessions, credentials, profiles, skills — at one
 * directory, and `--bot <name>` gives every bot its own complete home under the
 * bots root, so several bots run side by side with independent configuration
 * and independent saves.
 * @module @deepseek-ai/dsh/bin/home
 */

import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defaultDshHome, DSH_HOME_ENV, expandHomePath, resolveDshHome } from '@deepseek-ai/dsh-home-paths'

/** Directory under the default home that holds one complete home per bot. */
export const DSH_BOTS_DIR_NAME = 'bots'

/** Environment variable that relocates the bots root. */
export const DSH_BOTS_ROOT_ENV = 'DSH_BOTS_ROOT'

/** Environment variable that records the selected bot name for the running process. */
export const DSH_BOT_ENV = 'DSH_BOT'

/** The directories one bot name addresses. */
export interface BotHome {
  /** The validated bot name (`root`'s child directory name). */
  bot: string
  /** Directory holding every bot home. */
  root: string
  /** This bot's complete harness home. */
  home: string
}

/** Root selection carried by one launcher invocation. */
export interface HomeSelection {
  /** Explicit harness home; highest precedence. */
  home?: string | undefined
  /** Bot name; addresses `<bots root>/<name>` as the harness home. */
  bot?: string | undefined
}

/**
 * Resolve the bots root: `$DSH_BOTS_ROOT`, else `<default home>/bots`.
 * @param env - environment mapping to read; defaults to the process environment.
 * @returns the normalized absolute bots root.
 */
export function resolveBotsRoot(env: Record<string, string | undefined> = process.env): string {
  const configured = env[DSH_BOTS_ROOT_ENV]
  const selected = configured !== undefined && configured.trim().length > 0
    ? configured
    : join(defaultDshHome(), DSH_BOTS_DIR_NAME)
  return resolve(expandHomePath(selected))
}

/**
 * Validate one bot name: a single directory name, never a path.
 * @param name - the name as typed.
 * @returns the trimmed name.
 * @throws when the name is empty or carries a path separator, drive colon, or is `.`/`..`.
 */
export function assertBotName(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length === 0) throw new Error('--bot needs a name')
  if (trimmed === '.' || trimmed === '..' || /[\\/:*?"<>|]/.test(trimmed)) {
    throw new Error(`--bot "${name}" must be a single directory name, not a path`)
  }
  return trimmed
}

/**
 * Resolve the complete home a bot name addresses, without touching the filesystem.
 * @param name - the bot name.
 * @param env - environment mapping to read; defaults to the process environment.
 * @returns the bot's root and home.
 */
export function resolveBotHome(name: string, env: Record<string, string | undefined> = process.env): BotHome {
  const bot = assertBotName(name)
  const root = resolveBotsRoot(env)
  return { bot, root, home: join(root, bot) }
}

/**
 * Apply the launcher's root selection to this process before any path
 * resolution. `--bot` wins over `--home`; the chosen root is exported as
 * `DSH_HOME` for every package that resolves its own data path, and created so
 * first use needs no separate initialization step.
 * @param selection - the launcher flags, already validated for exclusivity.
 * @param env - environment mapping to write; defaults to the process environment.
 * @returns the absolute harness home this process will use.
 */
export function applyHomeSelection(
  selection: HomeSelection, env: Record<string, string | undefined> = process.env,
): string {
  const { home, bot } = selection
  if (bot !== undefined) {
    const resolved = resolveBotHome(bot, env)
    mkdirSync(resolved.home, { recursive: true })
    env[DSH_HOME_ENV] = resolved.home
    env[DSH_BOT_ENV] = resolved.bot
    return resolved.home
  }
  if (home !== undefined) {
    const absolute = resolve(expandHomePath(home))
    mkdirSync(absolute, { recursive: true })
    env[DSH_HOME_ENV] = absolute
    delete env[DSH_BOT_ENV]
    return absolute
  }
  delete env[DSH_BOT_ENV]
  return resolveDshHome(undefined, env)
}
