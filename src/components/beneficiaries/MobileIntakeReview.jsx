import { useEffect, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, requestBurialReferrals, reviewMobileBurialIntake } from '../../auth/staffAuth.js'
import { ConfirmationDialog } from '../ui/confirmation-dialog.jsx'
import { Icon } from '../ui/icon.jsx'
import { programApplicationStatus } from '../../utils/programApplication.js'
import { profileChangeFields } from '../../utils/profileChanges.js'
import BeneficiaryDocumentPreview from './BeneficiaryDocumentPreview.jsx'
import BurialOfficeFields from './BurialOfficeFields.jsx'
import { applicantSendingOffice } from '../../utils/burialOffice.js'

const detailNames = {
  firstName: 'First name', middleName: 'Middle name', lastName: 'Last name', birthDate: 'Birth date', sex: 'Sex',
  address: 'Complete address', sitioPurok: 'Sitio / Purok', contactNumber: 'Mobile number', email: 'Email address', philsysNumber: 'PhilSys number',
  deceasedName: 'Deceased person', deathDate: 'Date of death', relationship: 'Applicant’s relationship', purpose: 'Reason for assistance',
}
const labels = { NOT_CHECKED: 'Waiting for face check', MATCHED: 'Face matched', MISMATCH: 'Face check did not pass', UNAVAILABLE: 'Face check unavailable', FACE_MISMATCH: 'Face did not match', LIVENESS_NOT_CONFIRMED: 'Live selfie could not be verified' }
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
  const [officeEdits, setOfficeEdits] = useState({})
  const [referrals, setReferrals] = useState(null)
  const [referralError, setReferralError] = useState('')
  const [referralId, setReferralId] = useState('')
  const [referralPage, setReferralPage] = useState(1)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const beneficiaryId = intake.account.beneficiaryId
  const { deceasedName, deathDate } = intake.details
  const office = { sendingOffice: applicantSendingOffice(intake.applicantBarangay), ...officeEdits }
  const selectedReferral = referrals?.referrals.find(item => item.referralId === referralId)

  useEffect(() => {
    if (decision !== 'ATTACH' || !beneficiaryId) return
    let active = true
    requestBurialReferrals(token, { beneficiaryId, deceasedName, deathDate, editableOnly: true, pageSize: 50, page: referralPage })
      .then(result => { if (active) setReferrals(result) })
      .catch(failure => {
        if (!active) return
        if (isSessionExpiredError(failure)) onSessionExpired()
        else setReferralError(getAuthErrorMessage(failure))
      })
    return () => { active = false }
  }, [decision, beneficiaryId, deceasedName, deathDate, referralPage, retry, token, onSessionExpired])

  function refreshReferrals(page = 1) {
    setReferrals(null)
    setReferralError('')
    setReferralId('')
    setError('')
    setReferralPage(page)
    setRetry(value => value + 1)
  }

  function choose(action) {
    if (decision === action) return
    setError('')
    if (action === 'ATTACH') refreshReferrals()
    setDecision(action)
  }

  async function review(action, fields) {
    setSaving(true)
    setError('')
    try {
      const result = await reviewMobileBurialIntake(token, intake.intakeId, { decision: action, revision: intake.revision, ...fields })
      if (result.referralId) onNavigate(`/burial-referrals?referral=${encodeURIComponent(result.referralId)}`)
      const message = { RETURN: 'Burial request returned for correction.', CREATE: 'Burial referral draft created.', ATTACH: 'Mobile documents added to the burial referral.' }
      onReviewed(message[action], action === 'RETURN' ? 'REJECTED' : 'LINKED')
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
      throw failure
    } finally { setSaving(false) }
  }

  async function saveReferral(event) {
    event.preventDefault()
    if (saving) return
    if (decision === 'CREATE') await review('CREATE', { office }).catch(() => {})
    else if (selectedReferral) await review('ATTACH', { referralId, referralVersion: selectedReferral.version }).catch(() => {})
  }

  return <section className="space-y-5 px-4 py-5 sm:px-6">
    <IntakeEvidence intake={intake} isAdmin={isAdmin} token={token} onSessionExpired={onSessionExpired} />
    {intake.status === 'SUBMITTED' && <div className="space-y-4 border-t border-line pt-4">
      <div className="flex flex-wrap gap-2">{beneficiaryId && <>
        <button type="button" className={decision === 'ATTACH' ? 'ga-btn-secondary' : 'ga-btn-primary'} aria-pressed={decision === 'CREATE'} disabled={saving} onClick={() => choose('CREATE')}>Create referral draft</button>
        <button type="button" className={decision === 'ATTACH' ? 'ga-btn-primary' : 'ga-btn-secondary'} aria-pressed={decision === 'ATTACH'} disabled={saving} onClick={() => choose('ATTACH')}>Add files to an existing draft</button>
      </>}<button type="button" className="ga-btn-secondary" onClick={() => choose('RETURN')} disabled={saving}>Request correction</button></div>
      {!beneficiaryId && <p className="text-sm text-copy">Link the applicant’s beneficiary record before opening a referral.</p>}
      {['ATTACH', 'CREATE'].includes(decision) && <form className="space-y-4 rounded-xl border border-line p-4 sm:p-5" onSubmit={saveReferral}>
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <legend className="font-bold text-ink">{decision === 'CREATE' ? 'New burial referral draft' : 'Add submitted documents'}</legend>
          {decision === 'CREATE' ? <>
            <p className="text-sm text-copy">The draft will include the submitted details and documents.</p>
            <BurialOfficeFields token={token} values={office} onChange={patch => setOfficeEdits(current => ({ ...current, ...patch }))} onSessionExpired={onSessionExpired} />
          </> : <>
            <p className="text-sm leading-6 text-copy">Choose a draft for the same applicant, deceased person, and date of death. The submitted documents will be added to that referral.</p>
            {referralError ? <div className="space-y-2">
              <p role="alert" className="text-sm text-brand-red">{referralError}</p>
              <button type="button" className="ga-btn-secondary" onClick={() => refreshReferrals(referralPage)}>Retry matching drafts</button>
            </div> : !referrals ? <p role="status" className="text-sm text-muted-copy">Checking for matching drafts…</p>
              : referrals.referrals.length === 0 ? <p className="rounded-lg border border-dashed border-line p-3 text-sm text-copy">No matching editable drafts. Choose Create referral draft to start one.</p>
                : <div>
                  <label htmlFor="burial-attach-referral" className="ga-label">Matching referral draft</label>
                  <select id="burial-attach-referral" className="ga-input mt-2 min-w-0" required value={referralId} onChange={event => setReferralId(event.target.value)}>
                    <option value="">Select a draft</option>
                    {referrals.referrals.map(referral => <option key={referral.referralId} value={referral.referralId}>
                      {referral.receivingOffice} · {referral.status === 'DRAFT' ? 'Draft' : 'Needs correction'} · {referral.createdAt.slice(0, 10)} · {referral.referralId.slice(0, 8).toUpperCase()}
                    </option>)}
                  </select>
                  {referrals.pagination.totalPages > 1 && <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-copy">
                    <button type="button" className="ga-btn-secondary" disabled={referralPage === 1} onClick={() => refreshReferrals(referralPage - 1)}>Previous drafts</button>
                    <span>Page {referralPage} of {referrals.pagination.totalPages}</span>
                    <button type="button" className="ga-btn-secondary" disabled={referralPage >= referrals.pagination.totalPages} onClick={() => refreshReferrals(referralPage + 1)}>Next drafts</button>
                  </div>}
                </div>}
          </>}
          {error && <div className="space-y-2">
            <p role="alert" className="text-sm text-brand-red">{error}</p>
            {decision === 'ATTACH' && <button type="button" className="ga-btn-secondary" onClick={() => refreshReferrals(referralPage)}>Refresh matching drafts</button>}
          </div>}
          <button className="ga-btn-primary" type="submit" disabled={saving || (decision === 'ATTACH' && !selectedReferral)}>
            {saving ? 'Saving…' : decision === 'CREATE' ? 'Save draft' : 'Attach documents'}
          </button>
        </fieldset>
      </form>}
    </div>}
    {intake.referralId && <button type="button" className="ga-btn-secondary" onClick={() => onNavigate(`/burial-referrals?referral=${encodeURIComponent(intake.referralId)}`)}><Icon name="arrowRight" className="size-4" />Open burial referral</button>}
    <ConfirmationDialog open={decision === 'RETURN'} title="Request a burial correction" description="The applicant can update and send the same request again." actionLabel="Send correction request" reasonLabel="Correction needed" error={error} onCancel={() => setDecision('')} onConfirm={note => review('RETURN', { note, targets })}>
      <IntakeCorrectionTargets intake={intake} selected={targets} onChange={setTargets} />
    </ConfirmationDialog>
  </section>
}
