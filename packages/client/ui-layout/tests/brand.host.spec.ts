import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import * as HostPlugin from '../src/index.ts'

/** The Peer an index render speaks for; this listener reads no field of it. */
const PAGE_PEER = { principal: { kind: 'owner' } } as Parameters<WebServer['renderIndex']>[1]

/** Collect the injection table the way an index render or boot payload does. */
function collect(ctx: Context): IndexInjection[] {
  const table: IndexInjection[] = []
  ctx.emit('webserver/index-inject', table, PAGE_PEER)
  return table
}

describe('ui-layout host', () => {
  it('projects the deployment brand name as the index global', async () => {
    const ctx = new Context()
    await ctx.plugin(HostPlugin, { brandName: '  Custom Name  ' })
    expect(collect(ctx)).toEqual([{ kind: 'global', name: '__DSH_BRAND__', value: { name: 'Custom Name' } }])
  })

  it('contributes no row while the deployment leaves the name empty', async () => {
    const ctx = new Context()
    await ctx.plugin(HostPlugin)
    expect(collect(ctx)).toEqual([])
  })

  it('drops its row with the plugin fiber', async () => {
    const ctx = new Context()
    const fiber = await ctx.plugin(HostPlugin, { brandName: 'Custom Name' })
    expect(collect(ctx)).toHaveLength(1)
    await fiber.dispose()
    expect(collect(ctx)).toEqual([])
  })
})
