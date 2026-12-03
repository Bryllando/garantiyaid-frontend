import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ConfirmationDialog } from '../ui/confirmation-dialog.jsx'
import { Icon } from '../ui/icon.jsx'
import { SkeletonRows } from '../ui/skeleton.jsx'
import { checkMobileIntakeFace, getAuthErrorMessage, isSessionExpiredError, requestBeneficiaryList, requestMobileAccount, requestMobileAccounts, requestMobileBurialIntakes, requestMobileIntake, reviewMobileAccount, reviewMobileIdentity, updateBeneficiary } from '../../auth/staffAuth.js'
import { BurialIntakeReview, IntakeCorrectionTargets, IntakeEvidence } from './MobileIntakeReview.jsx'
import { registrationProgramSummary } from '../../utils/programApplication.js'
import { displayMobileContact, localMobileDigits } from '../../utils/philippineMobile.js'
import DeleteMobileAccount from './DeleteMobileAccount.jsx'

const fullName = person => [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ')
const date = value => new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value))
const submissionDate = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
const normalizedName = person => fullName(person).trim().toLowerCase().replace(/\s+/g, ' ')
const birthDateKey = person => person.birthDate.slice(0, 10)
const identityStatusLabels = {
  MATCHED: 'Identity awaiting approval', APPROVED: 'Identity approved', CORRECTION: 'Identity correction requested',
}
const photoIdReviewLabels = {
  SUBMITTED: 'Awaiting document review', ACCEPTED: 'Accepted', REJECTED: 'Rejected', REMOVED: 'Removed',
}
const faceCheckHelp = {
  MISMATCH: 'The face check did not pass. Review the submitted identity evidence or request a new selfie.',
  FACE_MISMATCH: 'The selfie did not match the reference. Review the submitted identity evidence and request a correction if needed.',
  LIVENESS_NOT_CONFIRMED: 'The face service could not verify that the selfie was live. Request a new selfie taken directly in the mobile app.',
  PROCESSOR_TIMEOUT: 'The face service took too long. Retry the face check with the same evidence.',
  PHOTO_ID_UNREADABLE: 'The face service could not read the portrait on the submitted photo ID.',
  SELFIE_UNREADABLE: 'The selfie could not be checked. Request a new live selfie with one clear face.',
  UNAVAILABLE: 'Retry the face check. If it stays unavailable, ask the system administrator to check the face service.',
}

function LinkReview({ isAdmin, account, token, onSessionExpired, onReviewed, onOpenRecord, onRegister, onNavigate }) {
  const [search, setSearch] = useState(account.lastName)
  const [filters, setFilters] = useState({ search: account.lastName, page: 1 })
  const [results, setResults] = useState(null)
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [decision, setDecision] = useState(null)
  const [decisionError, setDecisionError] = useState('')
  const [identityChecked, setIdentityChecked] = useState(false)
  const [intake, setIntake] = useState(null)
  const [intakeError, setIntakeError] = useState('')
  const [intakeReload, setIntakeReload] = useState(0)
  const [checkingFace, setCheckingFace] = useState(false)
  const [correctionTargets, setCorrectionTargets] = useState([])
  const [completedLink, setCompletedLink] = useState(null)
  const [contactUpdateError, setContactUpdateError] = useState('')
  const [updatingContact, setUpdatingContact] = useState(false)
  const contactHeading = useRef(null)
  const verifiedMobile = account.contact?.mobileVerified ? account.contact.mobileNumber : null
  const intakeId = account.intakes?.[0]?.intakeId
  const currentTarget = selected?.beneficiaryId ?? null
  const targetCheck = intake?.faceCheck?.beneficiaryId === currentTarget ? intake?.faceCheck : null
  const faceReady = !account.awaitingEvidence && (!intakeId || targetCheck?.result === 'MATCHED')
  const needsSelfie = ['LIVENESS_NOT_CONFIRMED', 'SELFIE_UNREADABLE'].includes(targetCheck?.failureReason)
  const needsPhotoId = targetCheck?.failureReason === 'PHOTO_ID_UNREADABLE'
  const photoIdFile = intake?.files.find(file => file.isPhotoId)
  const inPerson = !selected && !faceReady && isAdmin && account.phoneVerified && photoIdFile
    && intake?.status === 'SUBMITTED' && ['NOT_CHECKED', 'UNAVAILABLE'].includes(intake.faceCheck?.result)
  const searchReady = results && !loading && !error && search.trim() === filters.search
  const selectedIsLinked = selected?.mobileAccount?.status === 'LINKED'
  const transferring = decision?.type === 'TRANSFER'
  const confirmOwnership = transferring || decision?.type === 'LINK'
  const exactLinkedMatch = !selected && !loading && !error && results?.beneficiaries.some(person => (
    person.mobileAccount?.status === 'LINKED' && normalizedName(person) === normalizedName(account) && birthDateKey(person) === birthDateKey(account)
  ))
  const nameDiffers = selected && normalizedName(selected) !== normalizedName(account)
  const birthDateDiffers = selected && birthDateKey(selected) !== birthDateKey(account)
  const identityEvidence = account.identityEvidence
  const identityDocument = identityEvidence?.document
  const reviewIdentityPath = identityDocument && `/beneficiaries?beneficiary=${encodeURIComponent(account.beneficiaryId)}&identityDocument=${encodeURIComponent(identityDocument.documentId)}&identityRequest=${encodeURIComponent(account.accountId)}#identity-photo-document`
  const pickupProfilePath = `/biometrics?beneficiary=${encodeURIComponent(account.beneficiaryId)}`

  useEffect(() => {
    if (completedLink) contactHeading.current?.focus()
  }, [completedLink])

  useEffect(() => {
    if (!intakeId) return
    let active = true
    requestMobileIntake(token, intakeId).then(evidence => { if (active) setIntake(evidence) }).catch(failure => {
      if (!active) return
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setIntakeError(getAuthErrorMessage(failure))
    })
    return () => { active = false }
  }, [intakeId, token, onSessionExpired, intakeReload])

  useEffect(() => {
    if (account.status !== 'PENDING') return
    let active = true
    requestBeneficiaryList(token, { ...filters, pageSize: 10, barangayId: account.barangayId })
      .then(data => { if (active) { setResults(data); setLoading(false) } })
      .catch(failure => { if (!active) return; if (isSessionExpiredError(failure)) onSessionExpired(); else { setError(getAuthErrorMessage(failure)); setLoading(false) } })
    return () => { active = false }
  }, [account.status, account.barangayId, token, filters, onSessionExpired])

  function findRecords(event) {
    event.preventDefault()
    setError(''); setLoading(true); setSelected(null)
    setFilters({ search: search.trim(), page: 1 })
  }

  function beginRegistration() {
    onRegister(intake ? {
      ...account, ...intake.details, barangayId: account.barangayId, intakeRevision: intake.revision,
      ...(inPerson && { verificationMethod: 'IN_PERSON' }),
    } : account, intake)
  }

  function requestCorrection() {
    const target = needsSelfie ? 'selfie' : needsPhotoId ? photoIdFile?.fileId : null
    setDecisionError('')
    setCorrectionTargets(target ? [target] : [])
    setDecision({ type: 'REJECT' })
  }

  async function checkFace() {
    setCheckingFace(true)
    setIntakeError('')
    try {
      const faceCheck = await checkMobileIntakeFace(token, intakeId, { revision: intake.revision, ...(currentTarget ? { beneficiaryId: currentTarget } : {}) })
      setIntake(current => ({ ...current, faceCheck, revision: faceCheck.revision }))
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setIntakeError(getAuthErrorMessage(failure))
    } finally { setCheckingFace(false) }
  }

  async function confirm(note) {
    setDecisionError('')
    try {
      if (['APPROVE','RETURN'].includes(decision.type)) {
        await reviewMobileIdentity(token, account.accountId, { decision: decision.type, revision: account.revision, note })
        onReviewed(decision.type === 'APPROVE' ? 'Account identity approved.' : 'Identity returned for correction.')
        return
      }
      const updated = await reviewMobileAccount(token, account.accountId, {
        decision: decision.type, revision: account.revision, note,
        ...(intake ? { intakeRevision: intake.revision } : {}),
        ...(decision.type === 'REJECT' && correctionTargets.length ? { targets: correctionTargets } : {}),
        ...(confirmOwnership ? { beneficiaryId: decision.person.beneficiaryId, confirmedIdentity: identityChecked } : decision.type === 'RECOVERY' ? { beneficiaryId: decision.person.beneficiaryId } : {}),
      })
      setDecision(null)
      const linkResult = ['Mobile account linked to the existing beneficiary.', registrationProgramSummary(updated.registrationProgram)].filter(Boolean).join(' ')
      if (decision.type === 'LINK' && updated.contactMismatch) {
        setCompletedLink({ account: updated, message: linkResult })
        return
      }
      onReviewed(transferring ? 'Record moved to the verified mobile number. The old number was signed out.' : decision.type === 'LINK' ? linkResult : decision.type === 'RECOVERY' ? 'Applicant referred to account recovery.' : 'Request returned for correction.', updated.status)
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setDecisionError(`${getAuthErrorMessage(failure)} Close this confirmation and refresh the requests if the record changed.`)
      throw failure
    }
  }

  async function useVerifiedNumber() {
    if (updatingContact) return
    setContactUpdateError('')
    setUpdatingContact(true)
    const { account: { beneficiaryId, contactMismatch, status }, message } = completedLink
    try {
      await updateBeneficiary(token, beneficiaryId, { contactNumber: contactMismatch.mobile, expectedContactNumber: contactMismatch.record })
      onReviewed(message + ' The beneficiary record now uses the verified number.', status)
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setContactUpdateError(getAuthErrorMessage(failure))
    } finally { setUpdatingContact(false) }
  }

  if (completedLink) {
    const { account: { beneficiaryId, contactMismatch, status }, message } = completedLink
    return <section className="space-y-4 p-5 sm:p-6" aria-labelledby="mobile-contact-review-title">
      <h3 id="mobile-contact-review-title" ref={contactHeading} tabIndex={-1} className="text-xl font-bold text-ink">Mobile account linked</h3>
      <p className="text-sm text-copy">The app verified a different number. Choose which number to use on the official beneficiary record.</p>
      <dl className="grid gap-3 rounded-lg border border-line bg-slate-50 p-4 text-sm sm:grid-cols-2">
        <div><dt className="text-copy">Current record number</dt><dd className="mt-1 break-words font-bold text-ink">{displayMobileContact(contactMismatch.record)}</dd></div>
        <div><dt className="text-copy">Verified by SMS</dt><dd className="mt-1 break-words font-bold text-ink">{displayMobileContact(contactMismatch.mobile)}</dd></div>
      </dl>
      {contactUpdateError && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-brand-red">{contactUpdateError}</p>}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <button type="button" className="ga-btn-primary whitespace-normal" onClick={useVerifiedNumber} disabled={updatingContact}>{updatingContact ? 'Updating…' : 'Update record to the verified number'}</button>
        <button type="button" className="ga-btn-secondary" onClick={() => onReviewed(message, status)} disabled={updatingContact}>Keep record number</button>
        {contactUpdateError && <button type="button" className="ga-btn-secondary" onClick={() => onOpenRecord(beneficiaryId)} disabled={updatingContact}>Open beneficiary record</button>}
      </div>
    </section>
  }

  return <section aria-labelledby="mobile-request-review-title" className="min-w-0 space-y-5 px-4 py-5 sm:px-6">
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-slate-50 px-4 py-4 sm:p-5">
      <div>
        <h3 id="mobile-request-review-title" tabIndex={-1} className="text-xl font-bold text-ink focus-visible:outline-brand-blue">{fullName(account)}</h3>
        <p className="mt-1 text-sm text-copy">Birth date: <strong>{date(account.birthDate)}</strong></p>
      </div>
      {isAdmin && account.phoneVerified && <DeleteMobileAccount account={account} name={fullName(account)} token={token}
        onSessionExpired={onSessionExpired} onDeleted={() => onReviewed('Mobile account deleted. The number can be registered again.', 'DELETED')} />}
    </div>
    {account.awaitingEvidence && <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-ink">
      <h4 className="font-semibold">Waiting for photo ID and selfie</h4>
      <p className="mt-1">The beneficiary can open My requests in the mobile app, complete their registration, and tap Submit request. Reopen this request after they send it.</p>
    </div>}
    {intake ? <IntakeEvidence intake={intake} isAdmin={isAdmin} token={token} onSessionExpired={onSessionExpired} onNavigate={onNavigate} /> : intakeId && !intakeError && <SkeletonRows label="Loading submitted evidence" rows={2} />}
    {intakeError && <div className="rounded-lg bg-danger-soft p-3 text-sm text-brand-red"><p role="alert">{intakeError}</p>{!intake && <button type="button" className="ga-btn-secondary mt-3" onClick={() => { setIntakeError(''); setIntakeReload(value => value + 1) }}>Retry evidence</button>}</div>}
    {account.status !== 'PENDING' ? <div className="mt-5 rounded-lg border border-line p-4">
      <h4 className="font-semibold">{account.status === 'LINKED' ? 'Linked beneficiary record' : account.intakes?.some(item => item.status === 'COMPLETED') ? 'Account recovery completed' : 'Correction requested'}</h4>
      {account.beneficiary && <><p className="mt-2 text-sm">{fullName(account.beneficiary)} · {date(account.beneficiary.birthDate)}</p><button type="button" className="ga-btn-secondary mt-3" onClick={() => onOpenRecord(account.beneficiaryId)}>Open beneficiary record<Icon name="arrowRight" className="size-4" /></button></>}
      {account.status === 'LINKED' && <><section className="mt-4 rounded-lg border border-line bg-slate-50 p-4" aria-label="Identity approval">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold">Identity approval</h4>
          <p className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${account.identityStatus === 'APPROVED' ? 'ga-status-success' : 'ga-status-warning'}`}>{identityStatusLabels[account.identityStatus] ?? 'Waiting for mobile identity check'}</p>
        </div>
        {['MATCHED', 'APPROVED'].includes(account.identityStatus) && <p className="mt-2 text-sm text-copy">The saved identity check matched the selfie to the photo ID below.</p>}
        {account.identityStatus === 'CORRECTION' && account.identityNote && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-copy">{account.identityNote}</p>}
        {identityDocument ? <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-white p-3">
          <div className="min-w-0"><p className="text-xs font-semibold text-muted-copy">Photo ID used for the identity check</p><p className="mt-1 break-all text-sm font-semibold">{identityDocument.originalFileName}</p><p className="mt-1 text-sm text-copy">{photoIdReviewLabels[identityDocument.reviewStatus] ?? 'Document status unavailable'}</p></div>
          {identityDocument.reviewStatus !== 'REMOVED' && <a className="ga-btn-secondary" href={reviewIdentityPath} onClick={event => { event.preventDefault(); onNavigate(reviewIdentityPath) }}>Review this photo ID<Icon name="arrowRight" className="size-4" /></a>}
        </div> : account.identityStatus === 'MATCHED' && <p className="mt-2 text-sm text-brand-red">The photo ID used for this match is unavailable.</p>}
        {account.identityStatus === 'MATCHED' && <div className="mt-3 space-y-3">
          <p className="text-sm text-copy">{!identityEvidence?.consentActive ? 'This check needs current consent. Return it for correction.' : identityDocument?.reviewStatus !== 'ACCEPTED' ? 'Review and accept this exact photo ID before approving identity.' : !identityEvidence?.canApprove ? 'An active beneficiary record and an eligible photo ID are required.' : 'Photo ID and consent are ready for System Admin approval.'}</p>
          {isAdmin && <div className="flex flex-wrap gap-2">
            {identityEvidence?.canApprove && <button type="button" className="ga-btn-primary" onClick={() => setDecision({ type: 'APPROVE' })}>Approve verified identity</button>}
            <button type="button" className="ga-btn-secondary" onClick={() => setDecision({ type: 'RETURN' })}>Return for correction</button>
          </div>}
        </div>}
      </section>
      <section className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-4" aria-label="Pickup face profile">
        <div><h4 className="font-semibold">Pickup face profile</h4><p className="mt-1 text-sm text-copy">Review consent and face enrollment for events that use a live face check.</p></div>
        <a className="ga-btn-secondary" href={pickupProfilePath} onClick={event => { event.preventDefault(); onNavigate(pickupProfilePath) }}>Open pickup face profile<Icon name="arrowRight" className="size-4" /></a>
      </section></>}
      {account.reviewNote && account.reviewNote !== intake?.correction?.note && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-copy">{account.reviewNote}</p>}
    </div> : <>
      <section className="rounded-xl border border-line px-4 py-4 sm:p-5" aria-label="Record match">
      <h4 className="font-semibold text-ink">Record match</h4>
      <form className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={findRecords}>
        <div className="min-w-0 flex-1"><label htmlFor="mobile-match-search" className="ga-label">Find an existing beneficiary in this barangay</label><div className="relative mt-2"><Icon name="search" className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-copy" /><input id="mobile-match-search" className="ga-input pl-10" maxLength={100} value={search} onChange={event => setSearch(event.target.value)} placeholder="Last name, email, or PhilSys number" /></div></div>
        <button type="submit" className="ga-btn-secondary" disabled={loading || checkingFace}>Search records</button>
      </form>
      {error && <p role="alert" className="mt-4 text-sm text-brand-red">{error} Search again to retry.</p>}
      {loading ? <SkeletonRows label="Finding beneficiary records" className="mt-5" rows={2} /> : !error && results && <>
        <p className="mt-4 text-xs leading-5 text-muted-copy">{results.pagination.total} matching records. Check these results, including imported records, before registering someone new.</p>
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {results.beneficiaries.map(person => <li key={person.beneficiaryId} className="p-3">
            <label className={`flex cursor-pointer items-start gap-3 rounded-md p-2 ${selected?.beneficiaryId === person.beneficiaryId ? 'bg-info-soft' : 'hover:bg-slate-50'}`}>
              <input type="radio" name="mobile-beneficiary-match" className="mt-1 size-4 shrink-0 accent-brand-blue" checked={selected?.beneficiaryId === person.beneficiaryId} disabled={person.status !== 'ACTIVE' || checkingFace} onChange={() => setSelected(person)} />
              <span className="min-w-0 text-sm"><strong className="block break-words">{fullName(person)}</strong><span className="mt-1 block text-copy">{date(person.birthDate)} · {person.barangay?.barangayName}</span><span className="mt-1 block break-words text-muted-copy">{person.address}</span>{person.status !== 'ACTIVE' && <span className="mt-1 block font-medium capitalize text-muted-copy">{person.status.toLowerCase()} record</span>}{person.mobileAccount?.status === 'LINKED' && <span className="mt-1 block font-medium text-muted-copy">Already linked to a mobile account</span>}</span>
            </label>
            {person.mobileAccount?.status === 'LINKED' && <button className="ga-btn-secondary mt-2" disabled={Boolean(intakeId && !intake) || checkingFace} onClick={() => { setDecisionError(''); setDecision({ type: 'RECOVERY', person }) }}>Refer to account recovery</button>}
          </li>)}
          {results.beneficiaries.length === 0 && <li className="p-4 text-sm leading-6 text-copy">No records found. Try another spelling or search by email or PhilSys number.</li>}
        </ul>
        {results.pagination.totalPages > 1 && <div className="mt-3 flex items-center justify-between gap-2 text-xs"><span>Page {results.pagination.page} of {results.pagination.totalPages}</span><div className="flex gap-2">{[-1, 1].map(direction => <button type="button" className="ga-btn-secondary" key={direction} disabled={direction < 0 ? filters.page <= 1 : filters.page >= results.pagination.totalPages} onClick={() => { setLoading(true); setSelected(null); setFilters(current => ({ ...current, page: current.page + direction })) }}>{direction < 0 ? 'Previous' : 'Next'}</button>)}</div></div>}
      </>}
      {(nameDiffers || birthDateDiffers) && <p className="mt-4 rounded-lg border border-line bg-slate-50 p-3 text-sm text-copy">
        {nameDiffers && birthDateDiffers ? 'The name and birth date differ from the mobile request.' : nameDiffers ? 'The name differs from the mobile request.' : 'The birth date differs from the mobile request.'} Check the official evidence or request a correction.
      </p>}
      {(selectedIsLinked || exactLinkedMatch) && <p className="mt-4 text-sm text-copy">{selectedIsLinked ? 'If the applicant needs to change their linked number, a System Admin can move the record after verifying the new number and comparing the face evidence.' : 'A record with the same name and birth date already has a mobile account. Select the record to compare face evidence, or use account recovery.'}</p>}
      {intake && !exactLinkedMatch && <div className="mt-4 space-y-2">
        {(!needsPhotoId && !needsSelfie && targetCheck?.result !== 'MISMATCH') && (
          <button type="button" className="ga-btn-secondary" disabled={checkingFace || !searchReady} onClick={checkFace}>{checkingFace ? 'Checking face…' : targetCheck?.result === 'UNAVAILABLE' ? 'Retry face check' : selected ? 'Check face for selected record' : 'Check face against photo ID'}</button>
        )}
        <p id="mobile-face-check-help" role="status" className={`text-sm leading-6 ${faceReady ? 'font-semibold text-brand-green' : 'text-copy'}`}>
          {checkingFace ? 'Comparing the submitted evidence. The face service can take longer on the first check.'
            : faceReady ? targetCheck.source === 'EXISTING_FACE' ? 'Selfie matched the selected record’s face reference.' : 'Selfie matched the submitted photo ID.'
              : faceCheckHelp[targetCheck?.failureReason] ?? faceCheckHelp[targetCheck?.result] ?? (inPerson ? 'Check the selfie against the photo ID, or verify the applicant in person.' : 'A successful face check is required before you can continue.')}
        </p>
        {inPerson && !checkingFace && <p id="mobile-in-person-help" className="rounded-lg border border-blue-200 bg-info-soft p-3 text-sm leading-6 text-copy">
          If the applicant is with you, check their original photo ID and ask them to show this request in their signed-in mobile app. Then choose Register and link beneficiary.
        </p>}
        {!isAdmin && !selected && !faceReady && (needsPhotoId || targetCheck?.result === 'UNAVAILABLE') && <p className="text-sm leading-6 text-copy">A System Administrator can review a new registration in person.</p>}
      </div>}
      </section>
      <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:flex-wrap sm:justify-end">
        <button type="button" className="ga-btn-secondary" disabled={Boolean(intakeId && !intake) || checkingFace} onClick={requestCorrection}>{needsSelfie ? 'Request new selfie' : needsPhotoId ? 'Request clearer photo ID' : 'Request correction'}</button>
        {isAdmin && selectedIsLinked && <button type="button" className="ga-btn-primary" aria-describedby={intake ? 'mobile-face-check-help' : undefined} disabled={!account.phoneVerified || !photoIdFile || intake.status !== 'SUBMITTED' || !faceReady || checkingFace || !searchReady} onClick={() => { setIdentityChecked(false); setDecisionError(''); setDecision({ type: 'TRANSFER', person: selected }) }}><Icon name="mobile" className="size-4" />Move record to this number</button>}
        {selected && !selectedIsLinked && <button type="button" className="ga-btn-primary" aria-describedby={intake ? 'mobile-face-check-help' : undefined} disabled={!faceReady || checkingFace || !searchReady} onClick={() => { setIdentityChecked(false); setDecisionError(''); setDecision({ type: 'LINK', person: selected }) }}><Icon name="mobile" className="size-4" />Review account link</button>}
        {!selected && !exactLinkedMatch && <button type="button" className="ga-btn-primary" aria-describedby={inPerson && !checkingFace ? 'mobile-in-person-help' : intake ? 'mobile-face-check-help' : undefined} disabled={(!faceReady && !inPerson) || checkingFace || !searchReady} onClick={beginRegistration}>Register and link beneficiary</button>}
      </div>
    </>}
    <ConfirmationDialog open={Boolean(decision)} onCancel={() => setDecision(null)} onConfirm={confirm} error={decisionError}
      title={transferring ? 'Move this record to the new number?' : decision?.type === 'RECOVERY' ? 'Refer this person for assisted recovery?' : decision?.type === 'APPROVE' ? 'Approve this account identity?' : decision?.type === 'LINK' ? 'Link this mobile account?' : 'Request an identity correction'}
      description={transferring ? `The verified number from this request will open ${fullName(decision.person)}’s record. The old number will be signed out. Record why the move is needed and what evidence you checked.` : decision?.type === 'RECOVERY' ? 'The applicant will be directed to the barangay office to recover the existing account. Record why this referral is needed.' : decision?.type === 'APPROVE' ? 'Confirm that the accepted photo ID belongs to the linked beneficiary. The beneficiary will see Verified in the mobile app.' : decision?.type === 'LINK' ? `Link ${fullName(account)} to ${fullName(decision.person)}, born ${date(decision.person.birthDate)}. This uses the existing record and keeps its documents and applications.` : 'Explain which identity details or evidence the account owner must correct. They can resubmit from the mobile app.'}
      reasonLabel={transferring ? 'Transfer reason and evidence checked' : decision?.type === 'APPROVE' ? 'Identity evidence reviewed' : decision?.type === 'LINK' ? 'Evidence checked and account ownership confirmed' : 'Correction needed'}
      actionLabel={transferring ? 'Confirm number change' : decision?.type === 'RECOVERY' ? 'Refer for recovery' : decision?.type === 'APPROVE' ? 'Approve identity' : decision?.type === 'LINK' ? 'Confirm account link' : 'Send correction request'}
      confirmDisabled={confirmOwnership && !identityChecked}>
      {decision?.type === 'LINK' && verifiedMobile && <div className="mt-4 rounded-lg border border-line bg-info-soft p-3 text-sm text-copy">
        <p>Verified by SMS <strong className="ml-1 text-ink">{displayMobileContact(verifiedMobile)}</strong></p>
        {!decision.person.contactNumber ? <p className="mt-1">This number will fill the empty contact field.</p>
          : localMobileDigits(decision.person.contactNumber) !== localMobileDigits(verifiedMobile) && <p className="mt-1">The current record uses {displayMobileContact(decision.person.contactNumber)}. You can review both numbers after linking.</p>}
      </div>}
      {confirmOwnership && <label className="mt-4 flex items-start gap-3 text-sm leading-6"><input type="checkbox" className="mt-1 size-4 shrink-0 accent-brand-blue" checked={identityChecked} onChange={event => setIdentityChecked(event.target.checked)} /><span>{transferring ? 'I checked the official ID against this beneficiary record and confirmed the applicant controls the new number.' : 'I verified that this mobile account belongs to the person in this beneficiary record.'}</span></label>}
      {decision?.type === 'REJECT' && intake && <IntakeCorrectionTargets intake={intake} selected={correctionTargets} onChange={setCorrectionTargets} />}
    </ConfirmationDialog>
  </section>
}

export default function MobileAccountRequestsDialog({ isAdmin, token, barangays, initialRequestId, initialRequestType, onClose, onNavigate, onSessionExpired, onRegister, onRefreshCount }) {
  const dialogRef = useRef(null)
  const backRef = useRef(null)
  const statusRef = useRef(null)
  const listRef = useRef(null)
  const returnPosition = useRef(null)
  const [type, setType] = useState(initialRequestType === 'BURIAL' ? 'BURIAL' : 'REGISTRATION')
  const [status, setStatus] = useState('PENDING')
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(initialRequestId ?? null)
  const [detail, setDetail] = useState(null)
  const [detailError, setDetailError] = useState('')
  const [detailReload, setDetailReload] = useState(0)
  const [notice, setNotice] = useState('')
  const [identityOnly, setIdentityOnly] = useState(false)
  const isBurial = type === 'BURIAL'
  const showIdentityFilter = !isBurial && status === 'LINKED'

  useEffect(() => { dialogRef.current.showModal() }, [])
  useEffect(() => { if (selectedId) backRef.current?.focus() }, [selectedId])
  useLayoutEffect(() => {
    if (selectedId || loading || !returnPosition.current || !listRef.current) return
    const { id, scrollTop } = returnPosition.current
    listRef.current.scrollTop = scrollTop
    const row = id && listRef.current.querySelector(`[data-request-id="${CSS.escape(id)}"]`)
    const focusTarget = row || statusRef.current
    focusTarget?.focus({ preventScroll: true })
    returnPosition.current = null
  }, [selectedId, loading])
  useEffect(() => {
    if (selectedId) return
    let active = true
    let fetching = false
    const load = isBurial ? requestMobileBurialIntakes : requestMobileAccounts
    async function loadList(background = false) {
      if (fetching) return
      fetching = true
      try {
        const result = await load(token, { status, page, ...(showIdentityFilter && identityOnly && { identity: 'MATCHED' }) })
        if (!active) return
        const lastPage = Math.max(1, result.pagination.totalPages)
        if (page > lastPage) { setPage(lastPage); return }
        setData(result)
        setError('')
        setLoading(false)
        onRefreshCount?.()
      } catch (failure) {
        if (!active) return
        if (isSessionExpiredError(failure)) onSessionExpired()
        else if (!background) { setError(getAuthErrorMessage(failure)); setLoading(false) }
      } finally { fetching = false }
    }
    function refreshVisible() {
      if (document.visibilityState === 'visible') void loadList(true)
    }
    void loadList()
    const timer = window.setInterval(refreshVisible, 10_000)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [token, isBurial, status, page, reload, onSessionExpired, selectedId, onRefreshCount, showIdentityFilter, identityOnly])
  useEffect(() => {
    if (!selectedId) return
    let active = true
    const load = isBurial ? requestMobileIntake : requestMobileAccount
    load(token, selectedId).then(result => { if (active) setDetail(result) }).catch(failure => {
      if (!active) return
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setDetailError(getAuthErrorMessage(failure))
    })
    return () => { active = false }
  }, [token, isBurial, selectedId, onSessionExpired, detailReload])

  function refresh() { setError(''); setLoading(true); setReload(value => value + 1) }
  function back() {
    returnPosition.current ??= { id: null, scrollTop: 0 }
    setSelectedId(null); setDetail(null); setDetailError('')
  }
  function openRequest(id) {
    returnPosition.current = { id, scrollTop: listRef.current?.scrollTop ?? 0 }
    setSelectedId(id)
  }
  function changeFilter(update) { update(); setPage(1); setError(''); setLoading(true); listRef.current?.scrollTo({ top: 0 }) }
  function reviewed(message, updatedStatus) {
    if (updatedStatus && updatedStatus !== status) {
      const key = isBurial ? 'intakes' : 'accounts'
      setData(current => current && { ...current, [key]: current[key].filter(row => (isBurial ? row.intakeId : row.accountId) !== selectedId) })
    }
    setNotice(message)
    back()
    onRefreshCount?.()
  }
  function openPath(path) { onClose(); onNavigate(path) }
  const rows = isBurial ? data?.intakes : data?.accounts

  return <dialog ref={dialogRef} aria-labelledby="mobile-requests-title" onCancel={event => { if (event.target === event.currentTarget) onClose() }} className="m-auto max-h-[calc(100dvh-1rem)] w-[min(54rem,calc(100%-1rem))] flex-col overflow-hidden rounded-xl border border-line bg-white p-0 text-ink shadow-lg backdrop:bg-slate-950/55 open:flex sm:max-h-[calc(100dvh-3rem)] sm:w-[min(54rem,calc(100%-3rem))]">
    <header className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-4 py-4 sm:px-6">
      <div className="min-w-0"><h2 id="mobile-requests-title" className="flex items-center gap-2 text-lg font-bold sm:text-xl"><Icon name="mobile" className="size-5 shrink-0 text-brand-blue" />Mobile account requests</h2>{!selectedId && <p className="mt-1 text-sm text-copy">Review registrations and burial submissions sent from mobile.</p>}</div>
      <button type="button" aria-label="Close mobile account requests" className="ga-btn-secondary shrink-0 px-3" onClick={onClose}><Icon name="close" className="size-5" /></button>
    </header>
    {selectedId ? <>
      <div className="shrink-0 border-b border-line bg-slate-50 px-4 py-2 sm:px-6">
        <button type="button" ref={backRef} className="ga-btn-secondary" onClick={back}><Icon name="arrowLeft" className="size-4" />Back to requests</button>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        {detailError ? <div className="p-5"><p role="alert" className="text-sm text-brand-red">{detailError}</p><button type="button" className="ga-btn-secondary mt-3" onClick={() => { setDetailError(''); setDetailReload(value => value + 1) }}>Retry request</button></div> : !detail ? <SkeletonRows label="Loading request details" rows={3} /> : isBurial ?
          <BurialIntakeReview intake={detail} isAdmin={isAdmin} token={token} onSessionExpired={onSessionExpired} onReviewed={reviewed} onNavigate={openPath} /> :
          <LinkReview account={detail} isAdmin={isAdmin} token={token} onSessionExpired={onSessionExpired} onRegister={onRegister} onReviewed={reviewed} onNavigate={openPath} onOpenRecord={id => openPath('/beneficiaries?beneficiary=' + encodeURIComponent(id))} />}
      </div>
    </> : <>
      <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-line bg-slate-50 px-4 py-3 sm:px-6">
        <label className="ga-label flex-1 sm:flex-none">Request type<select className="ga-input mt-1" value={type} onChange={event => changeFilter(() => setType(event.target.value))}><option value="REGISTRATION">Registration</option><option value="BURIAL">Burial</option></select></label>
        <label className="ga-label flex-1 sm:flex-none">Request status<select ref={statusRef} className="ga-input mt-1" value={status} onChange={event => changeFilter(() => setStatus(event.target.value))}><option value="PENDING">Needs review</option><option value="LINKED">{isBurial ? 'Completed' : 'Linked accounts'}</option><option value="REJECTED">Correction requested</option></select></label>
        <button type="button" className="ga-btn-secondary sm:ml-auto" onClick={refresh} disabled={loading}><Icon name="reset" className="size-4" />Refresh</button>
        {showIdentityFilter && <label className="flex min-h-11 w-full items-center gap-2 text-sm font-medium text-copy"><input type="checkbox" className="size-4 accent-brand-blue" checked={identityOnly} onChange={event => changeFilter(() => setIdentityOnly(event.target.checked))} />Identity awaiting approval only</label>}
      </div>
      <div ref={listRef} className="min-h-0 overflow-y-auto overscroll-contain">
        {notice && <p role="status" className="mx-4 mt-4 flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-800 sm:mx-6"><Icon name="check" className="mt-0.5 size-5 shrink-0" /><span>{notice}</span></p>}
        {loading ? <SkeletonRows label="Loading account requests" /> : error ? <div role="alert" className="p-5"><p className="text-sm text-brand-red">{error}</p><button type="button" className="ga-btn-secondary mt-3" onClick={refresh}>Try again</button></div> : rows && <>
          {data.mobileAuthenticationConfigured === false && <p className="border-b border-line px-4 py-3 text-sm text-copy sm:px-6">Mobile integration is not connected yet.</p>}
          {rows.length === 0 ? <div className="flex flex-col items-center gap-3 px-4 py-8 text-center sm:px-6"><Icon name="mobile" className="size-7 text-muted-copy" /><h3 className="text-center font-semibold">{status === 'PENDING' ? 'No requests waiting for review' : 'No requests in this status'}</h3></div> : <ul className="space-y-3 bg-slate-50/70 p-4 sm:px-6 sm:py-5" aria-label="Submitted requests">{rows.map(row => {
            const account = isBurial ? row.account : row
            const id = isBurial ? row.intakeId : account.accountId
            const barangay = barangays.find(item => item.barangayId === account.barangayId)?.barangayName ?? 'Service barangay'
            const submittedAt = row.submittedAt ?? account.intakes?.[0]?.submittedAt ?? account.createdAt
            return <li key={id}>
              <button type="button" data-request-id={id} onClick={() => openRequest(id)} className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-line bg-white px-4 py-4 text-left shadow-xs hover:border-brand-blue/40 hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue sm:px-5">
                <span className="min-w-0 flex-1">
                  <strong className="block break-words font-semibold">{fullName(account)}</strong>
                  {showIdentityFilter && account.identityStatus === 'MATCHED' && <span className="mt-1 inline-flex rounded-full border ga-status-warning px-2 py-0.5 text-xs font-semibold">Identity awaiting approval</span>}
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-copy">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium">{isBurial ? 'Burial' : 'Registration'}</span>
                    <span>{barangay}</span>
                    {submittedAt && <time dateTime={submittedAt} className="text-muted-copy">{submissionDate.format(new Date(submittedAt))}</time>}
                    {!isBurial && account.awaitingEvidence && <span className="text-amber-800">Waiting for mobile documents</span>}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-brand-blue">Review request<Icon name="chevronRight" className="size-4 shrink-0" /></span>
              </button>
            </li>
          })}</ul>}
        </>}
      </div>
      {!loading && !error && data?.pagination.totalPages > 1 && <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm sm:px-6"><span>Page {page} of {data.pagination.totalPages}</span><div className="flex gap-2">{[-1, 1].map(direction => <button key={direction} type="button" className="ga-btn-secondary" disabled={direction < 0 ? page <= 1 : page >= data.pagination.totalPages} onClick={() => { setPage(page + direction); setLoading(true) }}>{direction < 0 ? 'Previous' : 'Next'}</button>)}</div></footer>}
    </>}
  </dialog>
}
