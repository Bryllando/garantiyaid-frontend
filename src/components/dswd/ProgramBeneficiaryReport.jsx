import { useEffect, useRef, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, requestProgramBeneficiaryReport, requestPrograms } from '../../auth/staffAuth.js'
import { programBeneficiaryDocument } from '../../utils/reportPresentation.js'
import { allPages } from '../assistant/task-preview.js'
import { Icon } from '../ui/icon.jsx'
import { LoadingLabel } from '../ui/spinner.jsx'

export default function ProgramBeneficiaryReport({ session, onSessionExpired, initialProgramId }) {
  const [programId, setProgramId] = useState(initialProgramId || '')
  const [programs, setPrograms] = useState(null)
  const [listError, setListError] = useState('')
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState('')
  const active = useRef(false)

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  useEffect(() => {
    let current = true
    Promise.all([
      allPages(page => requestPrograms(session.accessToken, page), 'programs'),
      allPages(page => requestPrograms(session.accessToken, { ...page, status: 'ARCHIVED' }), 'programs'),
    ]).then(([currentPrograms, archivedPrograms]) => {
      if (current) setPrograms([...currentPrograms, ...archivedPrograms].sort((a, b) => a.programName.localeCompare(b.programName) || a.programCode.localeCompare(b.programCode)))
    }).catch(issue => {
      if (!current) return
      if (isSessionExpiredError(issue)) onSessionExpired()
      else setListError(getAuthErrorMessage(issue))
    })
    return () => { current = false }
  }, [retry, session.accessToken, onSessionExpired])

  const selected = programs?.find(program => program.programId === programId)
  function chooseProgram(id) {
    setProgramId(id)
    setError('')
    setReceipt('')
    const url = new URL(window.location.href)
    if (id) url.searchParams.set('program', id)
    else url.searchParams.delete('program')
    window.history.replaceState(window.history.state, '', url)
  }
  async function download(event) {
    event.preventDefault()
    if (!selected || busy) return
    setBusy(true)
    setError('')
    setReceipt('')
    try {
      const report = await requestProgramBeneficiaryReport(session.accessToken, programId)
      if (!active.current) return
      const { createReportPdf, downloadReportPdf } = await import('../../utils/reportPdf.js')
      const blob = await createReportPdf(programBeneficiaryDocument(report, session.user))
      if (!active.current) return
      downloadReportPdf(blob, `beneficiaries-${report.program.programCode}`, report.generatedAt)
      setReceipt(`Download started for ${report.program.programCode}. ${report.total.toLocaleString('en-PH')} approved ${report.total === 1 ? 'beneficiary' : 'beneficiaries'}.`)
    } catch (issue) {
      if (!active.current) return
      if (isSessionExpiredError(issue)) onSessionExpired()
      else setError(getAuthErrorMessage(issue))
    } finally { if (active.current) setBusy(false) }
  }

  return <form onSubmit={download} className="ga-card mt-5 p-5 sm:p-6" aria-labelledby="program-list-title">
    <h2 id="program-list-title" className="ga-section-heading">Program beneficiary list</h2>
    <p className="mt-2 text-sm leading-6 text-copy">Includes all approved beneficiaries, even those still waiting for a distribution schedule.</p>
    <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
      <div className="min-w-0 flex-1"><label htmlFor="roster-program" className="ga-label">Assistance program</label>
        <select id="roster-program" value={selected ? programId : ''} disabled={!programs?.length || busy} className="ga-input mt-2 w-full" onChange={event => chooseProgram(event.target.value)}>
          <option value="">{listError ? 'Programs unavailable' : !programs ? 'Loading programs…' : programs.length ? 'Choose a program' : 'No programs available'}</option>
          {programs?.map(program => <option key={program.programId} value={program.programId}>{program.programName} ({program.programCode}){program.status === 'ARCHIVED' ? ' · Archived' : ''}</option>)}
        </select>
      </div>
      <button type="submit" disabled={!selected || busy} className="ga-btn-primary shrink-0">{busy ? <LoadingLabel>Preparing PDF…</LoadingLabel> : <><Icon name="download" className="size-4" />Download beneficiary PDF</>}</button>
    </div>
    {listError && <div role="alert" className="mt-4 text-sm"><p>{listError}</p><button type="button" className="ga-btn-secondary mt-2" onClick={() => { setListError(''); setRetry(value => value + 1) }}>Retry programs</button></div>}
    {programs && programId && !selected && <p role="alert" className="mt-3 text-sm">The selected program is unavailable. Choose another program.</p>}
    {error && <p role="alert" className="mt-3 text-sm text-brand-red">{error}</p>}
    <p role="status" className={receipt ? 'mt-3 text-sm font-semibold text-copy' : 'sr-only'}>{receipt}</p>
  </form>
}
