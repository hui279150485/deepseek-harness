/**
 * Runtime product name: the string every surface shows as "this application's
 * name". Resolution order, first non-empty wins:
 *
 * 1. the browser's own override (`localStorage`, written by the settings row
 *    and by `setBrandName`) — lets one user rename the product without a
 *    rebuild and without touching the Host;
 * 2. the Host projection `globalThis.__DSH_BRAND__`, injected into the served
 *    index before any plugin starts (see the package's Host half) — this is
 *    the deployment-wide brand;
 * 3. the build-time `DSH_CLIENT_TITLE` baked into local/official artifacts;
 * 4. the caller's locale fallback (`brand.localBuild`).
 *
 * Every read goes through {@link readBrandName}, so a rename reaches the
 * window title and the sidebar on the next render — no reload.
 * @module @deepseek-ai/dsh-client-ui-layout/brand
 */
import { useSyncExternalStore } from 'react'

/** `localStorage` key holding this browser's product-name override. */
export const BRAND_NAME_STORAGE_KEY = 'dsh.brand.name'

/** Host-projected brand shape (`globalThis.__DSH_BRAND__`). */
export interface InjectedBrand {
  /** Product name; absent or empty keeps the build-time title. */
  name?: string
}

/** Custom event announcing a rename to every mounted surface. */
const BRAND_CHANGE_EVENT = 'dsh:brand-change'

/** Mounted subscribers of {@link subscribeBrandName}. */
const listeners = new Set<() => void>()

/** Last resolved value, so `useSyncExternalStore` sees a stable snapshot. */
let snapshot: string | undefined

/** Whether this host delivered the rename event to local subscribers. */
let bridged = false

/** Transient storage failures must never break the shell. */
function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

/** Read the host-projected name without trusting its shape. */
function injectedName(): string {
  const injected = (globalThis as { __DSH_BRAND__?: InjectedBrand }).__DSH_BRAND__
  return typeof injected?.name === 'string' ? injected.name.trim() : ''
}

/** Read this browser's override. */
function storedName(): string {
  const value = storage()?.getItem(BRAND_NAME_STORAGE_KEY)
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Resolve the product name currently in force.
 * @returns the winning name, or `''` when the caller should fall back to its locale copy.
 */
export function readBrandName(): string {
  const resolved = storedName() || injectedName() || (process.env.DSH_CLIENT_TITLE ?? '').trim()
  snapshot = resolved
  return resolved
}

/** Snapshot reader for `useSyncExternalStore`; caches until a change notification. */
function getSnapshot(): string {
  return snapshot ?? readBrandName()
}

/**
 * Notify every mounted surface, exactly once per rename.
 * @param announce - whether an already-bridged host carries the notification
 *   through its change event, including to other tabs.
 */
function notify(announce: boolean): void {
  snapshot = undefined
  if (!announce || !bridged) {
    for (const listener of [...listeners]) listener()
    return
  }
  try {
    globalThis.dispatchEvent(new Event(BRAND_CHANGE_EVENT))
  } catch {
    /* a host without an event target still owes its subscribers this notification */
    for (const listener of [...listeners]) listener()
  }
}

/**
 * Rename the product in this browser.
 * @param name - the new name; surrounding whitespace is trimmed, an empty value clears the override.
 * @returns true when the value was persisted (false when storage refused the write).
 */
export function setBrandName(name: string): boolean {
  const value = name.trim()
  const store = storage()
  let persisted = true
  try {
    if (value === '') store?.removeItem(BRAND_NAME_STORAGE_KEY)
    else store?.setItem(BRAND_NAME_STORAGE_KEY, value)
  } catch {
    persisted = false
  }
  notify(true)
  return persisted
}

/** Drop this browser's override, returning to the Host/build name. */
export function resetBrandName(): void {
  setBrandName('')
}

/**
 * Subscribe to name changes (this tab, or another tab's `storage` event).
 * @param listener - called after the resolved name changes.
 * @returns the unsubscribe function.
 */
export function subscribeBrandName(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== BRAND_NAME_STORAGE_KEY) return
    notify(false)
  }
  const onLocal = (): void => { notify(false) }
  if (listeners.size === 1) {
    try {
      globalThis.addEventListener?.('storage', onStorage)
      globalThis.addEventListener?.(BRAND_CHANGE_EVENT, onLocal)
      bridged = true
    } catch {
      /* non-window host: local notifications only */
    }
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    bridged = false
    try {
      globalThis.removeEventListener?.('storage', onStorage)
      globalThis.removeEventListener?.(BRAND_CHANGE_EVENT, onLocal)
    } catch {
      /* see above */
    }
  }
}

/**
 * Subscribe a component to the live product name.
 * @returns the current name, or `''` when the locale fallback should be used.
 */
export function useBrandName(): string {
  return useSyncExternalStore(subscribeBrandName, getSnapshot, getSnapshot)
}
