import { useState } from 'react'
import { deleteMobileAccount, getAuthErrorMessage, isSessionExpiredError } from '../../auth/staffAuth.js'
import { ConfirmationDialog } from '../ui/confirmation-dialog.jsx'

export default function DeleteMobileAccount({ account, name, token, onDeleted, onSessionExpired }) {
  const [target, setTarget] = useState(null)
  const [error, setError] = useState('')

  async function confirm(reason) {
    setError('')
    try {
      await deleteMobileAccount(token, target.accountId, target.revision, reason)
      setTarget(null)
      onDeleted()
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
      throw failure
    }
  }

  return <>
    <button type="button" className="ga-btn-secondary text-brand-red" onClick={() => { setError(''); setTarget(account) }}>Delete mobile account</button>
    <ConfirmationDialog open={Boolean(target)} destructive error={error} onCancel={() => setTarget(null)} onConfirm={confirm}
      title="Delete mobile account?" actionLabel="Delete mobile account" reasonLabel="Reason for deletion" reasonMaxLength={500}
      description={`Sign out ${name} on all devices and release the number for a new registration. The beneficiary record, applications, claims, and receipts are kept.`} />
  </>
}
