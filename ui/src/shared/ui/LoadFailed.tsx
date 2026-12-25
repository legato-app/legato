import { WarningCircle } from '@phosphor-icons/react'
import { tr } from '../i18n/i18n'
import { Button } from './Button'
import { EmptyState } from './EmptyState'

/** A page, or what fills it, that couldn't be read: said where it would be, with another try. */
export const LoadFailed = ({ onRetry }: { onRetry: () => void }) => (
  <div role="alert">
    <EmptyState icon={WarningCircle} title={tr('Couldn’t load this page.')}>
      <Button variant="ghost" onClick={onRetry}>
        {tr('Try again')}
      </Button>
    </EmptyState>
  </div>
)
