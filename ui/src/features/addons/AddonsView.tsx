import { useState } from 'react'
import { tr } from '../../shared/i18n/i18n'
import { PageHeader } from '../../shared/ui/PageHeader'
import { PluginsSection } from '../plugins/PluginsSection'
import { SearchField } from '../../shared/ui/Field'

export function AddonsView() {
  const [query, setQuery] = useState('')
  return (
    <>
      <PageHeader kicker={tr('Extras')} title={tr('Add-ons')} sub={tr('Extra features, off until you turn them on.')} />
      <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 pb-8">
        <div className="flex flex-col gap-5">
          <SearchField value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Search for an add-on…')} aria-label={tr('Search add-ons')} />
          <PluginsSection query={query} />
        </div>
      </div>
    </>
  )
}
