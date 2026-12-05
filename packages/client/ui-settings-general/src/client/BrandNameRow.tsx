/**
 * Product-name row in the General section: the browser-side rename that reaches
 * the window title and the sidebar wordmark immediately. The value is persisted
 * per browser (`localStorage`), so a deployment-wide name stays the Host's job
 * (the injected `__DSH_BRAND__` projection); clearing the field returns to it.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { readBrandName, resetBrandName, setBrandName, subscribeBrandName } from '@deepseek-ai/dsh-client-ui-layout/client'
import css from './BrandNameRow.module.css'

/** Slot props of one General-section row. */
export type BrandNameRowProps = PropsRuntime<'settings.general.item'> & PropsLocale<'settings'>

/**
 * Render the brand-name row.
 * @param props - slot props and the localized settings copy.
 * @returns the row element tree.
 */
export function BrandNameRow({ t }: BrandNameRowProps) {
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
        <div className={css.title}>{t('brandName.title')}</div>
        <div className={css.description}>{t('brandName.description')}</div>
      </div>
      <div className={css.field}>
        <input
          className={css.input}
          type="text"
          value={draft}
          placeholder={t('brandName.placeholder')}
          spellCheck={false}
          onChange={(event) => { setDraft(event.target.value) }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            commit()
          }}
        />
        <button type="button" className={css.primary} onClick={commit}>{t('brandName.apply')}</button>
        <button type="button" className={css.ghost} onClick={reset}>{t('brandName.reset')}</button>
        {saved && <span className={css.saved} role="status">{t('brandName.saved')}</span>}
      </div>
    </div>
  )
}
