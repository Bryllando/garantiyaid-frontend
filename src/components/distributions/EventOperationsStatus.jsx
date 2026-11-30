import { useEffect, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, requestNotificationSummary } from '../../auth/staffAuth.js'
import { Skeleton } from '../ui/skeleton.jsx'
import { qrIssuanceState } from '../../utils/distributionWorkflow.js'

export default function EventOperationsStatus({ distribution, qrRemaining, qrIssuedCount = 0, qrEligibility, token, onNavigate, onSessionExpired }) {
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let active = true
    requestNotificationSummary(token, { distributionId: distribution.distributionId, channel: 'SMS' })
      .then((result) => { if (active) setSummary(result) })
      .catch((issue) => { if (active) { if (isSessionExpiredError(issue)) onSessionExpired(); else setError(getAuthErrorMessage(issue)) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [distribution.distributionId, onSessionExpired, reload, token])
  const qrRequired = ['QR', 'QR_AND_BIOMETRIC', 'QR_OR_BIOMETRIC'].includes(distribution.verificationRequirement)
  const qrState = qrIssuanceState({ distribution, readyCount: qrRemaining, issuedCount: qrIssuedCount, eligibility: qrEligibility })
  const href = `/notifications?distribution=${encodeURIComponent(distribution.distributionId)}`
  const pushHref = `${href}&channel=push`
  return <section aria-labelledby="event-operations-status" className="overflow-hidden rounded-lg border border-line">
    <div className="border-b border-line bg-slate-50 px-4 py-3"><h4 id="event-operations-status" className="text-sm font-bold">Opening, credentials, and notices</h4><p className="mt-1 text-xs leading-5 text-muted-copy">Approved beneficiaries can open their claim pass in the mobile app when scheduled.</p></div>
    <dl className="divide-y divide-line text-sm">
      <div className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_1fr]"><dt className="text-muted-copy">Event</dt><dd><strong className="font-semibold">Open for operations</strong><p className="mt-1 text-copy">Sessions and assignments are locked.</p></dd></div>
      <div className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_1fr]">
        <dt className="text-muted-copy">QR credentials</dt>
        <dd>
          <strong className="font-semibold">{!qrRequired ? 'Not required' : qrRemaining > 0 ? `${qrRemaining} scheduled ${qrRemaining === 1 ? 'appointment' : 'appointments'} without an issued QR` : qrState === 'ENDED' ? 'Appointment time has ended' : qrIssuedCount > 0 ? 'Credentials already issued' : 'No eligible appointments'}</strong>
          <p className="mt-1 text-copy">{qrRequired
            ? 'If a mobile pass is missing, check the beneficiary’s slot in Queue and schedules. In Mobile account requests, confirm the account is linked and identity is approved.'
            : 'Barangay staff complete the configured face and signature checks.'}</p>
        </dd>
      </div>
      <div className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_1fr]"><dt className="text-muted-copy">SMS notices</dt><dd>{loading ? <div role="status" aria-label="Loading notice records" className="space-y-2"><Skeleton className="h-4 w-36 max-w-full" /><Skeleton className="h-4 w-full max-w-72" /></div> : error ? <div role="alert"><p className="font-semibold">Notice status unavailable</p><p className="mt-1 text-copy">{error}</p></div> : <><strong className="font-semibold">{summary.total === 0 ? 'No SMS notice records' : `${summary.byStatus.SENT ?? 0} sent · ${summary.byStatus.PENDING ?? 0} queued · ${summary.byStatus.FAILED ?? 0} failed`}</strong><p className="mt-1 text-copy">Counts are processing records, not confirmed recipients. Open the notice records to check the SMS mode and provider response.</p></>}<div className="mt-1 flex flex-wrap gap-x-4"><a href={href} onClick={(event) => { event.preventDefault(); onNavigate(href) }} className="ga-admin-link">Review schedule notices</a><button type="button" disabled={loading} onClick={() => { setLoading(true); setError(''); setSummary(null); setReload((value) => value + 1) }} className="ga-admin-link">Refresh notices</button></div></dd></div>
      <div className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_1fr]"><dt className="text-muted-copy">Push notices</dt><dd><strong className="font-semibold">Draft preparation available</strong><p className="mt-1 text-copy">Review recipients and prepare a notice. App delivery is not available yet.</p><a href={pushHref} onClick={(event) => { event.preventDefault(); onNavigate(pushHref) }} className="ga-admin-link">Prepare push notification</a></dd></div>
    </dl>
  </section>
}
