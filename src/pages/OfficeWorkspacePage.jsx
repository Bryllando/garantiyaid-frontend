import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DashboardShell from '../components/layout/DashboardShell.jsx'
import { ConfirmationDialog } from '../components/ui/confirmation-dialog.jsx'
import { Icon } from '../components/ui/icon.jsx'
import { LoadingLabel } from '../components/ui/spinner.jsx'
import { creditVerifiedClaim, getAuthErrorMessage, isOfficeStaff, isSessionExpiredError, requestCreditableClaims, requestDistributionList, requestOfficeWorkspace, STAFF_ROLE_LABELS } from '../auth/staffAuth.js'

const beneficiaryName = person => [person?.firstName, person?.middleName, person?.lastName].filter(Boolean).join(' ')
const money = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' })

export default function OfficeWorkspacePage({ session, cash = false, onLogout, onNavigate, onSessionExpired }) {
  const [office, setOffice] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const approver = session.user.role === 'PROGRAM_APPROVER'
  useEffect(() => {
    if (!isOfficeStaff(session.user.role)) return
    let active = true
    requestOfficeWorkspace(session.accessToken).then(result => { if (active) { setOffice(result); setError('') } }).catch(issue => {
      if (!active) return
      if (isSessionExpiredError(issue)) return onSessionExpired()
      setError(getAuthErrorMessage(issue))
    })
    return () => { active = false }
  }, [attempt, onSessionExpired, session.accessToken, session.user.role])
  const title = cash ? 'Cash authorizations' : 'Office workspace'
  const actions = [
    ['Applications', '/enrollments', 'beneficiaries', approver ? 'Make final decisions on applications under review.' : 'Review applications and check submitted documents.'],
    ...(approver ? [['Cash authorizations', '/office/cash', 'ledger', 'Authorize the allocated amount for verified cash claims.']] : []),
    ['Assistance programs', '/programs', 'programs', 'View eligibility, requirements and budgets for your office.'],
    ['Reports', '/reports', 'reports', 'Review program beneficiaries and distribution results.'],
    ['Audit logs', '/audit-logs', 'audit', 'Trace decisions and transactions for your office programs.'],
  ]
  return <DashboardShell breadcrumbs={['Office operations', title]} currentPath={cash ? '/office/cash' : '/dashboard'} onLogout={onLogout} onNavigate={onNavigate} onSessionExpired={onSessionExpired} pageTitle={title} user={session.user} showAssistant={false}>
    <header className="ga-page-header border-b border-line pb-6">
      <p className="mb-2 text-sm font-bold text-brand-blue">{office?.officeName ?? 'Office operations'}</p>
      <h1 className="ga-page-title">{title}</h1>
      <p className="ga-page-copy">{cash ? 'Select an open cash distribution to review verified claims awaiting authorization.' : STAFF_ROLE_LABELS[session.user.role]}</p>
    </header>
    {!isOfficeStaff(session.user.role) || (cash && !approver) ? <p className="ga-card mt-5 p-5" role="alert">{cash ? 'A Program Approver account is required to authorize cash.' : 'An assigned office account is required.'}</p>
      : error ? <div className="ga-card mt-5 p-5" role="alert"><p>{error}</p><button type="button" className="ga-btn-secondary mt-3" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>
      : !office ? <p className="mt-5 text-sm text-muted-copy"><LoadingLabel>Loading office...</LoadingLabel></p>
      : cash ? <CashAuthorizations token={session.accessToken} onSessionExpired={onSessionExpired} />
      : <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Office tools">
        {actions.map(([label, href, icon, description]) => <a key={href} href={href} onClick={event => { event.preventDefault(); onNavigate(href) }}
          className="ga-card flex min-h-28 gap-3 p-5 hover:border-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue sm:min-h-36">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-info-soft text-brand-blue"><Icon name={icon} className="size-5" /></span>
          <span className="min-w-0 flex-1"><span className="block font-extrabold text-ink">{label}</span><span className="mt-2 block text-sm leading-6 text-muted-copy">{description}</span></span>
          <Icon name="chevronRight" className="size-4 shrink-0 text-brand-blue" />
        </a>)}
      </section>}
  </DashboardShell>
}

function CashAuthorizations({ token, onSessionExpired }) {
  const [events, setEvents] = useState(null)
  const [distributionId, setDistributionId] = useState('')
  const [eventSearch, setEventSearch] = useState('')
  const [claims, setClaims] = useState(null)
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [decision, setDecision] = useState(null)
  const [decisionError, setDecisionError] = useState('')
  useEffect(() => {
    let active = true
    requestDistributionList(token, { status: 'OPEN', search: eventSearch, pageSize: 100 }).then(data => {
      if (active) { setEvents(data.distributions.filter(event => event.deliveryMode === 'PHYSICAL_CASH')); setError('') }
    }).catch(issue => {
      if (!active) return
      if (isSessionExpiredError(issue)) return onSessionExpired()
      setError(getAuthErrorMessage(issue))
    })
    return () => { active = false }
  }, [eventSearch, onSessionExpired, reload, token])
  useEffect(() => {
    if (!distributionId) return
    let active = true
    requestCreditableClaims(token, distributionId, { page, pageSize: 15 }).then(result => {
      if (active) { setClaims(result); setError('') }
    }).catch(issue => {
      if (!active) return
      if (isSessionExpiredError(issue)) return onSessionExpired()
      setError(getAuthErrorMessage(issue))
    })
    return () => { active = false }
  }, [distributionId, onSessionExpired, page, reload, token])

  async function authorize() {
    setDecisionError('')
    try {
      const data = await creditVerifiedClaim(token, decision.distributionId, decision.claim.claimId, '', decision.key)
      toast.success('Cash authorization recorded.', { description: data.transaction.referenceNo })
      setDecision(null)
      setPage(1)
      setReload(value => value + 1)
    } catch (issue) {
      if (isSessionExpiredError(issue)) onSessionExpired()
      else setDecisionError(getAuthErrorMessage(issue))
      throw issue
    }
  }

  return <section className="ga-card mt-5 overflow-hidden" aria-labelledby="office-cash-queue">
    <div className="border-b border-line p-5"><h2 id="office-cash-queue" className="font-extrabold text-ink">Verified cash claims</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div><label htmlFor="cash-event-search" className="ga-label">Find distribution</label><input id="cash-event-search" type="search" className="ga-input mt-1.5" value={eventSearch}
          onChange={event => { setEventSearch(event.target.value); setDistributionId(''); setClaims(null) }} placeholder="Event title or venue" /></div>
        <div><label htmlFor="office-cash-event" className="ga-label">Distribution event</label><select id="office-cash-event" value={distributionId} onChange={event => { setDistributionId(event.target.value); setPage(1); setClaims(null); setError('') }} className="ga-input mt-1.5">
          <option value="">{events?.length ? 'Select a distribution' : events ? 'No open cash distributions' : 'Loading distributions…'}</option>
          {events?.map(event => <option key={event.distributionId} value={event.distributionId}>{event.title} · {event.distributionDate?.slice(0, 10)}</option>)}
        </select></div>
      </div>
    </div>
    {error ? <div role="alert" className="p-5"><p className="text-sm text-brand-red">{error}</p><button type="button" className="ga-btn-secondary mt-2" onClick={() => setReload(value => value + 1)}>Retry</button></div>
      : !distributionId ? <p className="p-5 text-sm text-muted-copy">Choose an event to see claims awaiting authorization.</p>
      : !claims ? <p className="p-5 text-sm text-muted-copy"><LoadingLabel>Loading claims...</LoadingLabel></p>
      : !claims.claims.length ? <p className="p-5 text-sm text-muted-copy">No verified claims awaiting authorization for this event.</p>
      : <ul className="divide-y divide-line">{claims.claims.map(claim => <li key={claim.claimId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <div className="min-w-0"><p className="break-words font-bold">{beneficiaryName(claim.beneficiary)}</p><p className="text-sm text-muted-copy">Queue {claim.schedule?.queueNumber ?? 'unassigned'} · {money.format(claim.allocation.amount)}</p></div>
        <button type="button" className="ga-btn-secondary" onClick={() => { setDecisionError(''); setDecision({ claim, distributionId, key: crypto.randomUUID() }) }}>Review and authorize</button>
      </li>)}</ul>}
    {claims?.pagination.totalPages > 1 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line p-4">
      <p className="text-sm text-muted-copy">Page {page} of {claims.pagination.totalPages}</p>
      <div className="flex gap-2"><button type="button" className="ga-btn-secondary" disabled={page === 1} onClick={() => { setClaims(null); setPage(page - 1) }}>Previous</button>
        <button type="button" className="ga-btn-secondary" disabled={page === claims.pagination.totalPages} onClick={() => { setClaims(null); setPage(page + 1) }}>Next</button></div>
    </div>}
    {decision && <ConfirmationDialog open title="Authorize cash pickup?" description={`Authorize ${money.format(decision.claim.allocation.amount)} for ${beneficiaryName(decision.claim.beneficiary)}. The assigned Barangay Facilitator records the handover after giving the cash.`}
      actionLabel="Authorize cash" error={decisionError} onConfirm={authorize} onCancel={() => setDecision(null)} />}
  </section>
}
