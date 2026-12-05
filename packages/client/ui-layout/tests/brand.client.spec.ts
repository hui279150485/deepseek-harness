// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BRAND_NAME_STORAGE_KEY,
  readBrandName,
  resetBrandName,
  setBrandName,
  subscribeBrandName,
  useBrandName,
} from '../src/client/brand.ts'

/** The deployment projection the served index carries ahead of every plugin. */
interface BrandGlobal {
  __DSH_BRAND__?: unknown
}

const host = globalThis as BrandGlobal

beforeEach(() => {
  localStorage.clear()
  delete host.__DSH_BRAND__
  vi.stubEnv('DSH_CLIENT_TITLE', 'Build Title')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  localStorage.clear()
  delete host.__DSH_BRAND__
})

describe('readBrandName', () => {
  it('prefers the browser override over the injected and build names', () => {
    host.__DSH_BRAND__ = { name: 'Deployment Name' }
    localStorage.setItem(BRAND_NAME_STORAGE_KEY, '  Browser Name  ')
    expect(readBrandName()).toBe('Browser Name')
  })

  it('falls back to the injected deployment name', () => {
    host.__DSH_BRAND__ = { name: '  Deployment Name  ' }
    expect(readBrandName()).toBe('Deployment Name')
  })

  it('falls back to the build title when nothing overrides it', () => {
    expect(readBrandName()).toBe('Build Title')
  })

  it('returns an empty name when no source supplies one', () => {
    vi.stubEnv('DSH_CLIENT_TITLE', '')
    expect(readBrandName()).toBe('')
  })

  it('ignores an injected name that is not a string', () => {
    host.__DSH_BRAND__ = { name: 42 }
    expect(readBrandName()).toBe('Build Title')
  })

  it('ignores a stored value that is not a string', () => {
    localStorage.setItem(BRAND_NAME_STORAGE_KEY, '   ')
    expect(readBrandName()).toBe('Build Title')
  })
})

describe('setBrandName', () => {
  it('persists a trimmed name and clears the override when empty', () => {
    expect(setBrandName('  Custom Name  ')).toBe(true)
    expect(localStorage.getItem(BRAND_NAME_STORAGE_KEY)).toBe('Custom Name')
    expect(readBrandName()).toBe('Custom Name')
    expect(setBrandName('   ')).toBe(true)
    expect(localStorage.getItem(BRAND_NAME_STORAGE_KEY)).toBeNull()
    expect(readBrandName()).toBe('Build Title')
  })

  it('reports a storage refusal and still announces the change', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota exceeded') })
    const listener = vi.fn()
    const unsubscribe = subscribeBrandName(listener)
    expect(setBrandName('Custom Name')).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('survives a host that denies storage access', () => {
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => { throw new Error('denied') })
    host.__DSH_BRAND__ = { name: 'Deployment Name' }
    expect(readBrandName()).toBe('Deployment Name')
    expect(setBrandName('Custom Name')).toBe(true)
  })
})

describe('resetBrandName', () => {
  it('returns to the deployment name', () => {
    host.__DSH_BRAND__ = { name: 'Deployment Name' }
    setBrandName('Custom Name')
    resetBrandName()
    expect(readBrandName()).toBe('Deployment Name')
  })
})

describe('subscribeBrandName', () => {
  it('notifies this tab, other tabs on the same key, and ignores other keys', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeBrandName(listener)
    setBrandName('Custom Name')
    expect(listener).toHaveBeenCalledTimes(1)
    globalThis.dispatchEvent(new StorageEvent('storage', { key: 'unrelated.key' }))
    expect(listener).toHaveBeenCalledTimes(1)
    globalThis.dispatchEvent(new StorageEvent('storage', { key: BRAND_NAME_STORAGE_KEY }))
    expect(listener).toHaveBeenCalledTimes(2)
    globalThis.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect(listener).toHaveBeenCalledTimes(3)
    unsubscribe()
  })

  it('stops notifying and drops the window listeners after the last unsubscribe', () => {
    const remove = vi.spyOn(globalThis, 'removeEventListener')
    const first = vi.fn()
    const second = vi.fn()
    const stopFirst = subscribeBrandName(first)
    const stopSecond = subscribeBrandName(second)
    stopFirst()
    setBrandName('Custom Name')
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()
    stopSecond()
    expect(remove).toHaveBeenCalledTimes(2)
    setBrandName('Another Name')
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('keeps notifying when the host cannot dispatch events', () => {
    vi.spyOn(globalThis, 'dispatchEvent').mockImplementation(() => { throw new Error('no event target') })
    const listener = vi.fn()
    const unsubscribe = subscribeBrandName(listener)
    expect(setBrandName('Custom Name')).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('falls back to local notifications on a host without event listeners', () => {
    vi.spyOn(globalThis, 'addEventListener').mockImplementation(() => { throw new Error('no event target') })
    const listener = vi.fn()
    const unsubscribe = subscribeBrandName(listener)
    setBrandName('Custom Name')
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })
})

describe('useBrandName', () => {
  it('renders the live name and follows renames and resets', () => {
    host.__DSH_BRAND__ = { name: 'Deployment Name' }
    expect(readBrandName()).toBe('Deployment Name')
    const { result } = renderHook(() => useBrandName())
    expect(result.current).toBe('Deployment Name')
    act(() => { setBrandName('Custom Name') })
    expect(result.current).toBe('Custom Name')
    act(() => { resetBrandName() })
    expect(result.current).toBe('Deployment Name')
  })
})
