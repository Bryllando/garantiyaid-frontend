import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import DashboardShell from '../components/layout/DashboardShell.jsx'
import { Icon } from '../components/ui/icon.jsx'
import { LoadingLabel } from '../components/ui/spinner.jsx'
import { StaffAccountCreatedDialog } from './StaffBarangayAdministrationPage.jsx'
import { assignProgramOffice, createStaffUser, getAuthErrorMessage, isSessionExpiredError, requestOffices, requestPrograms, requestStaffUserList, saveOffice, STAFF_ROLE_LABELS } from '../auth/staffAuth.js'

function OfficeDialog({ title, action, children, onClose, onSave }) {
  const dialogRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialogRef.current?.showModal() }, [])

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const form = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      await onSave(form)
      dialogRef.current?.close()
    } catch (issue) {
      setError(getAuthErrorMessage(issue))
    } finally {
      setBusy(false)
    }
  }

  return <dialog ref={dialogRef} aria-labelledby="office-dialog-title" onClose={onClose}
    onCancel={event => { if (busy) event.preventDefault() }}
    className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-auto rounded-2xl border border-line bg-white p-0 shadow-xl backdrop:bg-slate-950/55">
    <form onSubmit={submit} className="space-y-5 p-5 sm:p-7">
      <h2 id="office-dialog-title" className="text-xl font-extrabold text-ink">{title}</h2>
      <fieldset disabled={busy} className="min-w-0 space-y-4">{children}</fieldset>
      {error && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-brand-red">{error}</p>}
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
        <button type="button" disabled={busy} className="ga-btn-secondary" onClick={() => dialogRef.current?.close()}>Cancel</button>
        <button type="submit" disabled={busy} className="ga-btn-primary">{busy ? <LoadingLabel>Saving...</LoadingLabel> : action}</button>
      </div>
    </form>
  </dialog>
}

function OfficeField({ label, name, defaultValue, ...input }) {
  return <div>
    <label htmlFor={`office-${name}`} className="ga-label">{label}</label>
    <input id={`office-${name}`} name={name} defaultValue={defaultValue} required className="ga-input mt-1.5" {...input} />
  </div>
}

export default function OfficeAdministrationPage({ session, onLogout, onNavigate, onSessionExpired }) {
  const [offices, setOffices] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [search, setSearch] = useState('')
  const [detail, setDetail] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [reload, setReload] = useState(0)
  const [dialog, setDialog] = useState('')
  const [credentials, setCredentials] = useState(null)
  const { accessToken: token, user } = session
  const admin = user.role === 'SYSTEM_ADMIN'
  const selected = offices?.find(office => office.officeId === selectedId)
  const detailForOffice = detail?.officeId === selectedId ? detail : null
  const visibleOffices = (offices ?? []).filter(office => `${office.officeName} ${office.officeCode}`.toLowerCase().includes(search.trim().toLowerCase()))

  useEffect(() => {
    if (!admin) return
    let active = true
    requestOffices(token).then(rows => {
      if (!active) return
      setOffices(rows)
      setSelectedId(current => rows.some(office => office.officeId === current) ? current : rows[0]?.officeId ?? '')
      setLoadError('')
    }).catch(issue => {
      if (!active) return
      if (isSessionExpiredError(issue)) return onSessionExpired()
      setLoadError(getAuthErrorMessage(issue))
    })
    return () => { active = false }
  }, [admin, onSessionExpired, reload, token])

  useEffect(() => {
    if (!admin || !selectedId) return
    let active = true
    Promise.all([
      requestPrograms(token, { officeId: selectedId, pageSize: 100 }),
      requestStaffUserList(token, { officeId: selectedId, pageSize: 100 }),
    ]).then(([programs, staff]) => {
      if (!active) return
      setDetail({ officeId: selectedId, programs: programs.programs, staff: staff.users })
      setDetailError('')
    }).catch(issue => {
      if (!active) return
      if (isSessionExpiredError(issue)) return onSessionExpired()
      setDetailError(getAuthErrorMessage(issue))
    })
    return () => { active = false }
  }, [admin, onSessionExpired, reload, selectedId, token])

  async function complete(operation) {
    try {
      await operation()
      setDialog('')
      setReload(value => value + 1)
    } catch (issue) {
      if (isSessionExpiredError(issue)) onSessionExpired()
      throw issue
    }
  }

  return <DashboardShell breadcrumbs={['Administration', 'Offices']} currentPath="/admin/offices" onLogout={onLogout} onNavigate={onNavigate} pageTitle="Offices" user={user} showAssistant={false}>
    <header className="ga-page-header flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
      <div><h1 className="ga-page-title">Offices</h1><p className="ga-page-copy">Assign responsible offices to assistance programs and set up their review teams.</p></div>
      {admin && <button type="button" className="ga-btn-primary" onClick={() => setDialog('create')}><Icon name="plus" className="size-4" />New office</button>}
    </header>
    {!admin ? <p role="alert" className="ga-card mt-5 p-5">Only System Administrators can manage offices.</p> : loadError ?
      <div role="alert" className="ga-card mt-5 p-5"><p>{loadError}</p><button type="button" className="ga-btn-secondary mt-3" onClick={() => setReload(value => value + 1)}>Retry directory</button></div> :
      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(17rem,1fr)_minmax(0,2fr)]">
        <section aria-labelledby="office-directory-heading" className="ga-card min-w-0 overflow-hidden">
          <div className="border-b border-line p-4"><h2 id="office-directory-heading" className="font-extrabold text-ink">Office directory</h2>
            <label htmlFor="office-search" className="sr-only">Search offices</label>
            <input id="office-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by name or code" className="ga-input mt-3" /></div>
          {!offices ? <p className="p-4 text-sm text-muted-copy"><LoadingLabel>Loading offices...</LoadingLabel></p>
            : !visibleOffices.length ? <p className="p-4 text-sm text-muted-copy">{offices.length ? 'No offices match your search.' : 'Create your first office to assign programs and staff.'}</p>
            : <ul className="divide-y divide-line">{visibleOffices.map(office => (
              <li key={office.officeId}><button type="button" aria-pressed={office.officeId === selectedId}
                className={`flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-blue ${office.officeId === selectedId ? 'border-l-4 border-brand-blue bg-info-soft' : 'border-l-4 border-transparent hover:bg-slate-50'}`}
                onClick={() => { setDetailError(''); setSelectedId(office.officeId) }}>
                <Icon name="office" className="size-5 shrink-0 text-brand-blue" />
                <span className="min-w-0 flex-1"><span className="block break-words font-bold text-ink">{office.officeName}</span><span className="block text-xs text-muted-copy">{office.officeCode}</span></span>
                <Icon name="chevronRight" className="size-4 shrink-0 text-brand-blue" />
              </button></li>
            ))}</ul>}
        </section>
        {selected && <section aria-labelledby="selected-office-heading" className="ga-card min-w-0 overflow-hidden">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-5">
            <div className="min-w-0"><p className="text-sm font-bold text-brand-blue">{selected.officeCode}</p><h2 id="selected-office-heading" className="mt-1 break-words text-xl font-extrabold text-ink">{selected.officeName}</h2>
              <p className="mt-1 text-sm text-muted-copy">{selected._count.programs} {selected._count.programs === 1 ? 'program' : 'programs'} · {selected._count.staff} active staff</p></div>
            <button type="button" className="ga-btn-secondary" onClick={() => setDialog('edit')}>Edit office</button>
          </header>
          {detailError ? <div role="alert" className="p-5"><p>{detailError}</p><button type="button" className="ga-btn-secondary mt-3" onClick={() => setReload(value => value + 1)}>Retry office</button></div> :
            !detailForOffice ? <p className="p-5 text-sm text-muted-copy"><LoadingLabel>Loading office assignments...</LoadingLabel></p> : <>
              <div className="border-b border-line p-5">
                <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-extrabold">Programs</h3><button type="button" className="ga-btn-secondary" onClick={() => setDialog('program')}>Assign program</button></div>
                {detailForOffice.programs.length ? <ul className="mt-3 divide-y divide-line">{detailForOffice.programs.map(program => (
                  <li key={program.programId} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><p className="break-words font-semibold">{program.programName}</p><p className="text-xs text-muted-copy">{program.programCode} · {program.status}</p></div>
                    <a className="ga-admin-link min-h-11" href={`/programs?program=${program.programId}`} onClick={event => { event.preventDefault(); onNavigate(`/programs?program=${program.programId}`) }}>Open program<Icon name="chevronRight" className="size-4" /></a></li>
                ))}</ul> : <p className="mt-3 text-sm text-muted-copy">No programs assigned yet.</p>}
              </div>
              <div className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-extrabold">Office staff</h3><button type="button" className="ga-btn-secondary" onClick={() => setDialog('staff')}>Add staff</button></div>
                {detailForOffice.staff.length ? <ul className="mt-3 divide-y divide-line">{detailForOffice.staff.map(staff => (
                  <li key={staff.userId} className="flex flex-wrap items-center justify-between gap-2 py-3"><div><p className="break-words font-semibold">{staff.fullName}</p><p className="text-xs text-muted-copy">{staff.employeeId}{!staff.isActive ? ' · Inactive' : ''}</p></div>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${staff.role === 'PROGRAM_APPROVER' ? 'bg-info-soft text-brand-blue' : 'bg-slate-100 text-slate-700'}`}>{STAFF_ROLE_LABELS[staff.role]}</span></li>
                ))}</ul> : <p className="mt-3 text-sm text-muted-copy">No staff assigned yet.</p>}
              </div>
            </>}
        </section>}
      </div>}
    {(dialog === 'create' || dialog === 'edit') && <OfficeDialog title={dialog === 'edit' ? 'Edit office' : 'Create an office'} action="Save office" onClose={() => setDialog('')} onSave={form => complete(async () => {
      const office = await saveOffice(token, dialog === 'edit' ? selectedId : null, form)
      setSelectedId(office.officeId)
      setSearch('')
      toast.success('Office saved.')
    })}>
      <OfficeField label="Office name" name="officeName" defaultValue={dialog === 'edit' ? selected?.officeName : ''} minLength={2} maxLength={150} placeholder="City Scholarship Office" />
      <OfficeField label="Office code" name="officeCode" defaultValue={dialog === 'edit' ? selected?.officeCode : ''} minLength={2} maxLength={30} pattern="[A-Za-z0-9][A-Za-z0-9\-]{1,29}" placeholder="CITY-SCHOLAR" />
    </OfficeDialog>}
    {dialog === 'program' && selected && <AssignProgram token={token} office={selected} onClose={() => setDialog('')} onSave={programId => complete(async () => {
      await assignProgramOffice(token, programId, selectedId)
      toast.success('Responsible office assigned.')
    })} />}
    {dialog === 'staff' && selected && <OfficeDialog title="Add office staff" action="Create account" onClose={() => setDialog('')} onSave={form => complete(async () => {
      setCredentials(await createStaffUser(token, { ...form, officeId: selectedId }))
    })}>
      <p className="text-sm text-muted-copy">The new account will be assigned to {selected.officeName}.</p>
      <OfficeField label="Full name" name="fullName" maxLength={150} autoComplete="name" />
      <OfficeField label="Work email" name="email" type="email" maxLength={150} autoComplete="email" />
      <div><label htmlFor="office-staff-role" className="ga-label">Role</label><select id="office-staff-role" name="role" className="ga-input mt-1.5" required>
        <option value="">Choose a role</option><option value="PROGRAM_OFFICER">Program Officer</option><option value="PROGRAM_APPROVER">Program Approver</option>
      </select><p className="mt-2 text-xs text-muted-copy">Officers review evidence and request corrections. Approvers make final enrollment and cash authorization decisions.</p></div>
    </OfficeDialog>}
    {credentials && <StaffAccountCreatedDialog account={credentials} onClose={() => setCredentials(null)} />}
  </DashboardShell>
}

function AssignProgram({ token, office, onClose, onSave }) {
  const [search, setSearch] = useState('')
  const [programs, setPrograms] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    requestPrograms(token, { search, pageSize: 50 }).then(result => {
      if (active) { setError(''); setPrograms(result.programs.filter(program => program.status !== 'ARCHIVED' && (!program.officeId || (program.officeId !== office.officeId && program.status === 'DRAFT')))) }
    }).catch(issue => { if (active) setError(getAuthErrorMessage(issue)) })
    return () => { active = false }
  }, [office.officeId, search, token])
  return <OfficeDialog title="Assign a program" action="Confirm assignment" onClose={onClose} onSave={({ programId }) => onSave(programId)}>
    <p className="text-sm text-muted-copy">Assign the program to {office.officeName}. Its office staff will gain access to the program records.</p>
    <div><label htmlFor="office-program-search" className="ga-label">Find program</label><input id="office-program-search" type="search" className="ga-input mt-1.5" value={search} onChange={event => { setPrograms(null); setSearch(event.target.value) }} placeholder="Program name or code" /></div>
    {error && <p className="text-sm text-brand-red" role="alert">{error}</p>}
    <div><label htmlFor="office-program-choice" className="ga-label">Program</label><select id="office-program-choice" name="programId" required className="ga-input mt-1.5">
      <option value="">{!programs ? 'Loading programs...' : programs.length ? 'Select a program' : 'No assignable programs found'}</option>
      {programs?.map(program => <option key={program.programId} value={program.programId}>{program.programName} ({program.programCode})</option>)}
    </select></div>
  </OfficeDialog>
}
