import { useEffect, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, permanentlyDeleteBeneficiary, requestBeneficiaryDeletionPreview } from '../../auth/staffAuth.js'
import { ConfirmationDialog } from '../ui/confirmation-dialog.jsx'

const recordLabels = {
  enrollments: 'Program enrollments', allocations: 'Distribution allocations', schedules: 'Pickup schedules',
  claims: 'Unreleased claims', documents: 'Supporting documents', burialReferrals: 'Unissued burial referrals',
  mobileAccounts: 'Mobile account requests', mobileSubmissions: 'Mobile submissions', biometricRecords: 'Biometric records',
  notifications: 'Notifications', conversations: 'Support conversations', qrTokens: 'QR claim passes',
}

export default function PermanentBeneficiaryDeletion({ beneficiaryId, name, token, onDeleted, onSessionExpired }) {
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    requestBeneficiaryDeletionPreview(token, beneficiaryId, controller.signal).then(result => {
      if (!controller.signal.aborted) setPreview(result)
    }).catch(failure => {
      if (controller.signal.aborted) return
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
    })
    return () => controller.abort()
  }, [beneficiaryId, onSessionExpired, open, reload, token])

  async function confirm(reason, confirmation) {
    setError('')
    try {
      await permanentlyDeleteBeneficiary(token, beneficiaryId, { reason, confirmation, snapshot: preview.snapshot })
      setOpen(false)
      onDeleted()
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
      throw failure
    }
  }

  const blocked = Boolean(preview?.blockers.length)
  const allowed = preview && !blocked
  const counts = preview ? Object.entries(recordLabels).filter(([key]) => preview.counts[key] > 0) : []

  return <>
    <button type="button" className="ga-btn-secondary text-brand-red" onClick={() => { setPreview(null); setError(''); setOpen(true) }}>Permanently delete beneficiary</button>
    <ConfirmationDialog open={open} destructive error={error} onCancel={() => setOpen(false)} onConfirm={confirm}
      title={`Permanently delete ${preview?.name ?? name}?`} actionLabel="Permanently delete beneficiary"
      description="Review the linked records before deleting this beneficiary. The deletion and your reason are recorded in the audit log."
      confirmDisabled={!allowed} confirmationText={allowed ? preview.confirmation : undefined} reasonLabel={allowed ? 'Reason for permanent deletion' : undefined} reasonMaxLength={500}>
      {!preview && !error && <p role="status" className="mt-4 text-sm text-copy">Checking linked records…</p>}
      {blocked && <ul className="mt-4 space-y-1 rounded-lg bg-danger-soft p-3 text-sm text-brand-red" aria-label="Deletion blockers">{preview.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>}
      {allowed && counts.length > 0 && <section className="mt-4 rounded-lg border border-line p-3 text-sm" aria-label="Records to delete">
        <h3 className="font-semibold">Linked records to delete</h3>
        <dl className="mt-2 space-y-1">{counts.map(([key, label]) => <div key={key} className="flex justify-between gap-4"><dt>{label}</dt><dd className="tabular-nums">{preview.counts[key]}</dd></div>)}</dl>
      </section>}
      {error && <button type="button" className="ga-btn-secondary mt-4" onClick={() => { setPreview(null); setError(''); setReload(value => value + 1) }}>Refresh deletion review</button>}
    </ConfirmationDialog>
  </>
}
