import { useEffect, useRef, useState } from 'react'
import DashboardShell from '../components/layout/DashboardShell.jsx'
import ReportEventPicker from '../components/dswd/ReportEventPicker.jsx'
import DistributionStatusReport from '../components/dswd/DistributionStatusReport.jsx'
import ProgramBeneficiaryReport from '../components/dswd/ProgramBeneficiaryReport.jsx'
import { readReportScope, reportDateHelp, reportLocation, reportQuestions, reportStatuses, reportTypes } from '../utils/reportScope.js'
import { Icon } from '../components/ui/icon.jsx'
import { AuditChangeBadge, AuditChangeSummary } from '../components/ui/AuditChange.jsx'
import { Skeleton, SkeletonRows } from '../components/ui/skeleton.jsx'
import { LoadingLabel } from '../components/ui/spinner.jsx'
import { OverviewEmptyState } from '../components/ui/overview.jsx'
import { auditActionTone, auditDocument, formatReportMoney, reportCoverage, reportDefinition, reportDocument, reportExplanation, reportFinding } from '../utils/reportPresentation.js'
import { auditChangeDetails, auditChangesPath, humanizeAuditKey } from '../utils/auditChanges.js'
import {
  getAuthErrorMessage,
  isOfficeStaff,
  OFFICE_STAFF_ROLES,
  isSessionExpiredError,
  recordAuditFlagReview,
  requestAuditLogs,
  requestDistribution,
  requestDistributionCsv,
  requestReportSnapshot,
  requestAuditExport,
  STAFF_ROLE_LABELS,
} from '../auth/staffAuth.js'

const authorizedRoles = new Set(['SYSTEM_ADMIN', 'DSWD_STAFF', ...OFFICE_STAFF_ROLES])
const numberFormatter = new Intl.NumberFormat('en-PH')
const dateFormatter = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
const auditCheckTime = new Intl.DateTimeFormat('en-PH', { timeStyle: 'medium', timeZone: 'Asia/Manila' })
const auditFlagAction = 'AUDIT_ALLOCATION_CANCELLATIONS_FLAGGED'
const auditCommonActions = {
  STAFF_LOGIN: 'Staff sign-in',
  BENEFICIARY_CREATED: 'Beneficiary added',
  BENEFICIARY_UPDATED: 'Beneficiary edited',
  ENROLLMENT_APPROVED: 'Enrollment approved',
  ENROLLMENT_DOCUMENT_ACCEPTED: 'Application document accepted',
  ENROLLMENT_DOCUMENT_REJECTED: 'Application document rejected',
  OFFICE_CREATED: 'Office created',
  OFFICE_UPDATED: 'Office edited',
  PROGRAM_OFFICE_ASSIGNED: 'Responsible office assigned',
  PROGRAM_UPDATED: 'Program edited',
  PROGRAM_FUNDING_ADDED: 'Program funding added',
  DISTRIBUTION_ALLOCATION_CREATED: 'Allocation added',
  DISTRIBUTION_ALLOCATION_CANCELLED: 'Allocation cancelled',
  PHYSICAL_ASSISTANCE_RELEASED: 'Assistance released',
  SMS_GATEWAY_ACCEPTED: 'SMS gateway accepted',
  [auditFlagAction]: 'Repeated allocation cancellations',
  AUDIT_FLAG_REVIEWED: 'Audit review recorded',
}
const auditActionLabel = action => auditCommonActions[action] ?? humanize(action)
const auditTones = {
  routine: { label: 'Routine', icon: 'minimize', style: 'border-line bg-slate-50 text-slate-700' },
  success: { label: 'Success', icon: 'check', style: 'ga-status-success' },
  warning: { label: 'Attention', icon: 'info', style: 'ga-status-warning' },
  danger: { label: 'Failed or removed', icon: 'close', style: 'ga-status-danger' },
}

function OversightNavigation({ onNavigate, role, className = 'mt-5 flex flex-wrap gap-2' }) {
  if (role !== 'SYSTEM_ADMIN') return null
  return <nav className={className} aria-label="Related oversight tools">{[
    window.location.pathname === '/reports' ? ['Audit logs', '/audit-logs'] : ['Reports', '/reports'],
    ['Live monitoring', '/dswd/live-dashboard'],
  ].map(([label, href]) => <a key={href} href={href} onClick={(event) => { event.preventDefault(); onNavigate(href) }} className="inline-flex min-h-11 items-center rounded-lg border border-line bg-white px-4 text-sm font-bold text-brand-blue hover:border-blue-200 hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">{label}</a>)}</nav>
}

function humanize(value = '') {
  return value.toLowerCase().replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase()).replace(/\b(qr|sms|totp|otp|pdf|csv|ai|dswd)\b/gi, acronym => acronym.toUpperCase())
}

function formatDate(value) {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date)
}

function reportLabel(type) {
  return reportTypes.find(([value]) => value === type)?.[1] ?? 'Report'
}

function ReportSkeleton() {
  return (
    <div className="mt-6" role="status" aria-label="Loading report data" aria-busy="true">
      <span className="sr-only">Loading report data…</span>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => <div key={index} className="ga-card-flat p-5"><Skeleton className="h-4 w-28" /><Skeleton className="mt-4 h-8 w-24" /></div>)}
      </div>
      <div className="mt-5 overflow-hidden rounded-xl border border-line bg-white p-5"><Skeleton className="h-5 w-52" />{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="mt-4 h-11 w-full" />)}</div>
    </div>
  )
}

function AccessDenied({ session, onLogout, onNavigate }) {
  return (
    <DashboardShell breadcrumbs={['Operations', 'Restricted']} currentPath={window.location.pathname} onLogout={onLogout} onNavigate={onNavigate} pageTitle="Reports and audit logs" user={session.user}>
      <section className="ga-card mx-auto max-w-lg p-7 text-center">
        <span aria-hidden="true" className="mx-auto grid size-12 place-items-center rounded-full bg-warning-soft font-black text-brand-amber">!</span>
        <h1 className="mt-4 text-2xl font-extrabold text-ink">Oversight access required</h1>
        <p className="mt-3 text-sm leading-6 text-muted-copy">Detailed reports and global audit logs are restricted to System Administrators and DSWD Staff.</p>
        <button type="button" onClick={() => onNavigate('/dashboard')} className="ga-btn-primary mt-6">Return to dashboard</button>
      </section>
    </DashboardShell>
  )
}

function ReportsPage({ session, search, onLogout, onNavigate, onSessionExpired }) {
  const params = new URLSearchParams(search)
  const officeStaff = isOfficeStaff(session.user.role)
  const section = params.get('section') === 'status' && !officeStaff ? 'status'
    : params.get('section') === 'distributions' || params.has('distribution') || params.has('report') ? 'distributions' : 'programs'
  const sections = [['programs', 'Program beneficiaries', '/reports'], ['distributions', 'Distribution reports', '/reports?section=distributions'],
    ...(!officeStaff ? [['status', 'Event totals', '/reports?section=status']] : [])]
  return <DashboardShell breadcrumbs={['Operations', 'Reports']} currentPath="/reports" onLogout={onLogout} onNavigate={onNavigate} pageTitle="Reports" user={session.user}>
    <div className="ga-reports-workspace">
      <header className="ga-page-header border-b border-line pb-5"><h1 className="ga-page-title"><Icon name="reports" className="size-6" />Operational reports</h1>{officeStaff && <p className="ga-page-copy">{session.user.office?.officeName} programs only</p>}</header>
      <nav aria-label="Report categories" className="mt-4 flex flex-wrap gap-2">
        {sections.map(([id, label, href]) => <a key={id} href={href} aria-current={section === id ? 'page' : undefined}
          className={section === id ? 'ga-btn-primary' : 'ga-btn-secondary'}
          onClick={event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); onNavigate(href) } }}>{label}</a>)}
      </nav>
      {section === 'programs' && <ProgramBeneficiaryReport session={session} onSessionExpired={onSessionExpired} initialProgramId={params.get('program')} />}
      {section === 'distributions' && <DistributionReports session={session} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />}
      {section === 'status' && <DistributionStatusReport token={session.accessToken} onSessionExpired={onSessionExpired} />}
      <OversightNavigation onNavigate={onNavigate} role={session.user.role} />
    </div>
  </DashboardShell>
}

function DistributionReports({ session, onNavigate, onSessionExpired }) {
  const officeStaff = isOfficeStaff(session.user.role)
  const [scope, setScope] = useState(() => readReportScope(window.location.search))
  const [eventResult, setEventResult] = useState(null)
  const [eventRetry, setEventRetry] = useState(0)
  const [snapshot, setSnapshot] = useState(null)
  const [failure, setFailure] = useState(null)
  const [fieldError, setFieldError] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [exportFeedback, setExportFeedback] = useState(null)
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false)
  const [isExplaining, setIsExplaining] = useState(false)
  const [pdfError, setPdfError] = useState('')
  const [aiError, setAiError] = useState('')
  const [resultPage, setResultPage] = useState(1)
  const requestSerial = useRef(0)
  const scopeKey = reportLocation(scope)
  const eventKey = `${scope.distributionId}/${eventRetry}`
  const currentEvent = eventResult?.key === eventKey ? eventResult : null
  const selected = currentEvent?.data
  const busy = isGenerating || isExporting || isDownloadingPdf || isExplaining
  const eventReady = !scope.distributionId || Boolean(selected)
  const current = snapshot?.key === scopeKey ? snapshot : null
  const currentFailure = failure?.key === scopeKey ? failure : null
  const formRef = useRef(null)
  const [filtersOpen, setFiltersOpen] = useState(Boolean(scope.status || scope.dateFrom || scope.dateTo))
  const activeFilters = [scope.status && humanize(scope.status), scope.dateFrom && `From ${scope.dateFrom}`, scope.dateTo && `To ${scope.dateTo}`].filter(Boolean)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    params.set('section', 'distributions')
    window.history.replaceState(window.history.state, '', reportLocation(scope, params))
  }, [scope])
  useEffect(() => () => { requestSerial.current++ }, [])
  useEffect(() => {
    if (!scope.distributionId) return undefined
    let active = true
    requestDistribution(session.accessToken, scope.distributionId).then((data) => {
      if (data.distributionId !== scope.distributionId) throw new Error('The returned event does not match your selection.')
      if (active) setEventResult({ key: eventKey, data })
    }).catch((issue) => {
      if (!active) return
      if (isSessionExpiredError(issue)) onSessionExpired()
      else setEventResult({ key: eventKey, error: getAuthErrorMessage(issue) })
    })
    return () => { active = false }
  }, [eventKey, onSessionExpired, scope.distributionId, session.accessToken])

  function changeScope(changes) {
    if (busy) return
    setScope((previous) => ({ ...previous, ...changes }))
    setFieldError('')
    setFailure(null)
    setExportFeedback(null)
    setPdfError('')
    setAiError('')
  }

  async function loadReport(page = 1, explain = false) {
    if (busy || !eventReady) return
    if (scope.type !== 'FUNDS' && !scope.distributionId) {
      setFieldError('Select a distribution event before generating this report.')
      formRef.current?.elements.namedItem('report-distribution')?.focus()
      return
    }
    if (scope.dateFrom && scope.dateTo && scope.dateFrom > scope.dateTo) {
      setFieldError('Date to must be the same as or later than Date from.')
      const endDate = formRef.current?.elements.namedItem('report-date-to')
      if (endDate) {
        endDate.closest('details').open = true
        endDate.focus()
      }
      return
    }
    const serial = ++requestSerial.current
    setFieldError('')
    setFailure(null)
    setIsGenerating(true)
    setIsExplaining(explain)
    if (!explain) setAiError('')
    setPdfError('')
    try {
      const generated = await requestReportSnapshot(session.accessToken, scope, { explain })
      if (generated.distributionId && generated.distributionId !== scope.distributionId) throw new Error('The returned report does not match the selected event. Try generating it again.')
      if (serial === requestSerial.current) {
        setSnapshot({ key: scopeKey, scope, event: generated.event ?? selected, report: generated })
        setResultPage(1)
        setAiError('')
      }
    } catch (issue) {
      if (serial !== requestSerial.current) return
      if (isSessionExpiredError(issue)) onSessionExpired()
      else if (explain) setAiError(getAuthErrorMessage(issue))
      else setFailure({ key: scopeKey, page, message: getAuthErrorMessage(issue) })
    } finally { if (serial === requestSerial.current) { setIsGenerating(false); setIsExplaining(false) } }
  }

  async function exportPdf() {
    if (busy || !current) return
    const serial = requestSerial.current
    setIsDownloadingPdf(true)
    setPdfError('')
    try {
      const { createReportPdf, downloadReportPdf } = await import('../utils/reportPdf.js')
      const blob = await createReportPdf(reportDocument(current, session.user))
      if (serial === requestSerial.current) downloadReportPdf(blob, current.scope.type, current.report.generatedAt)
    } catch (issue) {
      if (serial === requestSerial.current) setPdfError(issue.message || 'The PDF could not be prepared. Try again.')
    } finally { if (serial === requestSerial.current) setIsDownloadingPdf(false) }
  }

  async function exportCsv() {
    if (busy || !selected) return
    const serial = ++requestSerial.current
    setIsExporting(true)
    setExportFeedback(null)
    try {
      const exported = await requestDistributionCsv(session.accessToken, scope.distributionId)
      if (serial !== requestSerial.current) return
      const url = URL.createObjectURL(new Blob([exported.csv], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = exported.filename
      link.click()
      URL.revokeObjectURL(url)
      setExportFeedback({ message: `Download started: ${exported.filename}. Export recorded in the audit log.` })
    } catch (issue) {
      if (serial !== requestSerial.current) return
      if (isSessionExpiredError(issue)) onSessionExpired()
      else setExportFeedback({ error: getAuthErrorMessage(issue) })
    } finally { if (serial === requestSerial.current) setIsExporting(false) }
  }

  return (
    <>
      {selected && !officeStaff && <nav aria-label="Selected event review" className="mt-3 flex flex-wrap gap-x-5">{[
        ...(session.user.role === 'SYSTEM_ADMIN' ? [['Return to event review', `/distributions/manage?event=${encodeURIComponent(scope.distributionId)}`]] : []),
        [selected.deliveryMode === 'PHYSICAL_GOODS' ? 'Review physical release records' : 'Review reconciliation', selected.deliveryMode === 'PHYSICAL_GOODS' ? `/claim-accountability?distribution=${encodeURIComponent(scope.distributionId)}` : `/dswd/ledger?distribution=${encodeURIComponent(scope.distributionId)}`],
      ].map(([label, href]) => <a key={href} href={href} onClick={(event) => { event.preventDefault(); onNavigate(href) }} className="ga-admin-link min-h-11">{label}</a>)}</nav>}

      <form ref={formRef} noValidate onSubmit={(event) => { event.preventDefault(); loadReport(1) }} className="ga-card mt-5 p-5 sm:p-6" aria-label="Report generator">
        <h2 id="report-generator-heading" tabIndex={-1} className="ga-section-heading">Choose a report</h2>
        <div className="mt-4 grid items-start gap-5 lg:grid-cols-2">
          <div><label htmlFor="report-type" className="ga-label">Report type</label><select id="report-type" aria-describedby="report-question" value={scope.type} disabled={busy} onChange={(event) => changeScope({ type: event.target.value, status: '', ...(event.target.value === 'SUMMARY' ? { dateFrom: '', dateTo: '' } : {}) })} className="ga-input mt-2 cursor-pointer font-semibold">{reportTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><p id="report-question" className="mt-2 text-sm leading-6 text-copy">{reportQuestions[scope.type]}</p></div>
          <ReportEventPicker token={session.accessToken} value={scope.distributionId} selected={selected} allowAll={scope.type === 'FUNDS'} disabled={busy} onSelect={(distributionId) => changeScope({ distributionId })} onSessionExpired={onSessionExpired} />
        </div>
        {scope.distributionId && !currentEvent && <SkeletonRows label="Checking selected event" className="mt-3 border-y border-line bg-slate-50" rows={1} />}
        {currentEvent?.error && <div role="alert" className="mt-3 border-l-2 border-brand-amber bg-warning-soft p-3 text-sm leading-6"><p className="font-bold">Selected event could not be loaded</p><p>{currentEvent.error}</p><p className="mt-1">Retry or choose another event. Your selected event has not been replaced.</p><button type="button" disabled={busy} onClick={() => setEventRetry((value) => value + 1)} className="ga-admin-link min-h-11">Retry selected event</button></div>}
        {selected && <div className="mt-3 border-y border-line bg-slate-50 px-4 py-3 text-sm leading-6"><p className="break-words font-bold text-ink">{selected.title}</p><p className="break-words text-copy">{selected.program?.programName || 'Program not recorded'} / {selected.barangay?.barangayName || 'Barangay not recorded'} / {selected.distributionDate}</p></div>}
        {scope.type !== 'SUMMARY' && <details className="mt-4 border-t border-line" open={filtersOpen} onToggle={event => setFiltersOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer py-3 text-sm font-semibold text-brand-blue">Report filters <span className="ml-2 font-normal text-copy">{activeFilters.join(' · ') || (reportStatuses[scope.type] ? 'All dates and statuses' : 'All dates')}</span></summary>
          <p id="report-date-help" className="mb-3 text-sm text-copy">{reportDateHelp[scope.type]}</p>
          <div className="grid gap-4 sm:grid-cols-3">
            {reportStatuses[scope.type] && <div><label htmlFor="report-status" className="ga-label">Status</label><select id="report-status" value={scope.status} disabled={busy} onChange={(event) => changeScope({ status: event.target.value })} className="ga-input mt-2"><option value="">All statuses</option>{reportStatuses[scope.type].map((status) => <option key={status} value={status}>{humanize(status)}</option>)}</select></div>}
            <div><label htmlFor="report-date-from" className="ga-label">Date from</label><input id="report-date-from" type="date" value={scope.dateFrom} disabled={busy} onChange={(event) => changeScope({ dateFrom: event.target.value })} aria-describedby="report-date-help" className="ga-input mt-2" /></div>
            <div><label htmlFor="report-date-to" className="ga-label">Date to</label><input id="report-date-to" type="date" value={scope.dateTo} disabled={busy} onChange={(event) => changeScope({ dateTo: event.target.value })} aria-invalid={Boolean(fieldError && scope.dateFrom && scope.dateTo && scope.dateFrom > scope.dateTo)} aria-describedby="report-date-help report-form-error" className="ga-input mt-2" /></div>
          </div>
        </details>}
        {fieldError && <p id="report-form-error" role="alert" className="mt-4 text-sm font-semibold text-brand-red">{fieldError}</p>}
        <div className="mt-5 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm leading-6 text-muted-copy">{current ? 'Generate again to check for updated records.' : 'Choose the coverage to include.'}</p><button type="submit" disabled={busy || !eventReady} className="ga-btn-primary shrink-0">{isGenerating ? <LoadingLabel>{isExplaining ? 'Preparing AI highlights...' : 'Generating report...'}</LoadingLabel> : <><Icon name="reports" className="size-4" />Generate report</>}</button></div>
      </form>

      {currentFailure && <section role="alert" className="mt-5 border-l-4 border-brand-amber bg-warning-soft p-4 text-sm leading-6"><h2 className="font-bold">{current ? 'Report could not be refreshed' : 'Report could not be generated'}</h2><p>{currentFailure.message}</p>{current && <p className="mt-2">Showing the last successful report below. It may not include the latest changes.</p>}<button type="button" disabled={busy || !eventReady} onClick={() => loadReport(currentFailure.page)} className="ga-btn-secondary mt-3">Retry report</button></section>}
      {isGenerating && (current ? <p role="status" className="mt-5 text-sm"><LoadingLabel>Refreshing report. The previous result remains visible.</LoadingLabel></p> : <ReportSkeleton />)}
      {current ? (
        <ReportResult snapshot={current} page={resultPage} onPage={setResultPage} disabled={busy} aiError={aiError}>
          <div className="ga-report-actions">
            <p>The PDF includes every matching record across all pages of this report.{scope.type === 'SUMMARY' && ' Summary PDFs include claims, schedules, exceptions, and assistance ledger totals.'}</p>
            <div>
              <button type="button" onClick={exportPdf} disabled={busy} className="ga-btn-primary"><Icon name="download" className="size-4" />{isDownloadingPdf ? <LoadingLabel>Preparing PDF...</LoadingLabel> : 'Download report PDF'}</button>
              {!officeStaff && <button type="button" onClick={() => loadReport(1, true)} disabled={busy} className="ga-btn-secondary"><Icon name="info" className="size-4" />{isExplaining ? <LoadingLabel>Preparing highlights...</LoadingLabel> : 'Explain with AI'}</button>}
            </div>
          </div>
          {pdfError && <p role="alert" className="ga-report-feedback">{pdfError}</p>}
        </ReportResult>
      ) : snapshot && !isGenerating && !currentFailure && <section className="ga-card mt-5"><OverviewEmptyState icon="reports" title="Coverage changed"><p>Generate a report for the selected coverage. The previous result is hidden because it uses different filters.</p></OverviewEmptyState></section>}
      <details className="ga-card mt-4 p-4 sm:px-6">
        <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-bold text-brand-blue">Download full-event CSV</summary>
        <div className="border-t border-line pt-4 text-sm leading-6">
          {selected ? <><p className="font-bold text-ink">{selected.title}</p><p className="mt-1 text-muted-copy">{selected.program?.programName} / {selected.barangay?.barangayName}</p></> : <p>Choose one distribution event to download its CSV.</p>}
          <p className="mt-3 text-copy">One row per allocated beneficiary, including schedule, claim, handover, and credit details. The download uses current event records.</p>
          <p className="mt-2 font-semibold text-ink">Report type, date, and status filters do not apply to this CSV.</p>
          <p className="mt-2 text-xs text-muted-copy">Government identifiers, contact details, and biometric templates are excluded.</p>
          <button type="button" onClick={exportCsv} disabled={busy || !selected} className="ga-btn-secondary mt-4">{isExporting ? <LoadingLabel>Preparing CSV...</LoadingLabel> : 'Export selected event CSV'}</button>
          {exportFeedback?.error && <div role="alert" className="mt-3 text-sm text-brand-red"><p>CSV download could not be prepared. {exportFeedback.error}</p><p className="mt-1">Select Export selected event CSV to retry.</p></div>}
          {exportFeedback?.message && <div role="status" className="mt-3 text-sm text-copy"><p>{exportFeedback.message}</p><a href="/audit-logs?entity=REPORT" onClick={(event) => { event.preventDefault(); onNavigate('/audit-logs?entity=REPORT') }} className="ga-admin-link min-h-11">Review export in audit logs</a></div>}
        </div>
      </details>
      <p className="mt-5 border-t border-line pt-4 text-xs leading-5 text-muted-copy">For authorized review. Use COA-certified records where certification is required.</p>
    </>
  )
}

function ReportResult({ snapshot, page, onPage, disabled, aiError, children }) {
  const { report, scope, event } = snapshot
  const definition = reportDefinition(scope.type, report.data, report)
  const rows = definition.rows?.slice((page - 1) * 20, page * 20)
  const showExplanation = Boolean(report.aiExplanation || aiError)
  const resultRef = useRef(null)
  const explanationRef = useRef(null)
  useEffect(() => {
    const heading = explanationRef.current ?? resultRef.current
    heading?.focus({ preventScroll: true })
    heading?.closest('section')?.scrollIntoView({ block: 'start' })
  }, [snapshot, aiError])
  return (
    <section className="ga-generated-report mt-6 min-w-0" aria-labelledby="report-result-heading" aria-busy={disabled}>
      <header className="ga-card border-t-4 border-t-brand-blue p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold text-muted-copy">Generated report</p><h2 ref={resultRef} tabIndex={-1} id="report-result-heading" className="mt-1 text-xl font-bold text-ink">{reportLabel(scope.type)}</h2></div><p className="text-xs leading-5 text-muted-copy">Generated {formatDate(report.generatedAt)} PHT</p></div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm lg:grid-cols-4">{reportCoverage(scope, event).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-muted-copy">{label}</dt><dd className="mt-1 break-words font-semibold leading-6 text-ink">{value}</dd></div>)}</dl>
        {reportDateHelp[scope.type] && <p className="mt-3 text-xs leading-5 text-muted-copy">{reportDateHelp[scope.type]}</p>}
        {!showExplanation && <p className="mt-4 border-t border-line pt-3 text-lg font-semibold text-brand-navy" role="status">{reportFinding(scope, report.data)}</p>}
        {children}
      </header>
      {showExplanation && <ReportExplanation snapshot={snapshot} headingRef={explanationRef} aiError={aiError} />}
      <details key={snapshot.key} className="ga-report-reading mt-4 border-y border-line">
        <summary className="cursor-pointer py-3 text-sm font-semibold text-brand-blue">How to read this report</summary>
        {definition.notice && <p className="mt-4 border-l-2 border-line pl-4 text-sm leading-6 text-copy">{definition.notice}</p>}
        <dl className={`ga-admin-summary mt-4 grid lg:grid-cols-4 ${scope.type === 'FUNDS' ? 'grid-cols-1 min-[400px]:grid-cols-2 max-[399px]:[&>div]:border-l-0 max-[399px]:[&>div+div]:border-t max-[399px]:[&>div+div]:border-line' : 'grid-cols-2'}`}>{definition.metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="text-2xl font-semibold tabular-nums text-ink">{value}</dd></div>)}</dl>
        {scope.type === 'SUMMARY' && <section className="ga-card ga-report-explanations" aria-labelledby="supporting-sections-heading"><header><h3 id="supporting-sections-heading"><Icon name="audit" />Included in the summary PDF</h3></header><dl>{Object.entries(report.supportingReports ?? {}).map(([type, supporting]) => <div key={type}><dt>{reportLabel(type)}</dt><dd>{numberFormatter.format(supporting.data.pagination.total)} records from the same event snapshot.</dd></div>)}</dl></section>}
      </details>
      {rows && <DataTable caption={`${reportLabel(scope.type)} results`} columns={definition.columns} rows={rows} empty="No records matched the selected report filters." />}
      {definition.rows && <Pagination pagination={{ page, total: definition.rows.length, totalPages: Math.ceil(definition.rows.length / 20) }} onPage={onPage} disabled={disabled} />}
    </section>
  )
}

function ReportExplanation({ snapshot, headingRef, aiError }) {
  const { finding, matchLabel, paragraphs, table, details, context, dateMeaning, simulation } = reportExplanation(snapshot)
  return (
    <section className="ga-card ga-generated-report mt-5 border-t-4 border-t-brand-navy p-5 text-sm leading-6 text-copy sm:p-7" aria-labelledby="report-explanation-heading">
      <h3 ref={headingRef} id="report-explanation-heading" tabIndex={-1} className="font-semibold text-brand-navy">Report explanation</h3>
      <div className="mt-3 border-l-4 border-brand-blue bg-info-soft px-4 py-3">
        {matchLabel && <p className="text-sm font-semibold text-brand-blue">{matchLabel}</p>}
        <p className="text-lg font-semibold leading-snug text-brand-navy">{finding}</p>
      </div>
      {paragraphs.length > 0 && <div className="mt-5 space-y-2">
        <h4 className="font-semibold text-ink">What the figures mean</h4>
        {paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
      </div>}
      {table && <table className="mt-5 w-full border-collapse text-left">
        <caption className="pb-2 text-left font-semibold text-ink">{table.caption}</caption>
        <thead className="border-y border-line bg-slate-50"><tr>
          <th scope="col" className="px-3 py-2 font-semibold">{table.columns[0]}</th>
          <th scope="col" className="px-3 py-2 text-right font-semibold">{table.columns[1]}</th>
        </tr></thead>
        <tbody className="divide-y divide-line border-b border-line">{table.rows.map(([label, value]) => <tr key={label}>
          <th scope="row" className="break-words px-3 py-2 text-left font-normal">{label}</th>
          <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink">{value}</td>
        </tr>)}</tbody>
      </table>}
      <div className="mt-5">
        <h4 className="font-semibold text-ink">What this covers</h4>
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {details.map(([label, value]) => <div key={label} className="col-span-full grid grid-cols-subgrid gap-x-3">
            <dt className="text-muted-copy">{label}</dt><dd className="break-words font-medium text-ink">{value}</dd>
          </div>)}
        </dl>
        {dateMeaning && <p className="mt-2">{dateMeaning}</p>}
        {context && <p className="mt-1">{context}</p>}
      </div>
      {simulation && <p className="mt-4 border-t border-line pt-3 text-sm text-muted-copy">{simulation}</p>}
      {aiError && <div role="alert" className="ga-report-feedback"><p>{aiError}</p><p>This explanation uses the last generated report.</p></div>}
    </section>
  )
}

function DataTable({ caption, columns, rows, empty }) {
  const rowKey = (row, index) => row.auditId ?? row.claimId ?? row.scheduleId ?? row.anomalyId ?? row.distribution?.distributionId ?? index
  return (
    <div className="ga-card mt-5 overflow-hidden">
      {rows.length === 0 ? <div className="p-8 text-center"><h3 className="font-extrabold text-ink">No records found</h3><p className="mt-2 text-sm text-muted-copy">{empty}</p></div> : <>
        <ul className="divide-y divide-line md:hidden" aria-label={caption}>
          {rows.map((row, rowIndex) => <li key={rowKey(row, rowIndex)} className="space-y-3 p-5">{columns.map(([label, render]) => <dl key={label} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 text-sm"><dt className="text-muted-copy">{label}</dt><dd className="min-w-0 whitespace-pre-line break-words text-copy">{reportCell(label, render(row))}</dd></dl>)}</li>)}
        </ul>
        <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[820px] border-collapse text-left text-sm"><caption className="sr-only">{caption}</caption><thead><tr className="border-b border-line bg-slate-50 text-xs uppercase tracking-[0.08em] text-muted-copy">{columns.map(([label]) => <th key={label} scope="col" className="px-5 py-3 font-bold">{label}</th>)}</tr></thead><tbody className="divide-y divide-line">{rows.map((row, rowIndex) => <tr key={rowKey(row, rowIndex)} className="align-top hover:bg-slate-50/70">{columns.map(([label, render]) => <td key={label} className="whitespace-pre-line px-5 py-4 text-copy">{reportCell(label, render(row))}</td>)}</tr>)}</tbody></table></div>
      </>}
    </div>
  )
}

function reportCell(label, value) {
  return ['Status', 'Schedule', 'Severity'].includes(label) ? <StatusBadge value={String(value).toUpperCase().replaceAll(' ', '_')} /> : value
}

function auditFilters(filters) {
  return { ...filters, dateFrom: filters.dateFrom ? `${filters.dateFrom}T00:00:00+08:00` : '', dateTo: filters.dateTo ? `${filters.dateTo}T23:59:59.999+08:00` : '' }
}

function StatusBadge({ value }) {
  const success = ['COMPLETED', 'CLAIMED', 'CHECKED_IN', 'LOW'].includes(value)
  const danger = ['HIGH', 'FAILED', 'REJECTED', 'VOIDED'].includes(value)
  const style = success ? 'border-emerald-200 bg-success-soft text-brand-green' : danger ? 'border-red-200 bg-danger-soft text-brand-red' : 'border-amber-200 bg-warning-soft text-brand-amber'
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-bold ${style}`}>{humanize(value)}</span>
}

function Pagination({ pagination, onPage, disabled = false }) {
  const totalPages = Math.max(pagination.totalPages, 1)
  return <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-5 py-3"><p className="text-xs font-semibold text-muted-copy">Page {pagination.page} of {totalPages} · {numberFormatter.format(pagination.total)} records</p><div className="flex gap-2"><button type="button" disabled={disabled || pagination.page <= 1} onClick={() => onPage(pagination.page - 1)} className="min-h-11 cursor-pointer rounded-lg border border-line px-4 text-sm font-bold text-copy disabled:cursor-not-allowed disabled:opacity-50">Previous</button><button type="button" disabled={disabled || pagination.page >= totalPages} onClick={() => onPage(pagination.page + 1)} className="min-h-11 cursor-pointer rounded-lg border border-line px-4 text-sm font-bold text-copy disabled:cursor-not-allowed disabled:opacity-50">Next</button></div></div>
}

function AuditLogsPage({ session, onLogout, onNavigate, onSessionExpired, search }) {
  const params = new URLSearchParams(search)
  const flagsOnly = params.get('view') === 'flags'
  const changesOnly = !flagsOnly && params.get('activity') === 'changes'
  const activity = changesOnly ? 'changes' : undefined
  const emptyFilters = { action: flagsOnly ? auditFlagAction : '', staffSearch: '', beneficiarySearch: '', distributionSearch: '', entityAffected: '', dateFrom: '', dateTo: '' }
  const [draft, setDraft] = useState(() => ({
    ...emptyFilters,
    action: flagsOnly ? auditFlagAction : params.get('action') || '',
    beneficiarySearch: params.get('beneficiary') || '',
    distributionSearch: params.get('distribution') || '',
    entityAffected: params.get('entity') || '',
    dateFrom: params.get('dateFrom') || '',
    dateTo: params.get('dateTo') || '',
  }))
  const [filters, setFilters] = useState(draft)
  const [filtersExpanded, setFiltersExpanded] = useState(() => Object.entries(draft).some(([key, value]) => value && (!flagsOnly || key !== 'action')))
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [lastCheckedAt, setLastCheckedAt] = useState(null)
  const [refreshError, setRefreshError] = useState(false)
  const [selectedLog, setSelectedLog] = useState(null)
  const [filterError, setFilterError] = useState('')
  const [pdfError, setPdfError] = useState('')
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false)
  const exportSerial = useRef(0)

  useEffect(() => () => { exportSerial.current++ }, [])

  useEffect(() => {
    let active = true
    let pending = false

    async function refresh(background = false) {
      if (pending) return
      pending = true
      try {
        const result = await requestAuditLogs(session.accessToken, { ...auditFilters(filters), activity, page, pageSize: 15 })
        if (!active) return
        setData(result)
        setSelectedLog(current => {
          if (!current || current.flagReview) return current
          return result.auditLogs.find(log => log.auditId === current.auditId) ?? current
        })
        setError('')
        setRefreshError(false)
        setLastCheckedAt(new Date())
      } catch (requestError) {
        if (!active) return
        if (isSessionExpiredError(requestError)) return onSessionExpired()
        if (requestError.status === 401 || requestError.status === 403) {
          setSelectedLog(null)
          setData(null)
          setLastCheckedAt(null)
          setError(getAuthErrorMessage(requestError))
        } else if (background) setRefreshError(true)
        else setError(getAuthErrorMessage(requestError))
      } finally {
        pending = false
        if (active) setIsLoading(false)
      }
    }

    const checkForUpdates = () => {
      if (document.visibilityState === 'visible') void refresh(true)
    }
    void refresh()
    const timer = window.setInterval(checkForUpdates, 5_000)
    document.addEventListener('visibilitychange', checkForUpdates)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', checkForUpdates)
    }
  }, [activity, filters, onSessionExpired, page, session.accessToken])

  function applyFilters(event) {
    event.preventDefault()
    if (isDownloadingPdf) return
    if (draft.dateFrom && draft.dateTo && draft.dateFrom > draft.dateTo) {
      setFilterError('Date to must be the same as or later than Date from.')
      return
    }
    setFilterError('')
    setPdfError('')
    setError('')
    setIsLoading(true)
    setPage(1)
    setFilters({ ...draft })
  }

  function clearFilters() {
    if (isDownloadingPdf) return
    setDraft(emptyFilters)
    setError('')
    setIsLoading(true)
    setPage(1)
    setFilters(emptyFilters)
    setFilterError('')
    setPdfError('')
  }

  async function exportPdf() {
    if (isDownloadingPdf || isLoading || error || !data) return
    const serial = ++exportSerial.current
    setIsDownloadingPdf(true)
    setPdfError('')
    try {
      const exported = await requestAuditExport(session.accessToken, { ...auditFilters(filters), activity })
      const { createReportPdf, downloadReportPdf } = await import('../utils/reportPdf.js')
      const blob = await createReportPdf(auditDocument(exported, { ...filters, activity }, session.user))
      if (serial === exportSerial.current) downloadReportPdf(blob, 'AUDIT', exported.generatedAt)
    } catch (issue) {
      if (serial !== exportSerial.current) return
      if (isSessionExpiredError(issue)) onSessionExpired()
      else setPdfError(getAuthErrorMessage(issue))
    } finally { if (serial === exportSerial.current) setIsDownloadingPdf(false) }
  }

  async function saveFlagReview(auditId, outcome, notes) {
    try {
      const flagReview = await recordAuditFlagReview(session.accessToken, auditId, outcome, notes)
      setSelectedLog(current => current?.auditId === auditId ? { ...current, flagReview } : current)
      setData(current => current && {
        ...current,
        auditLogs: current.auditLogs.map(log => log.auditId === auditId ? { ...log, flagReview } : log),
      })
    } catch (issue) {
      if (isSessionExpiredError(issue)) onSessionExpired()
      throw issue
    }
  }

  const logs = data?.auditLogs ?? []
  const reviewedOnPage = logs.filter(log => log.flagReview).length
  const appliedFilterCount = Object.entries(filters).filter(([key, value]) => value && (!flagsOnly || key !== 'action')).length
  const summary = [
    [changesOnly ? 'Matching record changes' : 'Matching records', data?.pagination.total ?? 0],
    ...(flagsOnly
      ? [['Needs review on page', logs.length - reviewedOnPage], ['Reviewed on page', reviewedOnPage]]
      : changesOnly ? []
        : [['Record changes on page', logs.filter(log => log.isRecordChange).length],
          ['System actions on page', logs.filter(log => log.actorType === 'SYSTEM').length],
          ['Report actions on page', logs.filter(log => log.entityAffected === 'REPORT').length]]),
  ]

  return (
    <DashboardShell breadcrumbs={['Operations', 'Oversight', 'Audit logs']} currentPath="/audit-logs" onLogout={onLogout} onNavigate={onNavigate} pageTitle="Audit logs" user={session.user}>
      <div className="ga-reports-workspace">
      <header className="ga-page-header flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="ga-page-title"><Icon name="audit" className="size-6" />Audit logs</h1>
          <p className="ga-page-copy">{isOfficeStaff(session.user.role) ? `Review activity for ${session.user.office?.officeName ?? 'your office'} programs.` : 'Review staff and system actions and export the matching records.'}</p>
        </div>
        <button type="button" onClick={exportPdf} disabled={isLoading || isDownloadingPdf || Boolean(error) || !data} className="ga-btn-primary">
          <Icon name="download" className="size-4" />{isDownloadingPdf ? <LoadingLabel>Preparing PDF...</LoadingLabel> : 'Download PDF'}
        </button>
      </header>

      <div className="mt-4 flex flex-col gap-2 border-b border-line sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <nav className="flex flex-wrap gap-1" aria-label="Audit views">
          {[
            ['/audit-logs', 'Activity', !flagsOnly && !changesOnly],
            [auditChangesPath, 'Record changes', changesOnly],
            ['/audit-logs?view=flags', 'Review flags', flagsOnly],
          ].map(([href, label, selectedView]) => (
            <a key={href} href={href} className={`inline-flex min-h-12 items-center rounded-t-lg border-b-2 px-2 text-sm font-bold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-blue sm:px-4 ${selectedView ? 'border-brand-blue bg-info-soft text-brand-blue' : 'border-transparent text-copy hover:bg-slate-100'}`} aria-current={selectedView ? 'page' : undefined} onClick={event => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              onNavigate(href)
            }}>{label}</a>
          ))}
        </nav>
        <OversightNavigation onNavigate={onNavigate} role={session.user.role} className="flex flex-wrap gap-2 pb-2" />
      </div>

      <form onSubmit={applyFilters} className="ga-card mt-5 p-4 sm:p-5" aria-label="Audit log filters">
        <h2 className="sr-only text-base font-extrabold text-ink sm:not-sr-only">Filter {flagsOnly ? 'review flags' : changesOnly ? 'record changes' : 'activity'}</h2>
        {flagsOnly && <p className="mt-1 text-sm text-muted-copy">Three allocation cancellations in one distribution on the same Philippine calendar day create a review flag.</p>}
        <button type="button" aria-expanded={filtersExpanded} aria-controls="audit-filter-fields" onClick={() => setFiltersExpanded(current => !current)}
          className="flex min-h-11 w-full items-center justify-between rounded-lg px-1 text-left text-sm font-bold text-ink focus-visible:outline-2 focus-visible:outline-brand-blue sm:hidden">
          <span className="flex items-center gap-2">
            <Icon name="search" className="size-4 text-brand-blue" />Filters
            {appliedFilterCount > 0 && <span className="font-medium text-muted-copy">({appliedFilterCount} applied)</span>}
          </span>
          <Icon name={filtersExpanded ? 'minimize' : 'chevronDown'} className="size-4 text-brand-blue" />
        </button>
        <div id="audit-filter-fields" className={filtersExpanded ? '' : 'hidden sm:block'}>
          <div className={`mt-4 grid gap-3 sm:grid-cols-2 ${flagsOnly ? 'lg:grid-cols-4' : 'lg:grid-cols-12'}`}>
            {!flagsOnly && <>
              <div className="lg:col-span-4"><AuditSearchInput label="Staff member" name="staffSearch" placeholder="Name or staff ID" draft={draft} setDraft={setDraft} /></div>
              <div className="lg:col-span-4"><AuditSearchInput label="Beneficiary" name="beneficiarySearch" placeholder="Name or beneficiary ID" draft={draft} setDraft={setDraft} /></div>
            </>}
            <div className={flagsOnly ? '' : 'lg:col-span-4'}><AuditSearchInput label="Distribution" name="distributionSearch" placeholder="Event title or distribution ID" draft={draft} setDraft={setDraft} /></div>
            {!flagsOnly && <div className="lg:col-span-3">
              <label htmlFor="audit-action" className="ga-label">Action</label>
              <input id="audit-action" list="audit-action-options" value={draft.action} onChange={event => setDraft(current => ({ ...current, action: event.target.value }))} placeholder="Choose or enter an action" maxLength={100} className="ga-input mt-1.5" />
              <datalist id="audit-action-options">{Object.entries(auditCommonActions).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>
            </div>}
            <div className={flagsOnly ? '' : 'lg:col-span-3'}><AuditSearchInput label="Entity" name="entityAffected" placeholder="e.g. REPORT" draft={draft} setDraft={setDraft} /></div>
            {[['dateFrom', 'Date from'], ['dateTo', 'Date to']].map(([name, label]) => (
              <div key={name} className={flagsOnly ? '' : 'lg:col-span-3'}>
                <label htmlFor={`audit-${name}`} className="ga-label">{label}</label>
                <input id={`audit-${name}`} type="date" value={draft[name]} onChange={event => setDraft(current => ({ ...current, [name]: event.target.value }))} className="ga-input mt-1.5 min-w-0" />
              </div>
            ))}
          </div>
          {filterError && <p role="alert" className="mt-3 text-sm text-brand-red">{filterError}</p>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <p className="text-sm text-muted-copy">PDF exports use the applied filters.</p>
            <div className="flex gap-2">
              <button type="button" onClick={clearFilters} className="ga-btn-secondary min-h-11">Reset</button>
              <button type="submit" className="ga-btn-primary min-h-11">Apply</button>
            </div>
          </div>
        </div>
      </form>
      {pdfError && <p role="alert" className="ga-report-feedback">{pdfError}</p>}

      {isLoading ? <ReportSkeleton /> : error ? <section className="mt-5 rounded-xl border border-amber-200 bg-white p-5" role="alert"><h2 className="font-extrabold text-ink">Audit logs could not be loaded</h2><p className="mt-2 text-sm leading-6 text-muted-copy">{error}</p><button type="button" onClick={() => { setIsLoading(true); setFilters({ ...filters }) }} className="ga-btn-primary mt-4">Try again</button></section> : <>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-xl border border-line bg-white px-4 py-3 sm:px-5">
          <dl className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Audit log summary">
            {summary.map(([label, count]) => (
              <div key={label} className="flex flex-row-reverse items-baseline gap-1.5">
                <dt className="text-xs text-muted-copy">{label}</dt>
                <dd className="m-0 text-sm font-extrabold tabular-nums text-ink">{numberFormatter.format(count)}</dd>
              </div>
            ))}
          </dl>
          {lastCheckedAt && <p className={`flex items-start gap-1.5 text-xs ${refreshError ? 'text-brand-amber' : 'text-muted-copy'}`}>
            <Icon name={refreshError ? 'info' : 'clock'} className="size-4 shrink-0" />{refreshError ? 'Refresh unavailable. Last checked at ' : 'Live refresh on. Last checked at '}{auditCheckTime.format(lastCheckedAt)} PHT
          </p>}
        </div>
        <AuditTable logs={logs} flagsOnly={flagsOnly} changesOnly={changesOnly} onViewDetails={setSelectedLog} />
        <Pagination pagination={data.pagination} disabled={isDownloadingPdf} onPage={(nextPage) => { setIsLoading(true); setPage(nextPage) }} />
      </>}
      {selectedLog && <AuditDetailDialog key={selectedLog.auditId} log={selectedLog} canReview={session.user.role === 'SYSTEM_ADMIN'}
        onNavigate={onNavigate} onSaveReview={saveFlagReview} onClose={() => setSelectedLog(null)} />}
      </div>
    </DashboardShell>
  )
}

function AuditSearchInput({ label, name, placeholder, draft, setDraft }) {
  return <div><label htmlFor={`audit-${name}`} className="ga-label">{label}</label>
    <input id={`audit-${name}`} value={draft[name]} onChange={event => setDraft(current => ({ ...current, [name]: event.target.value }))}
      placeholder={placeholder} maxLength={100} className="ga-input mt-1.5" />
  </div>
}

function AuditTable({ logs, flagsOnly, changesOnly, onViewDetails }) {
  if (logs.length === 0) return <section className="ga-card mt-5"><OverviewEmptyState icon="audit" title={flagsOnly ? 'No review flags found' : changesOnly ? 'No matching record changes' : 'No audit records found'}><p>Change the filters to review a different set of actions.</p></OverviewEmptyState></section>

  return (
    <section className="ga-card mt-4 overflow-hidden" aria-labelledby="audit-records-heading">
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-line px-4 py-3 sm:px-5">
        <h2 id="audit-records-heading" className="text-base font-extrabold text-ink">{flagsOnly ? 'Flagged activity' : changesOnly ? 'Record changes' : 'Audit activity'}</h2>
        {!flagsOnly && <ul className="flex flex-wrap gap-1.5" aria-label="Action color key">
          {Object.keys(auditTones).map(tone => <li key={tone}><AuditToneBadge tone={tone} /></li>)}
        </ul>}
      </header>
      <ul className="divide-y divide-line md:hidden" aria-label="Audit log records">
        {logs.map((log) => <li key={log.auditId} className={`border-l-4 px-4 py-3 sm:px-5 ${log.isRecordChange ? 'border-l-brand-blue bg-info-soft/40' : 'border-l-transparent'}`}>
          <AuditAction log={log} />
          <p className="mt-2 break-words text-sm font-bold text-ink">{auditActor(log)}{log.user?.employeeId && <span className="ml-2 text-xs font-medium text-muted-copy">{log.user.employeeId}</span>}</p>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
            <p className="text-xs leading-5 text-muted-copy">{formatDate(log.createdAt)} · {humanize(log.entityAffected)}</p>
            <AuditDetails log={log} onOpen={onViewDetails} />
          </div>
        </li>)}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[620px] table-fixed border-collapse text-left text-sm">
          <caption className="sr-only">Audit log records</caption>
          <colgroup>
            <col className="w-[17%]" /><col className="w-[23%]" /><col className="w-[31%]" /><col className="w-[14%]" /><col className="w-[15%]" />
          </colgroup>
          <thead className="border-b border-line bg-slate-50 text-xs font-bold text-muted-copy">
            <tr>{['Recorded', 'Actor', 'Action', 'Entity', 'Details'].map(label => <th key={label} scope="col" className={`px-4 py-2.5 ${label === 'Details' ? 'text-right' : ''}`}>{label}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {logs.map((log) => <tr key={log.auditId} className={log.isRecordChange ? 'bg-info-soft/40 hover:bg-info-soft/70' : 'hover:bg-slate-50/70'}>
              <td className={`border-l-4 px-4 py-2.5 text-xs leading-5 tabular-nums text-muted-copy ${log.isRecordChange ? 'border-l-brand-blue' : 'border-l-transparent'}`}>{formatDate(log.createdAt)}</td>
              <td className="px-4 py-2.5">
                <p className="break-words font-bold text-ink">{auditActor(log)}</p>
                {log.user?.employeeId && <p className="mt-0.5 break-words text-xs text-muted-copy">{log.user.employeeId}</p>}
              </td>
              <td className="px-4 py-2.5"><AuditAction log={log} /></td>
              <td className="break-words px-4 py-2.5 text-copy">{humanize(log.entityAffected)}</td>
              <td className="px-4 py-1 text-right"><AuditDetails log={log} onOpen={onViewDetails} /></td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function AuditToneBadge({ tone, children }) {
  const { label, icon, style } = auditTones[tone]
  return <span title={children ? label : undefined} className={`inline-flex max-w-full items-start gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold leading-4 ${style}`}>
    <Icon name={icon} className="size-4 shrink-0" />
    {children && <span className="sr-only">{label} action </span>}
    <span className="min-w-0 break-words">{children ?? label}</span>
  </span>
}

function AuditAction({ log }) {
  const change = log.isRecordChange ? auditChangeDetails(log) : null
  return <div>
    <div className="flex flex-wrap items-center gap-1.5">
      <AuditToneBadge tone={auditActionTone(log)}>{auditActionLabel(log.action)}</AuditToneBadge>
      {change && <AuditChangeBadge />}
    </div>
    {change && (change.fields.length > 0 || change.transition) && <div className="mt-1.5"><AuditChangeSummary {...change} /></div>}
    {log.action === auditFlagAction && <p className="mt-1 break-words text-sm text-muted-copy">
      {log.details?.distributionTitle} · {log.flagReview ? auditReviewLabel(log.flagReview.details?.outcome) : 'Needs review'}
    </p>}
  </div>
}

const auditReviewLabel = outcome => outcome === 'CLEARED' ? 'Cleared' : 'Follow-up required'

function auditActor(log) {
  return log.user?.fullName ?? humanize(log.actorType)
}

function AuditDetails({ log, onOpen }) {
  return <button type="button" onClick={() => onOpen(log)} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-xs font-bold text-brand-blue transition-colors hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">View details<Icon name="chevronRight" className="size-3.5 shrink-0" strokeWidth={2.2} /></button>
}

const auditUuid = /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i
const auditCode = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/
const auditTechnicalLabels = new Set(['provider', 'provider mode', 'source ip', 'ip address'])
const auditFieldLabels = new Map([
  ['authenticationMethod', 'Sign-in method'],
  ['errorCode', 'Failure reason'],
  ['rowCount', 'Records included'],
  ['releasedPackageName', 'Package'],
  ['releasedPackageUnit', 'Package unit'],
  ['releasedQuantity', 'Quantity released'],
  ['barangayId', 'Barangay assignment'],
  ['beneficiaryName', 'Beneficiary'],
  ['reason', 'Reason'],
  ['distributionTitle', 'Distribution'],
  ['cancellationCount', 'Cancellations when flagged'],
])

function auditFields(log, change) {
  const summary = []
  const technical = [['Audit entry ID', log.auditId], ['Record ID', log.recordId], ['Source IP', log.ipAddress]]
    .filter(([, value]) => value)
  for (const [key, value] of Object.entries(log.details ?? {})) {
    if (Array.isArray(log.details.changes) && ['changes', 'changedFields', 'previousStatus', 'allocationStatus'].includes(key)) continue
    if (change && ((key === 'changedFields' && change.fields.length > 0) || change.transition?.keys.includes(key))) continue
    if (value == null || value === '' || (Array.isArray(value) && !value.length)) continue
    const label = humanizeAuditKey(key)
    const nested = Array.isArray(value) ? value.some(item => item !== null && typeof item === 'object') : typeof value === 'object'
    if (/\b(?:IDs?|UUID|hash)$/i.test(label) || auditTechnicalLabels.has(label.toLowerCase()) || nested || auditUuid.test(String(value)) || value === '[REDACTED]') {
      technical.push([label, value])
      continue
    }
    const summaryLabel = key === 'notificationType' && log.action.startsWith('STAFF_SECURITY_EMAIL_')
      ? 'Reason for email'
      : auditFieldLabels.get(key) ?? label
    summary.push([summaryLabel, formatAuditField(key, value)])
  }
  return { summary, technical }
}

function formatAuditField(key, value) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (key === 'rowCount' || key === 'releasedQuantity') {
    return Number.isFinite(value) ? numberFormatter.format(value) : value
  }
  if (typeof value !== 'string') return value
  if (['amount', 'grantAmount', 'budgetAmount', 'previousBudget', 'totalFunding'].includes(key)) return formatReportMoney(value)
  if (['status', 'allocationStatus'].includes(key)) return humanize(value)
  if (['applicationStartDate', 'applicationEndDate'].includes(key)) return value.slice(0, 10)
  if (key === 'releasedAt') return formatDate(value)
  if (key === 'authenticationMethod' && value === 'TOTP') return 'Authenticator app'
  if (key === 'reportType' && value === 'PROGRAM_BENEFICIARIES') return 'Program beneficiary list'
  if (auditCode.test(value)) return humanize(key === 'notificationType' ? value.replace(/^SECURITY_/, '') : value)
  return value
}

function AuditDetailDialog({ log, canReview, onClose, onNavigate, onSaveReview }) {
  const dialogRef = useRef(null)
  const changes = Array.isArray(log.details?.changes) ? log.details.changes : []
  const change = log.isRecordChange && changes.length === 0 ? auditChangeDetails(log) : null
  const { summary, technical } = auditFields(log, change)
  const role = STAFF_ROLE_LABELS[log.user?.role]
  useEffect(() => { dialogRef.current?.showModal() }, [])

  return (
    <dialog ref={dialogRef} onCancel={onClose} onClose={onClose} aria-labelledby="audit-detail-title" className="m-auto max-h-[calc(100dvh-2rem)] w-[min(38rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-slate-950/60">
      <div className="p-5 sm:p-7">
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <AuditToneBadge tone={auditActionTone(log)} />
              {log.isRecordChange && <AuditChangeBadge />}
            </div>
            <h2 id="audit-detail-title" className="mt-2 text-2xl font-extrabold text-ink">{auditActionLabel(log.action)}</h2>
            <p className="mt-2 break-words text-sm leading-6 text-muted-copy">{auditActor(log)}{log.user?.employeeId ? ` (${log.user.employeeId})` : ''}{role ? ` · ${role}` : ''} · {formatDate(log.createdAt)}</p>
          </div>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Close audit record" className="grid size-11 shrink-0 place-items-center rounded-lg border border-line text-copy transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-blue"><Icon name="close" /></button>
        </header>

        {change && (change.fields.length > 0 || change.transition) && <section className="mt-5 rounded-xl border border-blue-200 bg-info-soft/60 p-4" aria-labelledby="audit-change-summary">
          <h3 id="audit-change-summary" className="mb-2 text-sm font-bold text-brand-navy">{change.transition ? 'Status change' : 'Fields recorded in this update'}</h3>
          <AuditChangeSummary {...change} limit={change.fields.length} />
        </section>}

        <dl className="mt-5 divide-y divide-line rounded-xl border border-line px-4">
          <AuditDetail label="Entity" value={humanize(log.entityAffected)} />
          {summary.map(([label, value], index) => <AuditDetail key={index} label={label} value={value} />)}
        </dl>

        {log.action === auditFlagAction && <AuditFlagReview log={log} canReview={canReview} onNavigate={onNavigate} onSaveReview={onSaveReview} />}

        {changes.length > 0 && <section className="mt-5" aria-labelledby="audit-changes-heading">
          <h3 id="audit-changes-heading" className="font-extrabold text-ink">What changed</h3>
          <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
            {changes.map(({ field, before, after }) => (
              <li key={field} className="px-4 py-3">
                <p className="text-sm font-bold text-ink">{auditFieldLabels.get(field) ?? humanizeAuditKey(field)}</p>
                {before === undefined && after === undefined ? <p className="mt-1 text-sm text-muted-copy">Updated (values protected)</p> : (
                  <dl className="mt-2 grid grid-cols-2 gap-3 text-sm">
                    <div className="min-w-0"><dt className="text-muted-copy">Before</dt><dd className="mt-1 break-words font-semibold text-copy">{before == null ? 'Not set' : formatAuditField(field, Array.isArray(before) ? before.join(', ') || 'None' : before)}</dd></div>
                    <div className="min-w-0"><dt className="text-muted-copy">After</dt><dd className="mt-1 break-words font-semibold text-copy">{after == null ? 'Not set' : formatAuditField(field, Array.isArray(after) ? after.join(', ') || 'None' : after)}</dd></div>
                  </dl>
                )}
              </li>
            ))}
          </ul>
        </section>}

        {technical.length > 0 && <details className="mt-4 rounded-xl border border-line bg-slate-50 px-4">
          <summary className="cursor-pointer py-3 text-sm font-bold text-brand-blue focus-visible:outline-2 focus-visible:outline-brand-blue">Technical details</summary>
          <dl className="divide-y divide-line border-t border-line">
            {technical.map(([label, value], index) => <AuditDetail key={index} label={label} value={value} technical />)}
          </dl>
        </details>}
      </div>
    </dialog>
  )
}

function AuditFlagReview({ log, canReview, onNavigate, onSaveReview }) {
  const [outcome, setOutcome] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const review = log.flagReview
  const activityPath = `/audit-logs?${new URLSearchParams({
    distribution: log.recordId, action: 'DISTRIBUTION_ALLOCATION_CANCELLED',
    dateFrom: log.details.date, dateTo: log.details.date,
  })}`

  async function submit(event) {
    event.preventDefault()
    if (saving || !outcome || notes.trim().length < 5) return
    setSaving(true)
    setError('')
    try {
      await onSaveReview(log.auditId, outcome, notes.trim())
    } catch (issue) {
      setError(getAuthErrorMessage(issue))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="mt-5 rounded-xl border border-line p-4" aria-labelledby="audit-flag-review-heading">
      <h3 id="audit-flag-review-heading" className="font-extrabold text-ink">Review outcome</h3>
      <a href={activityPath} onClick={event => { event.preventDefault(); onNavigate(activityPath) }} className="ga-admin-link min-h-11">View related cancellations<Icon name="arrowRight" className="size-4" /></a>
      {review ? <dl className="divide-y divide-line">
        <AuditDetail label="Outcome" value={auditReviewLabel(review.details?.outcome)} />
        <AuditDetail label="Reviewed by" value={`${auditActor(review)} · ${formatDate(review.createdAt)}`} />
        <AuditDetail label="Review notes" value={review.details?.notes ?? ''} />
      </dl> : canReview ? (
        <form onSubmit={submit} className="mt-2 space-y-3">
          <div>
            <label htmlFor="audit-review-outcome" className="ga-label">Decision</label>
            <select id="audit-review-outcome" value={outcome} disabled={saving} onChange={event => setOutcome(event.target.value)} required className="ga-input mt-2">
              <option value="">Select a decision</option>
              <option value="CLEARED">Cleared</option>
              <option value="FOLLOW_UP_REQUIRED">Follow-up required</option>
            </select>
          </div>
          <div>
            <label htmlFor="audit-review-notes" className="ga-label">Review notes</label>
            <textarea id="audit-review-notes" value={notes} disabled={saving} onChange={event => setNotes(event.target.value)} required minLength={5} maxLength={500} rows={3}
              className="ga-input mt-2 min-h-24 resize-y py-3" aria-describedby="audit-review-notes-help" />
            <p id="audit-review-notes-help" className="mt-1 text-xs text-muted-copy">Record the decision and supporting reason. The saved review becomes part of the audit trail.</p>
          </div>
          {error && <p role="alert" className="text-sm text-brand-red">{error}</p>}
          <button type="submit" className="ga-btn-primary" disabled={saving || !outcome || notes.trim().length < 5}>{saving ? <LoadingLabel>Saving review...</LoadingLabel> : 'Save review'}</button>
        </form>
      ) : <p className="text-sm text-muted-copy">Awaiting System Administrator review.</p>}
    </section>
  )
}

function AuditDetail({ label, value, technical = false }) {
  const displayValue = technical && typeof value === 'object'
    ? JSON.stringify(value, null, 2)
    : Array.isArray(value) ? value.join(', ') : String(value)
  return <div className="grid gap-1 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-4">
    <dt className="text-xs font-semibold text-muted-copy">{label}</dt>
    <dd className={technical ? 'whitespace-pre-wrap break-words font-mono text-xs leading-5 text-copy' : 'break-words text-sm font-semibold leading-5 text-copy'}>
      {displayValue === '[REDACTED]' ? 'Protected' : displayValue}
    </dd>
  </div>
}

function ReportsAuditPage(props) {
  if (!authorizedRoles.has(props.session.user.role)) return <AccessDenied session={props.session} onLogout={props.onLogout} onNavigate={props.onNavigate} />
  return props.view === 'reports' ? <ReportsPage {...props} /> : <AuditLogsPage {...props} />
}

export default ReportsAuditPage
