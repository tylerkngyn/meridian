import type { SaveStatus } from '../lib/sessionStore'

export interface SaveNoticeProps {
  saving: boolean
  saved: boolean
  saveError: string | null
  saveStatus?: SaveStatus | null
  saveWarning?: string
}

export function SaveNotice({ saving, saved, saveError, saveStatus, saveWarning }: SaveNoticeProps) {
  if (saving) return <p className="panel-copy" role="status">Saving progress…</p>
  if (saveError) return <p className="panel-copy" role="alert">{saveError}</p>
  if (!saved) return null
  return (
    <div role="status">
      <p className="panel-copy">
        {saveStatus === 'pending' ? 'Saved in this browser. Cloud sync pending.'
          : saveStatus === 'local' ? 'Saved in this browser.' : 'Progress synced to your account.'}
      </p>
      {saveWarning && <p className="panel-copy">{saveWarning}</p>}
    </div>
  )
}
