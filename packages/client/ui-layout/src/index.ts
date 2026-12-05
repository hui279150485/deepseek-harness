/** Host registration for the deployment-wide product name. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'

/** Deployment-wide product name. */
export interface Config {
  /** Name every surface shows; `''` keeps the build-time title. */
  brandName: string
}

/** Deployment-wide product name. */
export const Config = z.object({
  brandName: z.string().default(''),
})

/**
 * Project the deployment brand name before any browser plugin starts.
 * @param ctx - Host plugin context.
 * @param config - Validated deployment brand name.
 */
export function apply(ctx: Context, config: Config): void {
  const name = config.brandName.trim()
  if (name === '') return
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'global', name: '__DSH_BRAND__', value: { name } })
  })
}
