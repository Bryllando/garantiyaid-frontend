import { useEffect, useState } from 'react'
import {
  getAuthErrorMessage, isSessionExpiredError, requestMobileFaceReview, requestMobileFaceSetup,
} from '../../auth/staffAuth.js'
import { Icon } from '../ui/icon.jsx'
import { LoadingLabel } from '../ui/spinner.jsx'

const faceStatuses = {
  ENROLLED: ['Enrolled', 'ga-status-success'],
  SIMULATED: ['Simulated profile', 'ga-status-warning'],
  LIVE_CAPTURE_REQUIRED: ['Live capture required', 'ga-status-warning'],
  PENDING_DUPLICATE_REVIEW: ['Awaiting duplicate review', 'ga-status-warning'],
  DUPLICATE_BLOCKED: ['Duplicate profile blocked', 'ga-status-danger'],
  EXPIRED: ['Profile expired', 'ga-status-danger'],
  REVOKED: ['Consent revoked', 'ga-status-danger'],
  NOT_ENROLLED: ['Not enrolled', 'border-line bg-slate-100 text-copy'],
}
const identityStatuses = {
  REQUIRED: 'Identity check required',
  MATCHED: 'Matched · Awaiting staff approval',
  APPROVED: 'Identity approved',
  CORRECTION: 'Correction requested',
}
const dateFormatter = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
})
const displayDate = timestamp => timestamp ? dateFormatter.format(new Date(timestamp)) : 'Not recorded'

function ProfileDetail({ label, value }) {
  return <div>
    <dt className="text-xs font-semibold text-muted-copy">{label}</dt>
    <dd className="mt-1 font-semibold text-ink">{value}</dd>
  </div>
}

export default function PickupFaceOverview({
  beneficiaryId, token, profile, profileError, isLoadingProfile, revision, canOpenStaffCapture, onRefresh, onSessionExpired,
}) {
  const [read, setRead] = useState(null)
  const [reminder, setReminder] = useState({ sending: false })

  useEffect(() => {
    const controller = new AbortController()
    requestMobileFaceReview(token, beneficiaryId, controller.signal).then(data => {
      if (!controller.signal.aborted) setRead({ revision, data })
    }).catch(error => {
      if (controller.signal.aborted) return
      if (isSessionExpiredError(error)) onSessionExpired()
      else setRead({ revision, error: getAuthErrorMessage(error) })
    })
    return () => controller.abort()
  }, [beneficiaryId, onSessionExpired, revision, token])

  async function sendReminder() {
    setReminder({ sending: true })
    try {
      const { sent } = await requestMobileFaceSetup(token, beneficiaryId)
      setReminder({ message: sent ? 'Face setup reminder sent.' : 'A face setup reminder was already sent today.' })
    } catch (error) {
      if (isSessionExpiredError(error)) onSessionExpired()
      setReminder({ error: getAuthErrorMessage(error) })
    }
  }

  const account = read?.revision === revision ? read.data : null
  const accountError = read?.revision === revision ? read.error : null
  const isLoadingAccount = !account && !accountError
  const storedStatus = profile?.biometricStatus
  const liveCapture = profile?.insightfaceModel === 'ArcFace' && profile.livenessPassed
  const displayStatus = storedStatus !== 'ENROLLED' || liveCapture ? storedStatus
    : profile.insightfaceModel === 'gya-simulated-v1' ? 'SIMULATED' : 'LIVE_CAPTURE_REQUIRED'
  const status = faceStatuses[displayStatus] ?? faceStatuses.NOT_ENROLLED
  const recordPath = '/beneficiaries?beneficiary=' + encodeURIComponent(beneficiaryId)

  return <section className="ga-card p-5 sm:p-6" aria-labelledby="pickup-face-heading">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-info-soft text-brand-blue">
          <Icon name="biometrics" className="size-5" />
        </span>
        <h2 id="pickup-face-heading" className="ga-section-heading">Pickup face profile</h2>
      </div>
      <button type="button" className="ga-btn-secondary" onClick={onRefresh}
        disabled={isLoadingProfile || isLoadingAccount || reminder.sending}>Refresh status</button>
    </header>

    <div className="mt-4" aria-live="polite">
      {isLoadingProfile ? <p className="text-sm text-copy">Loading face profile…</p>
        : profileError ? <p className="text-sm text-brand-red">Unable to load the pickup face profile.</p>
          : <>
            <p className={'inline-flex rounded-full border px-3 py-1 text-sm font-semibold ' + status[1]}>{status[0]}</p>
            {profile?.biometricId && <dl className="mt-4 grid gap-3 rounded-lg border border-line bg-slate-50 p-4 sm:grid-cols-3">
              <ProfileDetail label="Enrollment source" value={profile.selfEnrolled ? 'Mobile app' : 'Staff capture'} />
              <ProfileDetail label="Enrolled on" value={displayDate(profile?.createdAt)} />
              <ProfileDetail label="Last successful check" value={displayDate(profile?.lastVerifiedAt)} />
            </dl>}
          </>}
    </div>

    {!isLoadingProfile && !profileError && account?.canRequestSetup && <button type="button" className="ga-btn-primary mt-4"
      disabled={reminder.sending || Boolean(reminder.message)} onClick={sendReminder}>
      {reminder.sending ? <LoadingLabel>Sending reminder…</LoadingLabel> : 'Notify beneficiary to complete face setup'}
    </button>}
    {reminder.message && <p role="status" className="mt-2 text-sm text-copy">{reminder.message}</p>}
    {reminder.error && <p role="alert" className="mt-2 text-sm text-brand-red">{reminder.error}</p>}
    {canOpenStaffCapture && !isLoadingProfile && !profileError && <a href="#capture-heading"
      className="ga-admin-link mt-2 flex min-h-11 w-fit items-center gap-2">
      Open staff face capture<Icon name="arrowRight" className="size-4" />
    </a>}

    <section className="mt-5 border-t border-line pt-4" aria-labelledby="pickup-account-heading">
      <h3 id="pickup-account-heading" className="text-sm font-bold text-ink">Account identity</h3>
      {isLoadingAccount && <p role="status" className="mt-1 text-sm text-copy">Checking the linked mobile account…</p>}
      {accountError && <p role="alert" className="mt-1 text-sm text-brand-red">{accountError}</p>}
      {account && <p className="mt-1 text-sm text-copy">
        {account.mobileLinked ? (identityStatuses[account.identityStatus] ?? 'Identity status unavailable') : 'No verified mobile account linked'}
      </p>}
      {account?.identityCheckedAt && <p className="mt-1 text-sm text-muted-copy">Last selfie check {displayDate(account.identityCheckedAt)}</p>}
      <a href={recordPath} className="ga-admin-link mt-2 inline-flex min-h-11 items-center gap-2">
        Open beneficiary record<Icon name="arrowRight" className="size-4" />
      </a>
    </section>
  </section>
}
