import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  decideProfileChange, getAuthErrorMessage, isSessionExpiredError, requestMobileRequestSummary,
  requestProfileChange, requestProfileChanges,
} from '../auth/staffAuth.js'
import BeneficiaryWorkflowNav from '../components/beneficiaries/BeneficiaryWorkflowNav.jsx'
import { IntakeEvidence } from '../components/beneficiaries/MobileIntakeReview.jsx'
import DashboardShell from '../components/layout/DashboardShell.jsx'
import { profileChangeFields, profileChangesLocation } from '../utils/profileChanges.js'

const statuses = { SUBMITTED: 'Awaiting review', CORRECTION: 'Returned for correction', COMPLETED: 'Approved', REJECTED: 'Declined' }
const decisions = { APPROVE: 'Approve', RETURN: 'Return for correction', REJECT: 'Decline' }
const confirmation = { APPROVE: 'Approve and update record', RETURN: 'Send back to beneficiary', REJECT: 'Decline request' }
const dateFormat = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
const personName = person => [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ')

function ChangeComparison({ intake }) {
  const { changes, current } = intake.details
  const showOfficial = intake.status === 'SUBMITTED' && intake.review.staleFields.length > 0
  const before = showOfficial ? intake.official : current
  function valueFor(field, value) {
    if (!value) return 'Not recorded'
    if (field !== 'barangayId') return field === 'birthDate' ? dateFormat.format(new Date(value)) : value
    const barangay = intake.barangays.find(item => item.barangayId === value)
    return barangay ? `${barangay.barangayName}, ${barangay.city}` : 'Barangay unavailable'
  }
  return <section aria-labelledby="requested-changes">
    <h3 id="requested-changes" className="font-bold text-ink">Requested changes</h3>
    <div className="mt-3 overflow-hidden rounded-lg border border-line">
      <table className="w-full table-fixed text-left text-sm [overflow-wrap:anywhere]">
        <thead className="bg-slate-50 text-copy"><tr>
          <th scope="col" className="w-[26%] p-2 sm:p-3">Field</th>
          <th scope="col" className="p-2 sm:p-3">{showOfficial ? 'Current' : 'Current at submission'}</th>
          <th scope="col" className="p-2 sm:p-3">Requested</th>
        </tr></thead>
        <tbody>{Object.entries(changes).map(([field, value]) => <tr key={field} className="border-t border-line align-top">
          <th scope="row" className="p-2 font-semibold text-ink sm:p-3">{profileChangeFields[field]}</th>
          <td className="whitespace-pre-wrap p-2 text-copy sm:p-3">{valueFor(field, before[field])}</td>
          <td className="whitespace-pre-wrap bg-info-soft p-2 font-semibold text-ink sm:p-3">{valueFor(field, value)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <h3 className="mt-5 text-sm font-semibold text-ink">Reason for the request</h3>
    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-copy">{intake.details.reason}</p>
  </section>
}

function ReviewDecision({ intake, token, onSessionExpired, onDecided }) {
  const [decision, setDecision] = useState('')
  const [note, setNote] = useState('')
  const [targets, setTargets] = useState([])
  const [acknowledged, setAcknowledged] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { openPickups, staleFields, canApprove } = intake.review
  const choices = { ...Object.fromEntries(Object.keys(intake.details.changes).map(field => [field, profileChangeFields[field]])),
    ...Object.fromEntries(intake.files.map(file => [file.fileId, file.originalFileName])) }

  async function submit(event) {
    event.preventDefault()
    if (saving || !decision || (decision === 'RETURN' && !targets.length)) return
    const body = { decision, revision: intake.revision }
    if (decision === 'APPROVE') body.acknowledgeOpenPickups = acknowledged
    else body.note = note.trim()
    if (decision === 'RETURN') body.targets = targets
    setSaving(true)
    setError('')
    try {
      const result = await decideProfileChange(token, intake.intakeId, body)
      toast.success(statuses[result.status])
      onDecided()
    } catch (failure) {
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setError(getAuthErrorMessage(failure))
    } finally {
      setSaving(false)
    }
  }

  return <section aria-labelledby="review-profile-change" className="border-t border-line pt-5">
    <h3 id="review-profile-change" className="font-bold text-ink">Review decision</h3>
    {staleFields.length > 0 && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">The official record changed after submission. Return the request so the beneficiary can review the updated values.</p>}
    {!canApprove && <p className="mt-3 text-sm text-copy">A System Administrator must approve changes to a name, birth date, or barangay.</p>}
    {openPickups > 0 && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">The beneficiary has {openPickups} open distribution {openPickups === 1 ? 'event' : 'events'} in their current barangay. Review their pickups and schedules before approving the move.</p>}
    <form className="mt-4 space-y-4" onSubmit={submit}>
      <fieldset disabled={saving}>
        <legend className="sr-only">Choose a decision</legend>
        <div className="flex flex-wrap gap-2">{Object.entries(decisions).map(([key, label]) =>
          (key !== 'APPROVE' || (canApprove && !staleFields.length)) && <label key={key} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${decision === key ? 'border-brand-blue bg-info-soft text-brand-blue' : 'border-line text-copy'}`}>
            <input type="radio" name="profile-change-decision" value={key} checked={decision === key} onChange={() => { setDecision(key); setError('') }} />{label}
          </label>)}</div>
      </fieldset>
      {decision && <fieldset disabled={saving} className="space-y-3 rounded-lg border border-line p-4">
        <legend className="px-1 text-sm font-semibold text-ink">{decisions[decision]}</legend>
        {decision === 'APPROVE' ? <p className="text-sm text-copy">Approval updates the official beneficiary record with the requested values.</p> : <div>
          <label className="ga-label" htmlFor="profile-review-note">Message to the beneficiary</label>
          <textarea id="profile-review-note" className="ga-input mt-2 w-full py-2" rows={3} required minLength={5} maxLength={500} value={note} onChange={event => setNote(event.target.value)} />
        </div>}
        {decision === 'APPROVE' && openPickups > 0 && <label className="flex items-start gap-2 text-sm text-copy"><input type="checkbox" className="mt-1" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} required />I reviewed the beneficiary’s open pickups and schedules.</label>}
        {decision === 'RETURN' && <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink">What should the beneficiary correct?</legend>
          {Object.entries(choices).map(([key, label]) => <label key={key} className="flex min-h-9 items-center gap-2 break-all text-sm text-copy"><input type="checkbox" checked={targets.includes(key)} onChange={event => setTargets(current => event.target.checked ? [...current, key] : current.filter(value => value !== key))} />{label}</label>)}
        </fieldset>}
        <button className="ga-btn-primary" type="submit" disabled={saving || (decision === 'RETURN' && !targets.length)}>{saving ? 'Saving decision…' : confirmation[decision]}</button>
      </fieldset>}
      {error && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-brand-red">{error}</p>}
    </form>
  </section>
}

export default function ProfileChangeRequestsPage({ search, session, onLogout, onNavigate, onSessionExpired }) {
  const id = new URLSearchParams(search).get('profileRequest')
  const [status, setStatus] = useState('SUBMITTED')
  const [page, setPage] = useState(1)
  const [loaded, setLoaded] = useState(null)
  const [pending, setPending] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const token = session.accessToken
  const reload = () => setRefresh(value => value + 1)
  const loadKey = id ? `${id}:${refresh}` : `${status}:${page}:${refresh}`
  const result = loaded?.key === loadKey ? loaded.data : null
  const error = loaded?.key === loadKey ? loaded.error : ''

  useEffect(() => {
    let active = true
    const loading = id ? requestProfileChange(token, id) : requestProfileChanges(token, { status, page, pageSize: 20 })
    loading.then(data => { if (active) setLoaded({ key: loadKey, data }) }).catch(failure => {
      if (!active) return
      if (isSessionExpiredError(failure)) onSessionExpired()
      else setLoaded({ key: loadKey, error: getAuthErrorMessage(failure) })
    })
    return () => { active = false }
  }, [id, status, page, loadKey, token, onSessionExpired])

  useEffect(() => {
    let active = true
    let generation = 0
    function updateCount() {
      const current = ++generation
      requestMobileRequestSummary(token).then(summary => {
        if (active && generation === current) setPending(summary.profileChangePendingCount ?? 0)
      }).catch(failure => { if (active && isSessionExpiredError(failure)) onSessionExpired() })
    }
    updateCount()
    window.addEventListener('garantiyaid:staff-notification', updateCount)
    return () => {
      active = false
      window.removeEventListener('garantiyaid:staff-notification', updateCount)
    }
  }, [token, refresh, onSessionExpired])

  const intake = result?.intakeId === id ? result : null
  const rows = id ? null : result?.intakes
  return <DashboardShell breadcrumbs={['Operations', 'Beneficiary services', 'Profile change requests']} currentPath="/beneficiaries" pageTitle="Profile change requests" user={session.user} onLogout={onLogout} onNavigate={onNavigate}>
    <header className="ga-page-header border-b border-line pb-5">
      <div className="ga-page-heading"><h1 className="ga-page-title">Profile change requests</h1><p className="ga-page-copy">Review corrections that beneficiaries sent from the mobile app.</p></div>
    </header>
    <BeneficiaryWorkflowNav currentPath={profileChangesLocation()} onNavigate={onNavigate} profilePending={pending} isFacilitator={session.user.role === 'BARANGAY_FACILITATOR'} />
    <section aria-label="Profile change review" className="mt-5 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {id ? <button type="button" className="ga-btn-secondary" onClick={() => onNavigate(profileChangesLocation())}>Back to requests</button> : <div>
          <label className="ga-label" htmlFor="profile-change-status">Request status</label>
          <select id="profile-change-status" className="ga-input mt-2" value={status} onChange={event => { setStatus(event.target.value); setPage(1) }}>
            {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>}
        <button type="button" className="ga-btn-secondary" onClick={reload}>Refresh</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-danger-soft p-4 text-sm text-brand-red">{error}</p>}
      {!result && !error && <p role="status" className="ga-card p-5 text-sm text-copy">Loading {id ? 'request' : 'requests'}…</p>}
      {rows?.length === 0 && <p className="ga-card p-5 text-sm text-copy">No requests with this status.</p>}
      {rows?.length > 0 && <ul className="ga-card divide-y divide-line overflow-hidden">{rows.map(item => <li key={item.intakeId} className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
        <div className="min-w-0"><p className="break-words font-semibold text-ink">{personName(item.beneficiary)}</p>
          <p className="mt-1 text-sm text-copy">{item.beneficiary.barangay?.barangayName} · {dateFormat.format(new Date(item.submittedAt))}</p></div>
        <a className="ga-btn-secondary" aria-label={`Open request for ${personName(item.beneficiary)}`} href={profileChangesLocation(item.intakeId)} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onNavigate(profileChangesLocation(item.intakeId))
        }}>Open request</a>
      </li>)}</ul>}
      {!id && result?.pagination?.totalPages > 1 && <div aria-label="Request pages" className="flex flex-wrap items-center gap-3 text-sm text-copy">
        <button className="ga-btn-secondary" type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button>
        <span>Page {page} of {result.pagination.totalPages}</span>
        <button className="ga-btn-secondary" type="button" disabled={page >= result.pagination.totalPages} onClick={() => setPage(value => value + 1)}>Next</button>
      </div>}
      {intake && <article className="ga-card max-w-4xl space-y-5 p-4 sm:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div><h2 className="text-lg font-bold text-ink">{personName(intake.beneficiary)}</h2>
            <p className="mt-1 text-sm text-copy">Submitted {dateFormat.format(new Date(intake.submittedAt))}</p></div>
          <span className="rounded-full bg-info-soft px-3 py-1 text-xs font-semibold text-brand-blue">{statuses[intake.status]}</span>
        </header>
        <ChangeComparison intake={intake} />
        <IntakeEvidence key={intake.intakeId} intake={intake} token={token} onSessionExpired={onSessionExpired} showDetails={false} />
        {intake.status === 'SUBMITTED' && <ReviewDecision key={`${intake.intakeId}:${intake.revision}`} intake={intake} token={token} onSessionExpired={onSessionExpired} onDecided={reload} />}
      </article>}
    </section>
  </DashboardShell>
}
