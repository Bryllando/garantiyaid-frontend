import { useEffect, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, requestMobileFaceReview, requestMobileFaceSetup } from '../../auth/staffAuth.js'

const labels = {
  REQUIRED: 'Identity check required', MATCHED: 'Matched · Awaiting staff approval', APPROVED: 'Identity approved',
  CORRECTION: 'Correction requested', NOT_CHECKED: 'Waiting for comparison', MISMATCH: 'Face check did not pass', UNAVAILABLE: 'Face service unavailable',
  ENROLLED: 'Face profile enrolled', PENDING_DUPLICATE_REVIEW: 'Awaiting duplicate review', DUPLICATE_BLOCKED: 'Duplicate profile blocked',
  EXPIRED: 'Face profile expired', REVOKED: 'Consent revoked', NOT_ENROLLED: 'No pickup face profile',
}
const date = timestamp => new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(timestamp))

export default function MobileFaceReview({ beneficiaryId, token, onSessionExpired }) {
  const [review, setReview] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [sending, setSending] = useState(false)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    requestMobileFaceReview(token, beneficiaryId, controller.signal).then(value => {
      if (!controller.signal.aborted) { setReview(value); setError('') }
    }).catch(failure => {
      if (controller.signal.aborted) return
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
    })
    return () => controller.abort()
  }, [beneficiaryId, onSessionExpired, refresh, token])

  async function sendReminder() {
    setSending(true)
    setError('')
    try {
      const { sent } = await requestMobileFaceSetup(token, beneficiaryId)
      setNotice(sent ? 'Face setup request sent to the linked mobile account.' : 'A face setup request was already sent today.')
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
    } finally { setSending(false) }
  }

  const selfie = review?.registrationSelfie
  const pickup = review?.pickupProfile
  return <section className="ga-card p-5 sm:p-6" aria-labelledby="mobile-face-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h2 id="mobile-face-heading" className="ga-section-heading">Mobile face evidence</h2>
      {review && <button type="button" className="ga-btn-secondary" onClick={() => setRefresh(value => value + 1)}>Refresh evidence</button>}
    </div>
    {!review && !error && <p role="status" className="mt-3 text-sm text-copy">Checking linked mobile evidence…</p>}
    {review && <>
      {!review.mobileLinked && <p className="mt-3 text-sm text-copy">No verified mobile login is linked to this beneficiary.</p>}
      <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold">Registration selfie</dt><dd className="mt-1 text-copy">{selfie ? `Submitted ${date(selfie.submittedAt)}. ${selfie.imageRetained ? 'Photo retained for registration review.' : 'Photo cleared after review or expiry.'}` : 'No registration selfie recorded for the linked account.'}</dd>{selfie?.checkResult && <dd className="mt-1 text-copy">{selfie.checkResult === 'MATCHED' ? 'Face matched during registration' : labels[selfie.checkResult]}</dd>}</div>
        <div><dt className="font-semibold">Account identity</dt><dd className="mt-1 text-copy">{labels[review.identityStatus] ?? 'No linked account identity'}</dd>{review.identityCheckedAt && <dd className="mt-1 text-copy">Selfie checked {date(review.identityCheckedAt)}. The image is cleared after comparison.</dd>}</div>
        <div><dt className="font-semibold">Pickup face profile</dt><dd className="mt-1 text-copy">{pickup.liveCapture ? labels[pickup.status] : pickup.status === 'ENROLLED' ? 'Live capture still required' : labels[pickup.status]}</dd>{pickup.source && <dd className="mt-1 text-copy">{pickup.source === 'MOBILE' ? 'Enrolled in the mobile app' : 'Enrolled by staff'}{pickup.recordedAt ? ` · First recorded ${date(pickup.recordedAt)}` : ''}</dd>}</div>
      </dl>
      {review.canRequestSetup && <button type="button" className="ga-btn-primary mt-5" disabled={sending || Boolean(notice)} onClick={sendReminder}>{sending ? 'Sending…' : 'Notify beneficiary to complete face setup'}</button>}
    </>}
    {notice && <p role="status" className="mt-3 text-sm text-copy">{notice}</p>}
    {error && <div className="mt-3"><p role="alert" className="text-sm text-brand-red">{error}</p>{!review && <button type="button" className="ga-btn-secondary mt-2" onClick={() => setRefresh(value => value + 1)}>Retry</button>}</div>}
  </section>
}
