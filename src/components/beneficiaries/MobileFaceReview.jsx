import { useEffect, useState } from 'react'
import { downloadBeneficiaryDocument, downloadMobileIntakeEvidence, getAuthErrorMessage, isSessionExpiredError, requestMobileFaceReview, requestMobileFaceSetup } from '../../auth/staffAuth.js'
import { Icon } from '../ui/icon.jsx'

const labels = {
  REQUIRED: 'Identity check required', MATCHED: 'Matched · Awaiting staff approval', APPROVED: 'Identity approved',
  CORRECTION: 'Correction requested', NOT_CHECKED: 'Waiting for comparison', MISMATCH: 'Face check did not pass', UNAVAILABLE: 'Face service unavailable',
  ENROLLED: 'Face profile enrolled', PENDING_DUPLICATE_REVIEW: 'Awaiting duplicate review', DUPLICATE_BLOCKED: 'Duplicate profile blocked',
  EXPIRED: 'Face profile expired', REVOKED: 'Consent revoked', NOT_ENROLLED: 'No pickup face profile',
}
const date = timestamp => new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(timestamp))
const imageFormats = { 'image/jpeg': 'JPG', 'image/png': 'PNG' }

function RegistrationImage({ token, beneficiaryId, selfieIntakeId, photoId, onSessionExpired }) {
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const documentId = photoId?.documentId
  const filename = photoId?.originalFileName
  const available = Boolean(selfieIntakeId || documentId)

  useEffect(() => {
    if (!available) return
    const controller = new AbortController()
    const options = { signal: controller.signal }
    let url
    async function load() {
      let blob
      let source = 'Mobile registration selfie'
      if (selfieIntakeId) {
        try {
          blob = await downloadMobileIntakeEvidence(token, selfieIntakeId, null, options)
        } catch (failure) {
          if (controller.signal.aborted || ![404, 410].includes(failure.status)) throw failure
        }
      }
      if (controller.signal.aborted) return
      if (!blob && documentId) {
        blob = await downloadBeneficiaryDocument(token, beneficiaryId, documentId, options)
        source = 'Photo ID submitted from mobile'
      }
      if (controller.signal.aborted) return
      if (!blob) { setFile({ unavailable: true }); return }
      const format = imageFormats[blob.type]
      if (!format || !blob.size) throw new Error('This upload could not be opened as a JPG or PNG image.')
      url = URL.createObjectURL(blob)
      setFile({ url, source, format, filename: source === 'Photo ID submitted from mobile' ? filename : null })
    }
    void load().catch(failure => {
      if (controller.signal.aborted) return
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
    })
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [available, beneficiaryId, documentId, filename, onSessionExpired, retry, selfieIntakeId, token])

  if (!available || file?.unavailable) return <div className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-slate-50 p-4 text-center">
    <Icon name="camera" className="size-6 text-muted-copy" /><p className="text-sm text-copy">No registration image available to preview.</p>
  </div>

  return <figure className="min-w-0 overflow-hidden rounded-lg border border-line">
    {file?.url && !error && <figcaption className="border-b border-line p-3 text-sm">
      <p className="font-semibold text-ink">{file.source}</p>
      <p className="mt-1 break-all text-xs text-copy">{file.format}{file.filename ? ` · ${file.filename}` : ''}</p>
    </figcaption>}
    <div className="flex aspect-[4/3] max-h-56 items-center justify-center bg-slate-100" aria-busy={!file && !error}>
      {error ? <div className="p-4 text-center">
        <p role="alert" className="text-sm text-brand-red">{error}</p>
        <button type="button" className="ga-btn-secondary mt-3" onClick={() => { setFile(null); setError(''); setRetry(value => value + 1) }}>Retry preview</button>
      </div> : file ? <img src={file.url} alt={file.source} draggable={false} referrerPolicy="no-referrer"
        onError={() => setError('This image could not be displayed.')} className="h-full w-full object-contain" />
        : <p role="status" className="text-sm text-copy">Loading registration image…</p>}
    </div>
  </figure>
}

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
  const photoId = review?.registrationPhotoId
  function refreshEvidence() {
    setReview(null)
    setError('')
    setRefresh(value => value + 1)
  }
  return <section className="ga-card p-5 sm:p-6" aria-labelledby="mobile-face-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h2 id="mobile-face-heading" className="ga-section-heading">Mobile face evidence</h2>
      <button type="button" className="ga-btn-secondary" disabled={!review || sending} onClick={refreshEvidence}>Refresh evidence</button>
    </div>
    {!review && !error && <p role="status" className="mt-3 text-sm text-copy">Checking linked mobile evidence…</p>}
    {review && <>
      {!review.mobileLinked && <p className="mt-3 text-sm text-copy">No verified mobile login is linked to this beneficiary.</p>}
      <div className="mt-4 space-y-4">
        <RegistrationImage key={`${beneficiaryId}/${selfie?.previewIntakeId ?? ''}/${photoId?.documentId ?? ''}`}
          token={token} beneficiaryId={beneficiaryId} selfieIntakeId={selfie?.previewIntakeId} photoId={photoId} onSessionExpired={onSessionExpired} />
        <dl className="divide-y divide-line rounded-lg border border-line px-4 text-sm">
          <div className="py-3">
            <dt className="font-semibold text-ink">Registration selfie</dt>
            <dd className="mt-1 text-copy">{selfie ? `Submitted ${date(selfie.submittedAt)}` : 'No registration selfie on file'}</dd>
            {selfie && <dd className="mt-1 text-copy">{selfie.imageRetained ? 'Photo retained for authorized registration review.' : 'Photo removed after review or expiry.'}</dd>}
            {selfie?.checkResult && <dd className="mt-1 text-copy">{selfie.checkResult === 'MATCHED' ? 'Face matched during registration' : labels[selfie.checkResult]}</dd>}
          </div>
          <div className="py-3">
            <dt className="font-semibold text-ink">Account identity</dt>
            <dd className="mt-1 text-copy">{labels[review.identityStatus] ?? 'No linked account identity'}</dd>
            {review.identityCheckedAt && <dd className="mt-1 text-copy">Selfie checked {date(review.identityCheckedAt)}.</dd>}
          </div>
          <div className="py-3">
            <dt className="font-semibold text-ink">Pickup face profile</dt>
            <dd className="mt-1 text-copy">{pickup.liveCapture ? labels[pickup.status] : pickup.status === 'ENROLLED' ? 'Live capture still required' : labels[pickup.status]}</dd>
            {pickup.source && <dd className="mt-1 text-copy">{pickup.source === 'MOBILE' ? 'Enrolled in the mobile app' : 'Enrolled by staff'}{pickup.recordedAt ? ` · ${date(pickup.recordedAt)}` : ''}</dd>}
          </div>
        </dl>
      </div>
      {review.canRequestSetup && <button type="button" className="ga-btn-primary mt-5" disabled={sending || Boolean(notice)} onClick={sendReminder}>{sending ? 'Sending…' : 'Notify beneficiary to complete face setup'}</button>}
    </>}
    {notice && <p role="status" className="mt-3 text-sm text-copy">{notice}</p>}
    {error && <div className="mt-3"><p role="alert" className="text-sm text-brand-red">{error}</p>{!review && <button type="button" className="ga-btn-secondary mt-2" onClick={refreshEvidence}>Try again</button>}</div>}
  </section>
}
