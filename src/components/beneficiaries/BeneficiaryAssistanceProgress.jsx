import { useEffect, useRef, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, requestBeneficiaryEnrollments, requestBeneficiaryEventProgress, requestAllDistributions } from '../../auth/staffAuth.js'
import { beneficiaryJourney } from '../../utils/beneficiaryJourney.js'
import { programApplicationStatus } from '../../utils/programApplication.js'
import { Icon } from '../ui/icon.jsx'
import { SkeletonRows } from '../ui/skeleton.jsx'

export default function BeneficiaryAssistanceProgress({ beneficiary, token, role, onNavigate, onSessionExpired }) {
  const [enrollments, setEnrollments] = useState([])
  const [enrollmentId, setEnrollmentId] = useState(() => new URLSearchParams(window.location.search).get('progressEnrollment') || '')
  const eventToRestore = useRef(new URLSearchParams(window.location.search).get('progressEvent') || '')
  const [events, setEvents] = useState([])
  const [eventId, setEventId] = useState('')
  const [recordResult, setRecords] = useState(null)
  const [loading, setLoading] = useState('enrollments')
  const [error, setError] = useState('')
  const [applicationsError, setApplicationsError] = useState('')
  const [reload, setReload] = useState(0)
  const enrollment = enrollments.find((item) => item.enrollmentId === enrollmentId)
  const distribution = events.find((item) => item.distributionId === eventId)
  const records = recordResult?.eventId === eventId && recordResult?.beneficiaryId === beneficiary.beneficiaryId ? recordResult.records : null
  const registrationProgram = beneficiary.registrationProgram
  const registrationApplication = registrationProgram?.application
  const pendingRegistrationOutcome = registrationProgram && !enrollments.some(item => item.programId === registrationProgram.programId)

  useEffect(() => {
    let active = true
    requestBeneficiaryEnrollments(token, beneficiary).then((rows) => {
      if (active) { setEnrollments(rows); setEnrollmentId((current) => rows.some((row) => row.enrollmentId === current) ? current : rows[0]?.enrollmentId ?? ''); setLoading(rows.length ? 'events' : '') }
    }).catch((issue) => { if (active) { setLoading(''); if (isSessionExpiredError(issue)) onSessionExpired(); else setApplicationsError(getAuthErrorMessage(issue)) } })
    return () => { active = false }
  }, [beneficiary, onSessionExpired, reload, token])

  useEffect(() => {
    if (!enrollment) return undefined
    let active = true
    async function loadEvents() {
      const programId = enrollment.programId ?? enrollment.program.programId
      const available = await requestAllDistributions(token, { programId, barangayId: beneficiary.barangayId })
      const rows = available.filter(item => (item.programId ?? item.program?.programId) === programId && (item.barangayId ?? item.barangay?.barangayId) === beneficiary.barangayId)
      if (active) {
        setEvents(rows)
        const restored = rows.some((item) => item.distributionId === eventToRestore.current) ? eventToRestore.current : ''
        eventToRestore.current = ''
        setEventId(restored)
        setLoading(restored ? 'records' : '')
      }
    }
    loadEvents().catch((issue) => { if (active) { setLoading(''); if (isSessionExpiredError(issue)) onSessionExpired(); else setError(getAuthErrorMessage(issue)) } })
    return () => { active = false }
  }, [beneficiary.barangayId, enrollment, onSessionExpired, token])

  useEffect(() => {
    if (!eventId) return undefined
    let active = true
    requestBeneficiaryEventProgress(token, eventId, beneficiary).then((result) => { if (active) setRecords({ eventId, beneficiaryId: beneficiary.beneficiaryId, records: result }) })
      .catch((issue) => { if (active) { if (isSessionExpiredError(issue)) onSessionExpired(); else setError(getAuthErrorMessage(issue)) } })
      .finally(() => { if (active) setLoading('') })
    return () => { active = false }
  }, [beneficiary, eventId, onSessionExpired, token])

  useEffect(() => {
    const url = new URL(window.location.href)
    if (enrollmentId) url.searchParams.set('progressEnrollment', enrollmentId)
    if (eventId) url.searchParams.set('progressEvent', eventId)
    else if (!eventToRestore.current) url.searchParams.delete('progressEvent')
    window.history.replaceState(window.history.state, '', url)
  }, [enrollmentId, eventId])

  function refresh() {
    eventToRestore.current = eventId
    setError(''); setApplicationsError(''); setRecords(null); setEvents([]); setEventId(''); setLoading('enrollments'); setReload((value) => value + 1)
  }
  const steps = beneficiaryJourney(enrollment, distribution, records, role)
  return <>
    <section className="border-b border-line p-5" aria-labelledby="beneficiary-applications-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="beneficiary-applications-heading" className="font-bold">Program applications</h3>
        <button type="button" disabled={loading === 'enrollments'} onClick={refresh} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue">Refresh applications</button>
      </div>
      {loading === 'enrollments' ? <SkeletonRows label="Loading program applications" className="mt-3" rows={2} /> : applicationsError ? <p role="alert" className="mt-2 text-sm text-brand-red">{applicationsError}</p> : <>
        {enrollments.length > 0 && <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {enrollments.map(item => {
            const path = `/enrollments?enrollment=${encodeURIComponent(item.enrollmentId)}`
            return <li key={item.enrollmentId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0"><p className="break-words text-sm font-semibold text-ink">{item.program.programName}</p>
                <p className="mt-1 text-sm text-copy">{programApplicationStatus(item.status)}{item.programId === registrationProgram?.programId ? ' · Selected during mobile registration' : item.submittedFromMobile ? ' · Sent from mobile' : ''}</p></div>
              <a href={path} onClick={event => { event.preventDefault(); onNavigate(path) }} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue" aria-label={`View application for ${item.program.programName}`}>View application <Icon name="arrowRight" className="size-4" /></a>
            </li>
          })}
        </ul>}
        {pendingRegistrationOutcome && <div className="mt-3 rounded-lg border border-line bg-slate-50 p-4 text-sm leading-6">
          <p className="font-semibold text-ink">{registrationProgram.programName}</p>
          <p className="text-copy">Selected during mobile registration · {programApplicationStatus(registrationApplication?.status)}</p>
          {registrationApplication?.message && <p className="mt-1 text-muted-copy">{registrationApplication.message}</p>}
        </div>}
        {!enrollments.length && !pendingRegistrationOutcome && <p className="mt-1 text-sm text-muted-copy">No program applications yet.</p>}
      </>}
    </section>
    <section className="border-b border-line p-5" aria-labelledby="beneficiary-progress-heading">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 id="beneficiary-progress-heading" tabIndex={-1} className="scroll-mt-32 font-bold focus-visible:outline-2 focus-visible:outline-brand-blue">Assistance progress</h3><button type="button" onClick={refresh} disabled={Boolean(loading)} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-brand-blue hover:bg-info-soft">Refresh progress</button></div>
    <p className="mt-1 text-sm leading-6 text-muted-copy">Follow this beneficiary from enrollment through release and receipt. Each distribution has its own schedule and claim.</p>
    {error || applicationsError ? <div role="alert" className="mt-4 rounded-lg border border-red-200 p-4 text-sm"><p className="font-semibold">Progress could not be loaded</p><p className="mt-1 text-copy">{error || applicationsError}</p><button type="button" onClick={refresh} className="ga-btn-secondary mt-3">Try again</button></div> : loading === 'enrollments' ? <SkeletonRows label="Loading enrollments" className="mt-4" rows={2} /> : !enrollments.length ? <div className="mt-4 border-l-2 border-line pl-4"><p className="text-sm font-semibold">No enrollment recorded</p><p className="mt-1 text-sm text-muted-copy">Assistance progress starts with a submitted program application.</p><a href="#beneficiary-enrollment-heading" className="ga-admin-link">Choose a program</a></div> : <>
      <div className="mt-4"><label htmlFor="progress-enrollment" className="ga-label">Program enrollment</label><select id="progress-enrollment" value={enrollmentId} onChange={(event) => { setError(''); setEnrollmentId(event.target.value); setEventId(''); setEvents([]); setRecords(null); setLoading('events') }} className="ga-input mt-2">{enrollments.map((item) => <option key={item.enrollmentId} value={item.enrollmentId}>{item.program.programName} — {item.status.replaceAll('_', ' ').toLowerCase()}</option>)}</select></div>
      {enrollment?.submittedFromMobile && <p className="mt-2 text-sm font-medium text-brand-blue">Application sent from mobile</p>}
      <div className="mt-4"><label htmlFor="progress-event" className="ga-label">Distribution event</label><select id="progress-event" value={eventId} disabled={!events.length || loading === 'events'} onChange={(event) => { setError(''); setEventId(event.target.value); setRecords(null); setLoading(event.target.value ? 'records' : '') }} aria-describedby="progress-event-help" className="ga-input mt-2"><option value="">{loading === 'events' ? 'Loading events...' : events.length ? 'Choose an event to check' : 'No event available for this program and barangay'}</option>{events.map((item) => <option key={item.distributionId} value={item.distributionId}>{item.title} — {item.distributionDate?.slice(0, 10)} · Barangay {item.barangay?.barangayName || beneficiary.barangay?.barangayName}, {item.barangay?.city || beneficiary.barangay?.city} ({item.status.toLowerCase()})</option>)}</select><p id="progress-event-help" className="mt-2 text-xs leading-5 text-muted-copy">{!events.length && loading !== 'events' ? 'Admin must prepare an event for this program and barangay before allocation and scheduling.' : 'An event appearing here does not mean this beneficiary is assigned to it.'}</p></div>
      {loading === 'records' ? <SkeletonRows label="Loading assistance records" className="mt-4" rows={2} /> : <ol className="mt-5 divide-y divide-line" aria-label="Beneficiary assistance stages">{steps.map((step, index) => <li key={step.title} className="flex gap-3 py-4 first:pt-0"><span aria-hidden="true" className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold ${step.complete ? 'border-emerald-200 bg-success-soft text-brand-green' : 'border-line text-muted-copy'}`}>{step.complete ? <Icon name="check" className="size-4" /> : index + 1}</span><div className="min-w-0"><p className="text-xs text-muted-copy">{step.title}</p><p className="mt-1 text-sm font-bold text-ink">{step.status}</p><p className="mt-1 text-sm leading-6 text-copy">{step.detail}</p><p className="mt-1 text-xs leading-5 text-muted-copy">Responsible: {step.owner}</p>{step.title === 'Schedule' && records?.schedule?.slot?.slotStart && <p className="mt-1 text-sm text-copy">{new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(records.schedule.slot.slotStart))}</p>}{step.href && <a href={step.href} onClick={(event) => { event.preventDefault(); onNavigate(step.href) }} className="ga-admin-link">{step.action}</a>}</div></li>)}</ol>}
    </>}
    </section>
  </>
}
