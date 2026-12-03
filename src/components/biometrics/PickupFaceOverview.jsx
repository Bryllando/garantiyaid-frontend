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
const sources = { MOBILE: 'Mobile app', STAFF: 'Staff capture', REGISTRATION: 'Registration selfie' }
const attemptResults = { FAILED: 'Unsuccessful', ENROLLED: 'Enrolled', PENDING_DUPLICATE_REVIEW: 'Awaiting duplicate review' }
const attemptReasons = {
  BIOMETRIC_LIVENESS_FAILED: 'The camera could not verify a live face.',
  BIOMETRIC_CAPTURE_REJECTED: 'The camera could not detect a clear face.',
  BIOMETRIC_FACE_COUNT_INVALID: 'The camera needs one visible face.',
  ID_PORTRAIT_UNREADABLE: 'The photo on the approved ID could not be read.',
  FACE_ID_MISMATCH: 'The selfie did not match the ID photo.',
  FACE_PROFILE_MISMATCH: 'The selfie did not match the saved pickup face.',
  BIOMETRIC_SERVICE_UNAVAILABLE: 'The face service was temporarily unavailable.',
  REAL_FACE_SERVICE_REQUIRED: 'Live face processing was unavailable.',
  IDENTITY_REVIEW_CHANGED: 'The beneficiary’s identity evidence changed during the check.',
  BIOMETRIC_DUPLICATE_REVIEW_UNRESOLVED: 'The pickup face is still under duplicate review.',
}
const dateFormatter = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
})
const displayDate = timestamp => timestamp ? dateFormatter.format(new Date(timestamp)) : 'Not recorded'

function ProfileDetail({ label, value }) {
  return <div className="grid min-w-0 gap-1 px-3 py-2.5 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:gap-4 sm:px-4">
    <dt className="text-sm font-medium text-muted-copy">{label}</dt>
    <dd className="min-w-0 break-words text-sm font-semibold text-ink">{value}</dd>
  </div>
}

export default function PickupFaceOverview({
  beneficiaryId, token, profile, profileError, isLoadingProfile, isSubmitting, revision, canOpenStaffCapture, hasActiveConsent, onRefresh, onSessionExpired,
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
  const duplicateHold = ['PENDING_DUPLICATE_REVIEW', 'DUPLICATE_BLOCKED'].includes(displayStatus)
  const officeRequired = !duplicateHold && displayStatus !== 'ENROLLED' && account?.setupReason === 'STAFF_ENROLLMENT_REQUIRED'
  const mobileAttempt = account?.lastMobileAttempt
  const pickup = account?.pickupProfile
  const captureAvailable = canOpenStaffCapture && !isLoadingProfile && !profileError && !duplicateHold
  const staffEnrolled = displayStatus === 'ENROLLED' && (pickup?.source ?? (profile?.selfEnrolled ? 'MOBILE' : 'STAFF')) === 'STAFF'

  return <section className="ga-card p-5 sm:p-6" aria-labelledby="pickup-face-heading">
    <header className="flex flex-col items-start gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-info-soft text-brand-blue">
          <Icon name="biometrics" className="size-5" />
        </span>
        <h2 id="pickup-face-heading" className="ga-section-heading">Pickup face profile</h2>
      </div>
      <button type="button" className="ga-btn-secondary max-w-full text-left whitespace-normal" onClick={onRefresh}
        disabled={isLoadingProfile || isLoadingAccount || isSubmitting || reminder.sending}>Refresh status</button>
    </header>

    <div className="mt-4" aria-live="polite">
      {isLoadingProfile ? <p className="text-sm text-copy">Loading face profile…</p>
        : profileError ? <p className="text-sm text-brand-red">Unable to load the pickup face profile.</p>
          : <>
            <p className={'inline-flex max-w-full rounded-lg border px-3 py-1 text-sm font-semibold ' + status[1]}>{status[0]}</p>
            {profile?.biometricId && <dl className="mt-4 divide-y divide-line rounded-lg border border-line bg-slate-50">
              <ProfileDetail label="Enrollment source" value={sources[pickup?.source] ?? (profile.selfEnrolled ? 'Mobile app' : 'Staff capture')} />
              <ProfileDetail label="Enrolled on" value={displayDate(pickup?.recordedAt ?? profile.createdAt)} />
              <ProfileDetail label="Last successful check" value={displayDate(pickup?.lastVerifiedAt ?? profile.lastVerifiedAt)} />
            </dl>}
          </>}
    </div>

    {!isLoadingProfile && !profileError && officeRequired && <section className="mt-4 rounded-lg border border-amber-200 bg-warning-soft p-4" aria-label="Office enrollment required">
      <p className="font-semibold text-ink">Office enrollment required</p>
      <p className="mt-1 text-sm leading-6 text-copy">{account.attemptsLocked
        ? 'Mobile face setup is paused. The assigned Barangay Facilitator can finish enrollment with a live photo.'
        : 'The assigned Barangay Facilitator can register the beneficiary in person with a live photo.'}</p>
      {captureAvailable && <a href={hasActiveConsent ? '#capture-heading' : '#consent-heading'} className="ga-btn-primary mt-3 max-w-full whitespace-normal">
        {hasActiveConsent ? 'Register face at the office' : 'Record consent to continue'}
        <Icon name="arrowRight" className="size-4 shrink-0" />
      </a>}
    </section>}
    {!isLoadingProfile && !profileError && staffEnrolled && account?.mobileLinked && <p className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-success-soft p-3 text-sm leading-6 text-copy">
      <Icon name="check" className="mt-1 size-4 shrink-0 text-brand-green" />
      <span>Office enrollment saved. The beneficiary can refresh <strong>Face setup for pickup</strong> on their phone to see <strong>Face setup complete</strong>.</span>
    </p>}
    {!officeRequired && captureAvailable && <a href={hasActiveConsent ? '#capture-heading' : '#consent-heading'}
      className={displayStatus === 'ENROLLED' ? 'ga-btn-secondary mt-4 w-fit max-w-full whitespace-normal' : 'ga-btn-primary mt-4 w-fit max-w-full whitespace-normal'}>
      {!hasActiveConsent ? 'Record consent to continue' : displayStatus === 'ENROLLED' ? 'Open re-enrollment' : 'Open staff face capture'}
      <Icon name="arrowRight" className="size-4 shrink-0" />
    </a>}

    {account?.mobileLinked && typeof account.failedAttempts24h === 'number' && <section aria-labelledby="pickup-attempt-heading" className="mt-5 border-t border-line pt-4">
      <h3 id="pickup-attempt-heading" className="text-sm font-bold text-ink">Last mobile attempt</h3>
      {!mobileAttempt && <p className="mt-2 text-sm text-copy">No mobile face setup attempts recorded.</p>}
      <dl className="mt-3 divide-y divide-line rounded-lg border border-line">
        {mobileAttempt && <>
          <ProfileDetail label="Attempted on" value={displayDate(mobileAttempt.at)} />
          <ProfileDetail label="Result" value={attemptResults[mobileAttempt.result] ?? 'Unavailable'} />
          {mobileAttempt.reason && <ProfileDetail label="Reason" value={attemptReasons[mobileAttempt.reason] ?? 'Face setup could not finish.'} />}
        </>}
        <ProfileDetail label="Failed in the last 24 hours" value={account.failedAttempts24h} />
      </dl>
    </section>}

    {!officeRequired && !isLoadingProfile && !profileError && account?.canRequestSetup && <button type="button" className="ga-btn-secondary mt-4 max-w-full whitespace-normal text-left"
      disabled={isSubmitting || reminder.sending || Boolean(reminder.message)} onClick={sendReminder}>
      {reminder.sending ? <LoadingLabel>Sending reminder…</LoadingLabel> : 'Notify beneficiary to complete face setup'}
    </button>}
    {reminder.message && <p role="status" className="mt-2 text-sm text-copy">{reminder.message}</p>}
    {reminder.error && <p role="alert" className="mt-2 text-sm text-brand-red">{reminder.error}</p>}

    <section className="mt-5 border-t border-line pt-4" aria-labelledby="pickup-account-heading">
      <h3 id="pickup-account-heading" className="text-sm font-bold text-ink">Account identity</h3>
      {isLoadingAccount && <p role="status" className="mt-1 text-sm text-copy">Checking the linked mobile account…</p>}
      {accountError && <p role="alert" className="mt-1 text-sm text-brand-red">{accountError}</p>}
      {account && <p className="mt-1 text-sm text-copy">
        {account.mobileLinked ? (identityStatuses[account.identityStatus] ?? 'Identity status unavailable') : 'No verified mobile account linked'}
      </p>}
      {account?.identityCheckedAt && <p className="mt-1 text-sm text-muted-copy">Last selfie check {displayDate(account.identityCheckedAt)}</p>}
      <a href={recordPath} className="ga-admin-link mt-2 inline-flex min-h-11 items-center gap-2">
        Open beneficiary record<Icon name="arrowRight" className="size-4 shrink-0" />
      </a>
    </section>
  </section>
}
