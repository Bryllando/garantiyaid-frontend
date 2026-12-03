import { useEffect, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, requestBurialReferral, requestBurialReferrals, reviewMobileBurialIntake } from '../../auth/staffAuth.js'
import { ConfirmationDialog } from '../ui/confirmation-dialog.jsx'
import { Icon } from '../ui/icon.jsx'
import { programApplicationStatus } from '../../utils/programApplication.js'
import { profileChangeFields } from '../../utils/profileChanges.js'
import BeneficiaryDocumentPreview from './BeneficiaryDocumentPreview.jsx'

const detailNames = {
  firstName: 'First name', middleName: 'Middle name', lastName: 'Last name', birthDate: 'Birth date', sex: 'Sex',
  address: 'Complete address', sitioPurok: 'Sitio / Purok', contactNumber: 'Mobile number', email: 'Email address', philsysNumber: 'PhilSys number',
  deceasedName: 'Deceased person', deathDate: 'Date of death', relationship: 'Applicant’s relationship', purpose: 'Reason for assistance',
}
const labels = { NOT_CHECKED: 'Waiting for face check', MATCHED: 'Face matched', MISMATCH: 'Face check did not pass', UNAVAILABLE: 'Face check unavailable', FACE_MISMATCH: 'Face did not match', LIVENESS_NOT_CONFIRMED: 'Live selfie could not be verified' }
const officeFields = { receivingOffice: 'Receiving office', receivingAddress: 'Receiving office address', sendingOffice: 'Sending office', signatoryName: 'Signatory name', signatoryPosition: 'Signatory position' }
const documentLabel = file => file.documentName || file.documentType.toLowerCase().replaceAll('_', ' ')
const correctionItems = intake => [
  ...Object.entries(intake.kind === 'PROFILE_CHANGE' ? profileChangeFields : detailNames)
    .filter(([key]) => Object.hasOwn(intake.kind === 'PROFILE_CHANGE' ? intake.details.changes : intake.details, key)),
  ...intake.files.map(file => [file.fileId, file.originalFileName]),
  ...(intake.kind === 'REGISTRATION' ? [['selfie', 'Live selfie']] : []),
  ...(intake.details.program ? [['program', 'Requested program']] : []),
]

export function IntakeEvidence({ intake, isAdmin, token, onSessionExpired, onNavigate, showDetails = true }) {
  const [preview, setPreview] = useState(null)
  const [selfieExpired, setSelfieExpired] = useState(false)
  const registration = intake.kind === 'REGISTRATION'
  const DocumentsHeading = registration ? 'h5' : 'h4'
  const availableSelfie = isAdmin && intake.selfieExpiresAt && !selfieExpired
  const faceLabel = labels[intake.faceCheck?.failureReason] ?? labels[intake.faceCheck?.result] ?? labels.NOT_CHECKED
  const program = intake.details.program
  const application = program?.application
  const applicationPath = application?.enrollmentId ? `/enrollments?enrollment=${encodeURIComponent(application.enrollmentId)}` : ''
  const targets = intake.correction?.targets?.length
    ? correctionItems(intake).filter(([key]) => intake.correction.targets.includes(key))
    : []
  useEffect(() => {
    if (!availableSelfie) return
    const expiresIn = Math.max(0, Date.parse(intake.selfieExpiresAt) - Date.now())
    const timeout = window.setTimeout(() => {
      setSelfieExpired(true)
      setPreview(current => current && !current.documentId ? null : current)
    }, expiresIn)
    return () => window.clearTimeout(timeout)
  }, [availableSelfie, intake.selfieExpiresAt])
  return <div className="space-y-5">
    {showDetails && <section className="rounded-xl border border-line px-4 py-4 sm:p-5">
      <h4 className="font-semibold text-ink">Submitted details</h4>
      <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {Object.entries(detailNames).filter(([key]) => intake.details[key]).map(([key, label]) => <div key={key} className="min-w-0"><dt className="text-xs font-semibold text-muted-copy">{label}</dt><dd className="mt-1 break-words text-sm text-ink">{['birthDate', 'deathDate'].includes(key) ? intake.details[key].slice(0, 10) : intake.details[key]}</dd></div>)}
      </dl>
      {program && <div className="mt-4 border-t border-line pt-3 text-sm">
        <p className="text-xs font-semibold text-muted-copy">Requested program</p>
        <p className="mt-1 break-words font-semibold text-ink">{program.programName}</p>
        <p className="mt-1 text-copy">{programApplicationStatus(application?.status)}</p>
        {application?.message && <p className="mt-1 text-muted-copy">{application.message}</p>}
        {applicationPath && <a href={applicationPath} onClick={onNavigate ? event => { event.preventDefault(); onNavigate(applicationPath) } : undefined} className="ga-admin-link">View application</a>}
      </div>}
    </section>}
    <section aria-label={registration ? 'Registration evidence' : 'Documents'} className="overflow-hidden rounded-xl border border-line">
      {registration && <h4 className="border-b border-line bg-slate-50 px-4 py-3 font-semibold text-ink sm:px-5">Registration evidence</h4>}
      <DocumentsHeading className="px-4 pt-4 text-sm font-semibold text-ink sm:px-5">{registration ? 'Submitted documents' : 'Documents'}</DocumentsHeading>
      {intake.files.length ? <ul className="divide-y divide-line">{intake.files.map(file => <li key={file.fileId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"><div className="min-w-0"><p className="text-sm font-semibold text-ink">{file.isPhotoId ? 'Photo ID' : documentLabel(file)}</p><p className="break-all text-xs text-muted-copy">{file.originalFileName}</p></div><button type="button" className="ga-btn-secondary" onClick={() => setPreview({ ...file, documentId: file.fileId, reviewStatus: 'SUBMITTED' })}>{file.isPhotoId ? 'Preview photo ID' : 'Preview document'}</button></li>)}</ul> : <p className="px-4 py-3 text-sm text-copy sm:px-5">No documents submitted.</p>}
      {registration && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-4 sm:px-5">
        <div className="min-w-0"><h5 className="text-sm font-semibold text-ink">Live selfie and face check</h5><p className="mt-1 text-sm text-copy">{faceLabel}{intake.faceCheck?.result !== 'NOT_CHECKED' && intake.faceCheck?.source && ` · ${intake.faceCheck.source === 'EXISTING_FACE' ? 'Existing face reference' : 'Photo ID'}`}</p>
          {!availableSelfie && <p className="mt-1 text-sm text-muted-copy">{intake.selfieExpiresAt && !isAdmin ? 'Only System Admins can preview the registration selfie.' : 'Selfie preview unavailable.'}</p>}
        </div>
        {availableSelfie && <button type="button" className="ga-btn-secondary" onClick={() => setPreview({ originalFileName: 'Submitted selfie', documentType: 'SELFIE', reviewStatus: 'PRIVATE' })}>Preview selfie</button>}
      </div>}
    </section>
    {intake.correction?.note && <section className="rounded-xl border border-line p-4 text-sm text-copy">
      <h4 className="font-semibold text-ink">{intake.status === 'REJECTED' ? 'Reason declined' : 'Correction requested'}</h4>
      <p className="mt-1 whitespace-pre-wrap break-words">{intake.correction.note}</p>
      {targets.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{targets.map(([key, label]) => <li key={key} className="break-words">{label}</li>)}</ul>}
    </section>}
    {preview && <BeneficiaryDocumentPreview document={preview} intakeId={intake.intakeId} isSelfie={!preview.documentId} token={token} onSessionExpired={onSessionExpired} onClose={() => setPreview(null)} />}
  </div>
}

export function IntakeCorrectionTargets({ intake, selected, onChange }) {
  const choices = correctionItems(intake)
  return <fieldset className="mt-4 space-y-2"><legend className="text-sm font-semibold">Which items need correction?</legend>{choices.map(([key, label]) => <label key={key} className="flex items-start gap-2 text-sm leading-6"><input className="mt-1 size-4 shrink-0 accent-brand-blue" type="checkbox" checked={selected.includes(key)} onChange={event => onChange(event.target.checked ? [...selected, key] : selected.filter(item => item !== key))} /><span className="break-all">{label}</span></label>)}</fieldset>
}

export function BurialIntakeReview({ intake, isAdmin, token, onSessionExpired, onReviewed, onNavigate }) {
  const [decision, setDecision] = useState('')
  const [targets, setTargets] = useState([])
  const [office, setOffice] = useState({})
  const [referrals, setReferrals] = useState(null)
  const [referralId, setReferralId] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const beneficiaryId = intake.account.beneficiaryId
  useEffect(() => {
    if (decision !== 'ATTACH' || !beneficiaryId) return
    let active = true
    requestBurialReferrals(token, { beneficiaryId, pageSize: 100 })
      .then(result => { if (active) setReferrals(result.referrals.filter(item => ['DRAFT', 'NEEDS_CORRECTION'].includes(item.status))) })
      .catch(failure => { if (active) setError(getAuthErrorMessage(failure)) })
    return () => { active = false }
  }, [decision, beneficiaryId, token])

  async function review(action, fields) {
    setSaving(true)
    setError('')
    try {
      const result = await reviewMobileBurialIntake(token, intake.intakeId, { decision: action, revision: intake.revision, ...fields })
      if (result.referralId) onNavigate(`/burial-referrals?referral=${encodeURIComponent(result.referralId)}`)
      onReviewed(action === 'RETURN' ? 'Burial request returned for correction.' : 'Mobile documents added to the burial referral.', action === 'RETURN' ? 'REJECTED' : 'LINKED')
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
      throw failure
    } finally { setSaving(false) }
  }

  async function saveReferral(event) {
    event.preventDefault()
    if (saving) return
    if (decision === 'CREATE') { await review('CREATE', { office }).catch(() => {}); return }
    setSaving(true)
    try {
      const referral = await requestBurialReferral(token, referralId)
      await review('ATTACH', { referralId, referralVersion: referral.version })
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
    } finally { setSaving(false) }
  }

  return <section className="space-y-5 px-4 py-5 sm:px-6">
    <IntakeEvidence intake={intake} isAdmin={isAdmin} token={token} onSessionExpired={onSessionExpired} />
    {intake.status === 'SUBMITTED' && <div className="space-y-4 border-t border-line pt-4">
      <div className="flex flex-wrap gap-2"><button type="button" className="ga-btn-secondary" onClick={() => { setError(''); setDecision('RETURN') }} disabled={saving}>Request correction</button>{!isAdmin && beneficiaryId && <><button type="button" className="ga-btn-primary" disabled={saving} onClick={() => { setError(''); setDecision('CREATE') }}>Create referral draft</button><button type="button" className="ga-btn-secondary" disabled={saving} onClick={() => { setError(''); setDecision('ATTACH') }}>Attach to existing referral</button></>}</div>
      {!beneficiaryId && <p className="text-sm text-copy">Link the applicant’s beneficiary record before opening a referral.</p>}
      {isAdmin && beneficiaryId && <p className="text-sm text-copy">This request is waiting for a referral draft. The facilitator assigned to the applicant’s barangay can create it from Burial referrals → Mobile burial requests.</p>}
      {['ATTACH', 'CREATE'].includes(decision) && <form className="space-y-4 rounded-xl border border-line p-4" onSubmit={saveReferral}>
        {decision === 'CREATE' ? <div className="grid gap-4 sm:grid-cols-2">{Object.entries(officeFields).map(([key, label]) => <label className="ga-label" key={key}>{label}<input required className="ga-input mt-1" maxLength={key === 'receivingAddress' ? 300 : 150} value={office[key] ?? ''} onChange={event => setOffice(current => ({ ...current, [key]: event.target.value }))} /></label>)}</div> : <label className="ga-label">Existing referral<select className="ga-input mt-1" required value={referralId} onChange={event => setReferralId(event.target.value)}><option value="">{referrals ? 'Choose a referral' : 'Loading referrals…'}</option>{referrals?.map(referral => <option key={referral.referralId} value={referral.referralId}>{referral.deceasedName} · {referral.status.toLowerCase().replaceAll('_', ' ')}</option>)}</select></label>}
        <button className="ga-btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : decision === 'CREATE' ? 'Save draft' : 'Attach documents'}</button>
      </form>}
      {error && decision !== 'RETURN' && <p role="alert" className="text-sm text-brand-red">{error}</p>}
    </div>}
    {intake.referralId && <button type="button" className="ga-btn-secondary" onClick={() => onNavigate(`/burial-referrals?referral=${encodeURIComponent(intake.referralId)}`)}><Icon name="arrowRight" className="size-4" />Open burial referral</button>}
    <ConfirmationDialog open={decision === 'RETURN'} title="Request a burial correction" description="The applicant can update and send the same request again." actionLabel="Send correction request" reasonLabel="Correction needed" error={error} onCancel={() => setDecision('')} onConfirm={note => review('RETURN', { note, targets })}>
      <IntakeCorrectionTargets intake={intake} selected={targets} onChange={setTargets} />
    </ConfirmationDialog>
  </section>
}
