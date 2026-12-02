/**
 * Product-name row in the General section: the browser-side rename that reaches
 * the window title and the sidebar wordmark immediately. The value is persisted
 * per browser (`localStorage`), so a deployment-wide name stays the Host's job
 * (the injected `__DSH_BRAND__` projection); clearing the field returns to it.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { readBrandName, resetBrandName, setBrandName, subscribeBrandName } from '@deepseek-ai/dsh-client-ui-layout/client'
import css from './BrandNameRow.module.css'

/** Slot props of one General-section row. */
export type BrandNameRowProps = PropsRuntime<'settings.general.item'>

/**
 * Render the brand-name row.
 * @param _props - slot props (this row needs no owner share).
 * @returns the row element tree.
 */
export function BrandNameRow(_props: BrandNameRowProps) {
  const current = useSyncExternalStore(subscribeBrandName, readBrandName, readBrandName)
  const [draft, setDraft] = useState(current)
  const [saved, setSaved] = useState(false)

  // Follow external renames (another tab, a reset) unless the user is typing.
  useEffect(() => { setDraft(current) }, [current])
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => { setSaved(false) }, 1600)
    return () => { clearTimeout(timer) }
  }, [saved])

  const commit = (): void => {
    setBrandName(draft)
    setSaved(true)
  }
  const reset = (): void => {
    resetBrandName()
    setSaved(true)
  }

  return (
    <div className={css.row}>
      <div className={css.head}>
        <div className={css.title}>品牌名称 / Product name</div>
        <div className={css.description}>
          自定义应用名称，立即生效并保存在当前浏览器。留空则恢复默认（Host 注入或构建时的名称）。
        </div>
      </div>
      <div className={css.field}>
        <input
          className={css.input}
          type="text"
          value={draft}
          placeholder="例如：智驾工作台"
          spellCheck={false}
          onChange={(event) => { setDraft(event.target.value) }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            commit()
          }}
        />
        <button type="button" className={css.primary} onClick={commit}>应用</button>
        <button type="button" className={css.ghost} onClick={reset}>恢复默认</button>
        {saved && <span className={css.saved} role="status">已保存</span>}
      </div>
    </div>
  )
}
