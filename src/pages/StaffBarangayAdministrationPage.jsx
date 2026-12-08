import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import DashboardShell from '../components/layout/DashboardShell.jsx'
import StaffImportDialog from '../components/admin/StaffImportDialog.jsx'
import BarangayImportDialog from '../components/admin/BarangayImportDialog.jsx'
import { ConfirmationDialog } from '../components/ui/confirmation-dialog.jsx'
import { Icon } from '../components/ui/icon.jsx'
import { emailDeliveryFeedback, SecurityEmailStatus } from '../components/ui/SecurityEmailStatus.jsx'
import { StaffEmailHistoryDialog } from '../components/ui/StaffEmailHistoryDialog.jsx'
import { PhilippineMobileField } from '../components/ui/philippine-mobile-field.jsx'
import { Skeleton } from '../components/ui/skeleton.jsx'
import { LoadingLabel } from '../components/ui/spinner.jsx'
import { isDeveloperStaffAccount, staffBarangayScope } from '../utils/staffAccountDisplay.js'
import { useMotionEntry } from '../components/ui/use-motion-entry.js'
import {
  buildStaffAccountPayload,
  createBarangay,
  createStaffUser,
  getAuthErrorMessage,
  isSessionExpiredError,
  requestBarangayList,
  requestStaffUserList,
  removeStaffUser,
  restoreStaffUser,
  STAFF_ROLE_LABELS,
  isOfficeStaff,
  updateBarangay,
  updateStaffUser,
} from '../auth/staffAuth.js'

const roles = ['', 'SYSTEM_ADMIN', 'DSWD_STAFF', 'BARANGAY_FACILITATOR', 'PROGRAM_OFFICER', 'PROGRAM_APPROVER']
const creatableStaffRoles = [
  {
    role: 'DSWD_STAFF',
    eyebrow: 'Program oversight',
    description: 'Review enrollments, manage assistance programs, monitor distributions, and prepare oversight reports.',
    login: 'Receives a generated DSWD Staff ID for sign-in',
  },
  {
    role: 'BARANGAY_FACILITATOR',
    eyebrow: 'Local service delivery',
    description: 'Manage assigned beneficiaries, distribution queues, and claim verification within one barangay.',
    login: 'Receives a BSTF Staff ID; username is an alternative',
  },
]
const emptyStaff = { username: '', fullName: '', email: '', contactNumber: '', role: 'DSWD_STAFF', barangayId: '' }
const emptyBarangay = { barangayCode: '', barangayName: '', city: '', province: '' }
const dateFormatter = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
const initials = (name = 'Staff') => name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()

function StatusBadge({ active, archivedAt, archived = Boolean(archivedAt) }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${archived ? 'border-blue-200 bg-info-soft text-brand-blue' : active ? 'ga-status-success' : 'border-line bg-slate-100 text-copy'}`}>{archived ? 'Archived' : active ? 'Active' : 'Inactive'}</span>
}

function LoadingRows({ label }) {
  return <div className="space-y-4 p-5" role="status" aria-label={label}>{Array.from({ length: 5 }, (_, index) => <div key={index} className="flex items-center gap-4"><Skeleton className="size-11 rounded-full" /><div className="flex-1"><Skeleton className="h-4 w-48 max-w-full" /><Skeleton className="mt-2 h-3 w-64 max-w-full" /></div><Skeleton className="hidden h-11 w-24 sm:block" /></div>)}</div>
}

function Field({ description, id, label, onChange, ...inputProps }) {
  return <div><label htmlFor={id} className="ga-label">{label}</label><input id={id} aria-describedby={description ? `${id}-description` : undefined} onChange={(event) => onChange(event.target.value)} className="ga-input mt-2" {...inputProps} />{description && <p id={`${id}-description`} className="mt-2 text-xs leading-5 text-muted-copy">{description}</p>}</div>
}

function RoleIcon({ role, className = 'size-7' }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {role === 'SYSTEM_ADMIN'
        ? <><path d="M12 3 20 7v5c0 5-3.4 8-8 9-4.6-1-8-4-8-9V7l8-4Z" /><path d="m9 12 2 2 4-4" /></>
        : role === 'DSWD_STAFF'
          ? <><path d="M3 21h18M5 21V7l7-4 7 4v14" /><path d="M9 9h1M14 9h1M9 13h1M14 13h1M10 21v-4h4v4" /></>
          : <><path d="M3 21h18M5 21V10l7-6 7 6v11" /><path d="M9 21v-6h6v6M8 11h8" /></>}
    </svg>
  )
}

function StaffRoleDialog({ onClose, onSelect }) {
  const dialogRef = useRef(null)
  useEffect(() => { dialogRef.current?.showModal() }, [])

  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby="staff-role-title" aria-describedby="staff-role-description" className="m-auto max-h-[calc(100dvh-2rem)] w-[min(58rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-white p-0 text-ink shadow-lg backdrop:bg-slate-950/55 backdrop:backdrop-blur-[3px]">
      <div className="p-5 sm:p-7 lg:p-8">
        <header className="flex items-start justify-between gap-5">
          <div>
            <p className="ga-eyebrow">Staff account setup · Step 1 of 2</p>
            <h2 id="staff-role-title" className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">Choose the staff account type</h2>
            <p id="staff-role-description" className="mt-2 max-w-2xl text-sm leading-6 text-muted-copy">Select the role that matches the staff member’s official responsibility. Access is limited automatically by this choice.</p>
          </div>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Close staff type selection" className="grid size-11 shrink-0 place-items-center rounded-lg border border-line text-xl text-copy transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">×</button>
        </header>

        <div data-dialog-stagger className="mt-7 grid gap-4 md:grid-cols-2">
          {creatableStaffRoles.map((option, index) => (
            <button key={option.role} type="button" autoFocus={index === 0} onClick={() => onSelect(option.role)} className="group flex min-h-64 cursor-pointer flex-col rounded-2xl border border-line bg-white p-5 text-left transition-[border-color,background-color,box-shadow] hover:border-brand-blue hover:bg-info-soft hover:shadow-sm active:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue sm:p-6">
              <span className="grid size-14 place-items-center rounded-xl bg-brand-navy text-white transition-colors group-hover:bg-brand-blue"><RoleIcon role={option.role} /></span>
              <span className="mt-5 text-xs font-bold uppercase tracking-[0.11em] text-brand-blue">{option.eyebrow}</span>
              <span className="mt-2 text-xl font-extrabold text-ink">{STAFF_ROLE_LABELS[option.role]}</span>
              <span className="mt-2 flex-1 text-sm leading-6 text-muted-copy">{option.description}</span>
              <span className="mt-5 flex items-center justify-between gap-4 border-t border-line pt-4 text-sm font-bold text-brand-blue"><span>{option.login}</span><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5 shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"><path d="m9 18 6-6-6-6" /></svg></span>
            </button>
          ))}
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="max-w-2xl text-xs leading-5 text-muted-copy">System Administrator accounts are intentionally excluded from routine staff creation. Existing administrators can still be maintained from the account list.</p>
          <button type="button" onClick={() => dialogRef.current?.close()} className="ga-btn-secondary shrink-0">Cancel</button>
        </div>
      </div>
    </dialog>
  )
}

function GeneratedCredentialNotice() {
  return (
    <section aria-labelledby="generated-credential-title" className="overflow-hidden rounded-2xl border border-blue-200 bg-info-soft shadow-sm">
      <div className="flex items-start gap-4 p-4 sm:p-5">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-navy text-white shadow-sm">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5"><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M18 5l2 2M15 8l2 2" /></svg>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="generated-credential-title" className="font-extrabold text-ink">Secure temporary credential</h3>
            <span className="rounded-full border border-blue-200 bg-white px-2.5 py-1 text-xs font-bold text-brand-blue">System generated</span>
          </div>
          <p className="mt-1 text-sm leading-6 text-copy">After the account is created, the server generates a random 16-character password. Administrators cannot enter or reuse a predictable password.</p>
        </div>
      </div>
      <ol className="grid border-t border-blue-200 bg-white/70 sm:grid-cols-3">
        {['Created on the server', 'Shown once after creation', 'Changed at first sign-in'].map((label, index) => <li key={label} className="flex items-center gap-3 border-blue-100 px-4 py-3 text-xs font-bold text-copy not-last:border-b sm:not-last:border-r sm:not-last:border-b-0"><span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-blue text-[0.7rem] text-white">{index + 1}</span>{label}</li>)}
      </ol>
    </section>
  )
}

function StaffFormDialog({ activeBarangays, currentUserId, initialRole, onBack, onClose, onSave, user }) {
  const dialogRef = useRef(null)
  const [form, setForm] = useState(() => user ? {
    username: user.username ?? '', fullName: user.fullName, email: user.email,
    contactNumber: user.contactNumber ?? '', role: user.role, barangayId: user.barangayId ?? '',
  } : { ...emptyStaff, role: initialRole ?? emptyStaff.role })
  const [isSaving, setIsSaving] = useState(false)
  const isSelf = user?.userId === currentUserId
  const roleLabel = STAFF_ROLE_LABELS[form.role]
  const selectedRole = creatableStaffRoles.find((option) => option.role === form.role)
  const staffIdPreview = user?.employeeId ?? `${form.role === 'DSWD_STAFF' ? 'DSWD' : 'BSTF'}-####`
  useEffect(() => { dialogRef.current?.showModal() }, [])
  function change(field, value) { setForm((current) => ({ ...current, [field]: value })) }
  async function submit(event) {
    event.preventDefault()
    const payload = buildStaffAccountPayload(form, user)
    if (user && Object.keys(payload).length === 0) { toast.info('No staff account changes to save.'); return dialogRef.current?.close() }
    setIsSaving(true)
    try { await onSave(payload); dialogRef.current?.close() } catch { /* The page reports the API error. */ } finally { setIsSaving(false) }
  }
  return (
    <dialog ref={dialogRef} onClose={onClose} aria-labelledby="staff-form-title" aria-describedby="staff-form-description" className="m-auto max-h-[calc(100dvh-2rem)] w-[min(48rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-line bg-white p-0 text-ink shadow-lg backdrop:bg-slate-950/55 backdrop:backdrop-blur-[3px]">
      <form onSubmit={submit} className="p-5 sm:p-7">
        <header className="flex items-start justify-between gap-5">
          <div>
            <p className="ga-eyebrow">{user ? 'Authorized personnel' : 'Staff account setup · Step 2 of 2'}</p>
            <h2 id="staff-form-title" className="mt-2 text-2xl font-extrabold tracking-tight">{user ? 'Edit staff account' : `Create ${roleLabel} account`}</h2>
            <p id="staff-form-description" className="mt-2 text-sm leading-6 text-muted-copy">Enter verified staff details. GarantiyAid assigns a permanent role-based Staff ID when the account is created.</p>
          </div>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Close staff form" className="grid size-11 shrink-0 place-items-center rounded-lg border border-line text-xl text-copy transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">×</button>
        </header>

        {isSelf && <p className="mt-5 rounded-lg border border-blue-200 bg-info-soft p-3 text-sm text-copy">You can update your contact details here. Your Staff ID and role remain fixed; another administrator manages your active status.</p>}

        <div data-dialog-stagger className="mt-6 grid gap-5 sm:grid-cols-2">
          {!user && (
            <div className="sm:col-span-2">
              <p className="ga-label">Selected staff type</p>
              <div className="mt-2 flex flex-col gap-4 rounded-xl border border-blue-200 bg-info-soft p-4 sm:flex-row sm:items-center">
                <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-brand-navy text-white"><RoleIcon role={form.role} className="size-6" /></span>
                <div className="min-w-0 flex-1"><p className="font-extrabold text-ink">{roleLabel}</p><p className="mt-1 text-xs font-semibold text-brand-blue">{selectedRole?.eyebrow}</p></div>
                <button type="button" onClick={onBack} disabled={isSaving} className="min-h-11 shrink-0 rounded-lg px-4 text-sm font-bold text-brand-blue transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">Change type</button>
              </div>
            </div>
          )}

          <div className="sm:col-span-2">
            <p className="ga-label">System-generated Staff ID</p>
            <div className="mt-2 flex flex-col gap-4 rounded-xl border border-dashed border-blue-300 bg-slate-50 p-4 sm:flex-row sm:items-center">
              <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-lg bg-white text-brand-blue shadow-sm ring-1 ring-blue-200">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5"><path d="M15 7h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3" /><path d="M9 4h6v6H9zM8 14h8M8 17h5" /></svg>
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <output className="font-mono text-lg font-extrabold tracking-wide text-ink">{staffIdPreview}</output>
                  <span className="rounded-full border border-blue-200 bg-white px-2.5 py-1 text-xs font-bold text-brand-blue">{user ? 'Permanent' : 'Assigned after creation'}</span>
                </div>
                <p className="mt-1 text-xs leading-5 text-muted-copy">{user ? 'This identifier cannot be edited or reassigned.' : `The server reserves the next ${form.role === 'DSWD_STAFF' ? 'DSWD' : 'BSTF'} number securely. Administrators do not enter IDs manually.`}</p>
              </div>
            </div>
          </div>
          <Field id="staff-full-name" label="Full name" required maxLength="150" autoComplete="name" autoFocus={!user} value={form.fullName} onChange={(value) => change('fullName', value)} />
          <Field id="staff-email" label="Official email" type="email" required maxLength="150" autoComplete="email" value={form.email} onChange={(value) => change('email', value)} />
          <PhilippineMobileField id="staff-contact" value={form.contactNumber} onChange={(value) => change('contactNumber', value)} />

          {user && <div><p className="ga-label">System role</p><div className="mt-2 flex min-h-12 items-center gap-3 rounded-lg border border-line bg-slate-100 px-4 text-sm"><RoleIcon role={form.role} className="size-5 text-brand-blue" /><span className="font-bold text-ink">{roleLabel}</span><span className="ml-auto rounded-full border border-line bg-white px-2.5 py-1 text-xs font-bold text-muted-copy">Fixed</span></div><p className="mt-2 text-xs leading-5 text-muted-copy">Role is permanent because it determines the Staff ID and access scope.</p></div>}
          {isOfficeStaff(form.role) ? <div className="rounded-lg border border-line bg-slate-50 p-4 text-sm"><p className="font-bold text-ink">Assigned office</p><p className="mt-1 text-copy">{user?.office?.officeName}</p><p className="mt-2 text-muted-copy">Sign in with the generated Staff ID.</p></div> : form.role === 'DSWD_STAFF' ? <div className="rounded-lg border border-blue-200 bg-info-soft p-4 text-sm leading-6 text-copy"><strong className="text-ink">Sign-in method:</strong> DSWD Staff use the generated <span className="font-mono font-bold">DSWD-####</span> Staff ID. No username is created.</div> : <Field id="staff-username" label="Username" required minLength="4" maxLength="30" pattern="[a-zA-Z][a-zA-Z0-9._]{3,29}" autoComplete="username" value={form.username} onChange={(value) => change('username', value)} description="Optional sign-in alternative to the permanent BSTF Staff ID. Starts with a letter; lowercase letters, numbers, dots, and underscores only." />}
          {form.role === 'BARANGAY_FACILITATOR' && <div className="sm:col-span-2"><label htmlFor="staff-barangay" className="ga-label">Assigned barangay</label><select id="staff-barangay" required value={form.barangayId} onChange={(event) => change('barangayId', event.target.value)} className="ga-input mt-2"><option value="">Select an active barangay</option>{activeBarangays.map((barangay) => <option key={barangay.barangayId} value={barangay.barangayId}>{barangay.barangayName}, {barangay.city}</option>)}</select><p className="mt-2 text-xs leading-5 text-muted-copy">Facilitators can access beneficiary and distribution records only for this barangay.</p></div>}
          {!user && (
            <div className="sm:col-span-2">
              <GeneratedCredentialNotice />
            </div>
          )}
        </div>

        <div className="mt-7 flex flex-col-reverse gap-3 border-t border-line pt-5 sm:flex-row sm:justify-end">
          <button type="button" disabled={isSaving} onClick={() => dialogRef.current?.close()} className="ga-btn-secondary">Cancel</button>
          <button type="submit" disabled={isSaving} className="ga-btn-primary">{isSaving ? <LoadingLabel>{user ? 'Saving changes...' : 'Creating account...'}</LoadingLabel> : user ? 'Save account' : `Create ${roleLabel} account`}</button>
        </div>
      </form>
    </dialog>
  )
}

export function StaffAccountCreatedDialog({ account, onClose }) {
  const dialogRef = useRef(null)
  const acknowledgmentRef = useRef(null)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  const [credentialsRecorded, setCredentialsRecorded] = useState(false)
  const [closeWarning, setCloseWarning] = useState(false)
  const { temporaryPassword, user } = account
  const loginIdentifier = user.username ? `${user.employeeId} or ${user.username}` : user.employeeId

  useEffect(() => { dialogRef.current?.showModal() }, [])

  useEffect(() => {
    if (credentialsRecorded) return undefined
    const protectCredentials = (event) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', protectCredentials)
    return () => window.removeEventListener('beforeunload', protectCredentials)
  }, [credentialsRecorded])

  function requestClose() {
    if (!credentialsRecorded) {
      setCloseWarning(true)
      acknowledgmentRef.current?.focus()
      return
    }
    dialogRef.current?.close()
  }

  async function copyHandoff() {
    const handoff = [
      'GarantiyAid staff account',
      `Name: ${user.fullName}`,
      `Staff ID: ${user.employeeId}`,
      `Sign-in Staff ID${user.username ? ' or username' : ''}: ${loginIdentifier}`,
      `Temporary password: ${temporaryPassword}`,
      'Next: Sign in, create a private password, then set up an authenticator.',
    ].join('\n')

    try {
      await navigator.clipboard.writeText(handoff)
      setCopyStatus('Credentials copied. Share them privately, then clear your clipboard.')
    } catch {
      toast.error('Could not copy credentials. Record the Staff ID and temporary password manually.')
    }
  }

  return (
    <dialog ref={dialogRef} onCancel={(event) => { event.preventDefault(); requestClose() }} onClose={onClose} aria-labelledby="staff-created-title" aria-describedby="staff-created-description" className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100%-2rem))] overflow-y-auto rounded-xl border border-line bg-white p-0 text-ink shadow-lg backdrop:bg-slate-950/55">
      <div className="p-5 sm:p-7">
        <header className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 id="staff-created-title" className="text-xl font-bold">Account created</h2>
            <p id="staff-created-description" className="mt-2 text-sm leading-6 text-copy">Give these credentials privately to <strong>{user.fullName}</strong>. The temporary password is shown only here.</p>
          </div>
          <button type="button" onClick={requestClose} aria-label="Close account handoff" className="grid size-11 shrink-0 place-items-center rounded-lg border border-line text-xl text-copy hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-blue">×</button>
        </header>

        <dl className="mt-5 grid gap-3 border-y border-line py-4">
          <div><dt className="text-sm text-muted-copy">Staff ID{user.username ? ' or username' : ''}</dt><dd className="mt-1 break-words font-mono text-lg font-bold">{loginIdentifier}</dd></div>
          <div><dt className="text-sm text-muted-copy">Temporary password</dt><dd className="mt-1 flex min-w-0 items-center gap-2"><input readOnly aria-label="Temporary password" type={passwordVisible ? 'text' : 'password'} value={temporaryPassword} className="min-w-0 flex-1 rounded border-0 bg-slate-50 p-2 font-mono text-base font-bold focus-visible:outline-2 focus-visible:outline-brand-blue" /><button type="button" onClick={() => setPasswordVisible((visible) => !visible)} aria-pressed={passwordVisible} className="min-h-11 rounded-lg px-3 text-sm font-bold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue">{passwordVisible ? 'Hide' : 'Show'}</button></dd></div>
        </dl>
        <button type="button" onClick={copyHandoff} className="ga-btn-primary mt-4 w-full"><Icon name="copy" className="size-5" />Copy credentials</button>
        <p className="mt-2 text-xs leading-5 text-brand-green" role="status">{copyStatus}</p>

        <div className="mt-4">
          <SecurityEmailStatus delivery={account.emailDelivery} live />
          <p className="mt-2 text-xs leading-5 text-muted-copy">The email includes the Staff ID and setup steps, never the password. Check the staff member’s Email history for the final delivery status.</p>
        </div>
        <p className="mt-4 text-sm leading-6 text-copy"><strong>First sign-in:</strong> Set a new password, connect an authenticator app, and save the recovery codes.</p>
        <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-6 text-copy"><input ref={acknowledgmentRef} type="checkbox" checked={credentialsRecorded} onChange={(event) => { setCredentialsRecorded(event.target.checked); setCloseWarning(false) }} aria-describedby={closeWarning ? 'handoff-close-warning' : undefined} className="mt-1 size-5 shrink-0 accent-brand-blue" />I have recorded these credentials for the staff member.</label>
        {closeWarning && <p id="handoff-close-warning" role="alert" className="mt-2 text-sm text-brand-red">Record the credentials and confirm above before closing. The password cannot be shown again.</p>}
        <button type="button" onClick={requestClose} className="ga-btn-secondary mt-4 w-full">Done</button>
      </div>
    </dialog>
  )
}

function BarangayFormDialog({ barangay, cities, onClose, onSave }) {
  const dialogRef = useRef(null)
  const errorRef = useRef(null)
  const savingRef = useRef(false)
  const [form, setForm] = useState(() => barangay ? { barangayCode: barangay.barangayCode ?? '', barangayName: barangay.barangayName, city: barangay.city, province: barangay.province } : emptyBarangay)
  const [isSaving, setIsSaving] = useState(false)
  const [areaText, setAreaText] = useState(() => (barangay?.serviceAreas || []).join('\n'))
  const [formError, setFormError] = useState('')
  useEffect(() => {
    dialogRef.current?.showModal()
    dialogRef.current?.querySelector('#barangay-city')?.focus({ preventScroll: true })
  }, [])
  useEffect(() => { if (formError) errorRef.current?.focus() }, [formError])
  function change(field, value) { setForm((current) => ({ ...current, [field]: value })); setFormError('') }
  async function submit(event) {
    event.preventDefault()
    if (savingRef.current) return
    savingRef.current = true
    setIsSaving(true)
    setFormError('')
    try {
      await onSave({ ...form, serviceAreas: areaText.split(/\r?\n/).map(value => value.trim()).filter(Boolean) })
      dialogRef.current?.close()
    } catch (error) { setFormError(getAuthErrorMessage(error)) }
    finally { savingRef.current = false; setIsSaving(false) }
  }
  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => { if (isSaving) event.preventDefault() }}
      onClose={onClose}
      aria-labelledby="barangay-form-title"
      aria-describedby="barangay-form-description"
      className="m-auto max-h-[calc(100dvh-1rem)] w-[min(46rem,calc(100%-1rem))] overflow-hidden rounded-xl border border-line bg-white p-0 text-ink shadow-lg backdrop:bg-slate-950/55 sm:max-h-[calc(100dvh-2rem)] sm:w-[min(46rem,calc(100%-2rem))]"
    >
      <form onSubmit={submit} aria-busy={isSaving} className="flex max-h-[calc(100dvh-1rem)] flex-col sm:max-h-[calc(100dvh-2rem)]">
        <header className="shrink-0 border-b border-line px-4 py-4 sm:px-6 sm:py-5">
          <div className="flex items-start gap-3">
            <span aria-hidden="true" className="hidden size-11 shrink-0 place-items-center rounded-lg bg-info-soft text-brand-blue sm:grid">
              <RoleIcon role="BARANGAY_FACILITATOR" className="size-6" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-brand-blue">Service-area registry</p>
              <h2 id="barangay-form-title" className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{barangay ? 'Edit barangay record' : 'Register a barangay'}</h2>
            </div>
            <button type="button" disabled={isSaving} onClick={() => dialogRef.current?.close()} aria-label="Close barangay form" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg border border-line bg-white text-copy transition-colors hover:border-blue-200 hover:bg-info-soft hover:text-brand-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:cursor-not-allowed disabled:opacity-50">
              <Icon name="close" />
            </button>
          </div>
          <p id="barangay-form-description" className="mt-2 text-sm leading-5 text-muted-copy">Use the official location names from your local records.</p>
        </header>

        <div onFocusCapture={event => { if (event.target.matches('input, textarea')) event.target.scrollIntoView({ block: 'nearest' }) }} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain scroll-py-4 px-4 py-5 sm:px-6">
          <ol aria-label="Location hierarchy" className="flex items-center gap-2 rounded-lg border border-line bg-slate-50 px-3 py-3 text-xs font-semibold text-copy sm:gap-3 sm:text-sm">
            <li className="flex min-w-0 flex-1 items-center gap-2"><Icon name="office" className="size-5 shrink-0 text-muted-copy" /><span>City / municipality</span></li>
            <li className="flex min-w-0 flex-1 items-center gap-2"><Icon name="chevronRight" className="size-4 shrink-0 text-muted-copy" /><RoleIcon role="BARANGAY_FACILITATOR" className="hidden size-5 shrink-0 text-brand-blue sm:block" /><span>Barangay</span></li>
            <li className="flex min-w-0 flex-1 items-center gap-2"><Icon name="chevronRight" className="size-4 shrink-0 text-muted-copy" /><Icon name="location" className="hidden size-5 shrink-0 text-muted-copy sm:block" /><span>Sitio / Purok</span></li>
          </ol>
          {formError && <div ref={errorRef} tabIndex={-1} role="alert" className="rounded-lg border border-red-200 bg-danger-soft p-3 text-sm text-brand-red outline-none focus-visible:ring-2 focus-visible:ring-brand-red"><p className="flex items-center gap-2 font-bold"><Icon name="info" className="size-4 shrink-0" />Barangay could not be saved</p><p className="mt-1 leading-5">{formError}</p></div>}
          <p className="text-xs leading-5 text-muted-copy"><span className="font-bold text-brand-red">*</span> Required fields</p>

          <fieldset disabled={isSaving} className="min-w-0">
            <legend className="text-sm font-bold text-ink">Local-government jurisdiction</legend>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field id="barangay-city" label="City or municipality" list="barangay-cities" required autoFocus maxLength="100" placeholder="e.g. Cebu City" value={form.city} onChange={(value) => change('city', value)} />
              <Field id="barangay-province" label="Province" required maxLength="100" placeholder="e.g. Cebu" value={form.province} onChange={(value) => change('province', value)} />
            </div>
            <datalist id="barangay-cities">{cities.map(city => <option key={city} value={city} />)}</datalist>
          </fieldset>

          <fieldset disabled={isSaving} className="min-w-0 border-t border-line pt-4">
            <legend className="pr-3 text-sm font-bold text-ink">Barangay identity</legend>
            <div className="mt-1 grid gap-4 sm:grid-cols-[1.5fr_1fr]">
              <Field
                id="barangay-name"
                label="Official barangay name"
                required
                maxLength="100"
                placeholder="e.g. San Nicolas Proper"
                value={form.barangayName}
                onChange={(value) => change('barangayName', value)}
              />
              <Field
                id="barangay-code"
                label="Barangay code (optional)"
                description="Use the official code, if available."
                maxLength="20"
                placeholder="Enter barangay code"
                value={form.barangayCode}
                onChange={(value) => change('barangayCode', value)}
              />
            </div>
          </fieldset>

          <fieldset disabled={isSaving} className="min-w-0 border-t border-line pt-4">
            <legend className="pr-3 text-sm font-bold text-ink">Sitios / Puroks in this Barangay</legend>
            <label htmlFor="barangay-service-areas" className="ga-label mt-1">Confirmed Sitios / Puroks <span className="font-normal text-muted-copy">(optional)</span></label>
            <textarea id="barangay-service-areas" rows="3" value={areaText} onChange={event => { setAreaText(event.target.value); setFormError('') }} placeholder={'e.g. Sitio Grotto\nPurok 1'} className="ga-input mt-2 min-h-24 resize-y py-3 leading-6" aria-describedby="barangay-area-help" />
            <p id="barangay-area-help" className="mt-2 text-xs leading-5 text-muted-copy">One confirmed area per line. Keep “Sitio” or “Purok” in its name. Leave blank if no areas are confirmed yet.</p>
          </fieldset>
          <p className="flex items-start gap-2 text-xs leading-5 text-muted-copy"><Icon name="info" className="mt-0.5 size-4 shrink-0" /><span>Check the location names before saving. Staff assignments and service-area filters use this record.</span></p>
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-line bg-white px-4 py-4 sm:px-6">
          <button type="button" disabled={isSaving} onClick={() => dialogRef.current?.close()} className="ga-btn-secondary px-3 text-sm sm:px-5">Cancel</button>
          <button type="submit" disabled={isSaving} className="ga-btn-primary min-w-0 flex-1 px-3 text-sm sm:flex-none sm:px-5">
            {isSaving ? <LoadingLabel>{barangay ? 'Saving...' : 'Registering...'}</LoadingLabel> : <><Icon name={barangay ? 'check' : 'plus'} className="size-4 shrink-0" />{barangay ? 'Save changes' : 'Register barangay'}</>}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

function StaffSecurity({ user }) {
  const developer = isDeveloperStaffAccount(user)
  const label = user.archivedAt ? 'History preserved' : developer ? 'Developer mode' : user.totpEnabled ? 'Authenticator enabled' : 'Setup required'
  return <>
    <p className={`font-bold ${user.archivedAt || developer ? 'text-brand-blue' : user.totpEnabled ? 'text-brand-green' : 'text-brand-amber'}`}>{label}</p>
    {developer && !user.archivedAt && <p className="mt-1 text-xs text-muted-copy">Local development only</p>}
    <p className="mt-1 text-xs text-muted-copy">{user.archivedAt ? 'Archived' : 'Updated'} {dateFormatter.format(new Date(user.archivedAt || user.updatedAt))}</p>
  </>
}

function StaffActions({ isSelf, onEdit, onToggle, onEmailHistory, onRecover, user }) {
  if (user.archivedAt) return <div className="flex flex-wrap gap-2"><button type="button" onClick={() => onEmailHistory(user)} className="min-h-11 rounded-lg px-3 text-sm font-bold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue">Email history</button><button type="button" onClick={() => onToggle(user, 'restore')} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold text-brand-green hover:bg-success-soft focus-visible:outline-2 focus-visible:outline-brand-green"><Icon name="reset" />Restore account</button></div>
  const archivesHistory = user.removalMode === 'ARCHIVE'
  return <div className="flex flex-wrap gap-2"><button type="button" onClick={() => onEmailHistory(user)} className="min-h-11 rounded-lg px-3 text-sm font-bold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue">Email history</button><button type="button" onClick={() => onEdit(user)} className="min-h-11 rounded-lg px-3 text-sm font-bold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue">Edit</button>{user.isActive && user.totpEnabled && !isSelf && <button type="button" onClick={() => onRecover(user)} className="min-h-11 rounded-lg px-3 text-sm font-bold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue">Recover access</button>}<button type="button" disabled={isSelf} title={isSelf ? 'Another administrator must change your active status.' : user.isActive ? 'Block sign-in and revoke active sessions without deleting records.' : 'Restore sign-in access using the existing credentials.'} onClick={() => onToggle(user)} className={`min-h-11 rounded-lg px-3 text-sm font-bold focus-visible:outline-2 disabled:cursor-not-allowed disabled:text-slate-400 ${user.isActive ? 'text-brand-red hover:bg-danger-soft focus-visible:outline-brand-red' : 'text-brand-green hover:bg-success-soft focus-visible:outline-brand-green'}`}>{user.isActive ? 'Deactivate' : 'Reactivate'}</button>{!user.isActive && <button type="button" disabled={isSelf} title={archivesHistory ? 'Hide this account while preserving its linked official records.' : 'Permanently delete this unused account while retaining its audit entries.'} onClick={() => onToggle(user, true)} className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold focus-visible:outline-2 disabled:cursor-not-allowed disabled:text-slate-400 ${archivesHistory ? 'text-brand-blue hover:bg-info-soft focus-visible:outline-brand-blue' : 'text-brand-red hover:bg-danger-soft focus-visible:outline-brand-red'}`}>{archivesHistory && <Icon name="archive" />}{archivesHistory ? 'Move to archive' : 'Delete'}</button>}</div>
}

function BarangayActions({ barangay, onEdit, onToggle }) {
  return <div className="flex flex-wrap gap-2">
    {barangay.isActive && <button type="button" onClick={() => onEdit(barangay)} className="min-h-11 rounded-lg px-3 text-sm font-bold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue">Edit</button>}
    <button type="button" onClick={() => onToggle(barangay)} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-bold text-brand-blue hover:bg-info-soft focus-visible:outline-2 focus-visible:outline-brand-blue"><Icon name={barangay.isActive ? 'archive' : 'reset'} className="size-4" />{barangay.isActive ? 'Archive' : 'Restore barangay'}</button>
  </div>
}

function StaffBarangayAdministrationPage({ session, onLogout, onNavigate, onSessionExpired }) {
  const authorized = session.user.role === 'SYSTEM_ADMIN'
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).get('section') === 'barangays' ? 'barangays' : 'staff')
  const [staffDraft, setStaffDraft] = useState({ search: '', role: '', isActive: '', archived: 'false' })
  const [staffFilters, setStaffFilters] = useState(staffDraft)
  const [staffPage, setStaffPage] = useState(1)
  const [staffData, setStaffData] = useState(null)
  const [barangays, setBarangays] = useState([])
  const [barangaySearch, setBarangaySearch] = useState('')
  const [showArchivedBarangays, setShowArchivedBarangays] = useState(false)
  const [staffLoading, setStaffLoading] = useState(authorized)
  const [barangayLoading, setBarangayLoading] = useState(authorized)
  const [staffError, setStaffError] = useState('')
  const [barangayError, setBarangayError] = useState('')
  const [staffReload, setStaffReload] = useState(0)
  const [barangayReload, setBarangayReload] = useState(0)
  const [staffRolePickerOpen, setStaffRolePickerOpen] = useState(false)
  const [staffImportOpen, setStaffImportOpen] = useState(false)
  const [barangayImportOpen, setBarangayImportOpen] = useState(false)
  const [staffForm, setStaffForm] = useState(null)
  const [createdStaff, setCreatedStaff] = useState(null)
  const [emailHistoryUser, setEmailHistoryUser] = useState(null)
  const [barangayForm, setBarangayForm] = useState(null)
  const [confirmation, setConfirmation] = useState(null)
  const showingArchived = staffFilters.archived === 'true'
  const staffRegistryRef = useMotionEntry(showingArchived ? 'archived' : 'current')
  const staffRegistryHeadingRef = useRef(null)
  const archiveViewInitialized = useRef(false)
  const barangayRegistryHeadingRef = useRef(null)

  const reportError = useCallback((requestError) => {
    if (isSessionExpiredError(requestError)) return onSessionExpired()
    toast.error(getAuthErrorMessage(requestError))
  }, [onSessionExpired])

  useEffect(() => {
    if (!authorized) return undefined
    let active = true
    requestStaffUserList(session.accessToken, { page: staffPage, pageSize: 20, ...staffFilters })
      .then((result) => { if (active) { setStaffData(result); setStaffError('') } })
      .catch((error) => { if (active) { if (isSessionExpiredError(error)) return onSessionExpired(); setStaffError(getAuthErrorMessage(error)) } })
      .finally(() => { if (active) setStaffLoading(false) })
    return () => { active = false }
  }, [authorized, onSessionExpired, session.accessToken, staffFilters, staffPage, staffReload])

  useEffect(() => {
    if (!authorized) return undefined
    let active = true
    requestBarangayList(session.accessToken, { activeOnly: false })
      .then((items) => { if (active) { setBarangays(items); setBarangayError('') } })
      .catch((error) => { if (active) { if (isSessionExpiredError(error)) return onSessionExpired(); setBarangayError(getAuthErrorMessage(error)) } })
      .finally(() => { if (active) setBarangayLoading(false) })
    return () => { active = false }
  }, [authorized, barangayReload, onSessionExpired, session.accessToken])

  useEffect(() => {
    if (!archiveViewInitialized.current) {
      archiveViewInitialized.current = true
      return
    }
    staffRegistryHeadingRef.current?.focus({ preventScroll: true })
  }, [showingArchived])

  const activeBarangays = useMemo(() => barangays.filter((barangay) => barangay.isActive), [barangays])
  const visibleBarangays = useMemo(() => {
    const search = barangaySearch.trim().toLowerCase()
    return barangays.filter((barangay) => barangay.isActive === !showArchivedBarangays && (!search || [barangay.barangayCode, barangay.barangayName, barangay.city, barangay.province].some((value) => value?.toLowerCase().includes(search))))
  }, [barangaySearch, showArchivedBarangays, barangays])

  function applyStaffFilters(event) { event.preventDefault(); setStaffLoading(true); setStaffPage(1); setStaffFilters({ ...staffDraft, search: staffDraft.search.trim() }) }
  async function saveStaff(payload) {
    try {
      const isEditing = Boolean(staffForm.user)
      if (isEditing) {
        const { user: saved } = await updateStaffUser(session.accessToken, staffForm.user.userId, payload)
        toast.success('Staff account updated.', { description: `${saved.fullName} · ${STAFF_ROLE_LABELS[saved.role]}` })
      } else {
        setCreatedStaff(await createStaffUser(session.accessToken, payload))
      }
      setStaffForm(null); setStaffLoading(true); setStaffReload((value) => value + 1)
    } catch (error) { reportError(error); throw error }
  }
  async function saveBarangay(payload) {
    try {
      const saved = barangayForm.barangay ? await updateBarangay(session.accessToken, barangayForm.barangay.barangayId, payload) : await createBarangay(session.accessToken, payload)
      toast.success(barangayForm.barangay ? 'Barangay record updated.' : 'Barangay added.', { description: `${saved.barangayName}, ${saved.city}` })
      setBarangayForm(null); setBarangayLoading(true); setBarangayReload((value) => value + 1)
    } catch (error) { reportError(error); throw error }
  }
  async function confirmStatusChange(_reason, typedConfirmation) {
    const action = confirmation
    try {
      if (action.type === 'delete-staff') {
        const result = await removeStaffUser(session.accessToken, action.record.userId, typedConfirmation)
        toast.success(result.removalMode === 'ARCHIVE' ? 'Staff account archived; official history preserved.' : 'Unused staff account permanently deleted; audit entries retained.', { description: action.record.employeeId })
        setStaffLoading(true); setStaffPage(1); setStaffReload((value) => value + 1)
      } else if (action.type === 'restore-staff') {
        await restoreStaffUser(session.accessToken, action.record.userId)
        toast.success('Staff account restored to the inactive list.', { description: `${action.record.employeeId} must be reactivated before sign-in.` })
        setStaffLoading(true); setStaffPage(1); setStaffReload((value) => value + 1)
      } else if (action.type === 'staff') {
        const result = await updateStaffUser(session.accessToken, action.record.userId, { isActive: !action.record.isActive })
        toast.success(action.record.isActive ? 'Staff account deactivated and sessions revoked.' : 'Staff account reactivated.', {
          description: emailDeliveryFeedback(result.emailDelivery),
        })
        setStaffLoading(true); setStaffReload((value) => value + 1)
      } else {
        const saved = await updateBarangay(session.accessToken, action.record.barangayId, { isActive: !action.record.isActive })
        setBarangays(current => current.map(item => item.barangayId === saved.barangayId ? saved : item))
        toast.success(action.record.isActive ? 'Barangay archived; linked records preserved.' : 'Barangay restored to active service areas.')
        setBarangayLoading(true); setBarangayReload((value) => value + 1)
      }
      setConfirmation(null)
    } catch (error) {
      setConfirmation(current => current ? { ...current, error: getAuthErrorMessage(error) } : current)
      reportError(error); throw error
    }
  }
  function toggleStaff(user, action) {
    if (action === 'restore') return restoreStaff(user)
    if (action) return removeStaff(user)
    setConfirmation({ type: 'staff', record: user, title: `${user.isActive ? 'Deactivate' : 'Reactivate'} ${user.fullName}?`, description: user.isActive ? 'The account will be unable to sign in and every active session will be revoked. Historical activity remains in the audit log.' : 'The staff member will be allowed to sign in again using their existing credentials.', actionLabel: user.isActive ? 'Deactivate account' : 'Reactivate account', destructive: user.isActive })
  }
  function removeStaff(user) {
    const archivesHistory = user.removalMode === 'ARCHIVE'
    setConfirmation({ type: 'delete-staff', record: user, title: archivesHistory ? `Move ${user.fullName} to the archive?` : `Permanently delete ${user.fullName}?`, description: archivesHistory ? 'The account will move to Archived accounts and remain unable to sign in. Linked government and audit records will be preserved.' : 'This unused account will be permanently deleted. Existing audit entries will remain with a preserved Staff ID snapshot.', actionLabel: archivesHistory ? 'Move to archive' : 'Delete account permanently', confirmationText: `${archivesHistory ? 'ARCHIVE' : 'DELETE'} ${user.employeeId}`, destructive: !archivesHistory })
  }
  function restoreStaff(user) {
    setConfirmation({ type: 'restore-staff', record: user, title: `Restore ${user.fullName}?`, description: 'The account will return to the inactive staff list. It will remain unable to sign in until an administrator reactivates it.', actionLabel: 'Restore account' })
  }
  function changeStaffArchiveView(archived) {
    const nextFilters = { ...staffFilters, archived: archived ? 'true' : 'false', isActive: '' }
    setStaffDraft(nextFilters); setStaffFilters(nextFilters); setStaffPage(1); setStaffLoading(true)
  }
  function toggleBarangay(barangay) {
    setConfirmation({ type: 'barangay', record: barangay, title: `${barangay.isActive ? 'Archive' : 'Restore'} ${barangay.barangayName}?`, description: barangay.isActive ? 'Move this barangay to Archived barangays and stop new staff assignments, beneficiary registrations, and distribution events. Linked beneficiary records, receipts, and audit history are retained. Reassign or deactivate active facilitators and close or cancel unfinished events first.' : 'Return this barangay to active service areas. New assignments and events will be allowed again. Staff accounts keep their existing status.', actionLabel: barangay.isActive ? 'Archive barangay' : 'Restore barangay' })
  }
  function changeBarangayArchiveView() {
    setShowArchivedBarangays(current => !current)
    setBarangaySearch('')
    requestAnimationFrame(() => barangayRegistryHeadingRef.current?.focus({ preventScroll: true }))
  }

  const staffRows = staffData?.users ?? []
  const activeBarangayCount = barangays.filter((barangay) => barangay.isActive).length
  if (!authorized) return <DashboardShell breadcrumbs={['Operations', 'Administration']} currentPath="/admin/administration" onLogout={onLogout} onNavigate={onNavigate} pageTitle="Staff & barangays" user={session.user}><section className="ga-card mx-auto max-w-md p-8 text-center" role="alert"><h1 className="text-2xl font-extrabold">Administrator access required</h1><p className="mt-3 text-muted-copy">Only System Administrators can manage staff accounts and barangay service areas.</p><button type="button" onClick={() => onNavigate('/dashboard')} className="ga-btn-primary mt-6">Return to dashboard</button></section></DashboardShell>

  return <DashboardShell breadcrumbs={['Operations', 'Administration', view === 'staff' ? 'Staff accounts' : 'Barangays']} currentPath="/admin/administration" onLogout={onLogout} onNavigate={onNavigate} pageTitle="Staff & barangays" user={session.user}>
    <header className="ga-page-header ga-page-header-with-actions border-b border-line pb-6">
      <div className="ga-page-heading"><p className="ga-eyebrow">Administration</p><h1 className="ga-page-title">Staff and barangays</h1><p className="ga-page-copy">Manage staff access, account status, and barangay assignments.</p></div>
      <div className="ga-page-actions">
        {view === 'staff' && <button type="button" onClick={() => changeStaffArchiveView(!showingArchived)} className="ga-btn-secondary"><Icon name={showingArchived ? 'arrowLeft' : 'archive'} />{showingArchived ? 'Back to current accounts' : 'Archived accounts'}</button>}
        {view === 'barangays' && <button type="button" onClick={changeBarangayArchiveView} className="ga-btn-secondary"><Icon name={showArchivedBarangays ? 'arrowLeft' : 'archive'} />{showArchivedBarangays ? 'Back to current barangays' : 'Archived barangays'}</button>}
        {view === 'staff' && !showingArchived && <button type="button" onClick={() => setStaffImportOpen(true)} className="ga-btn-secondary">Import staff</button>}
        {view === 'barangays' && !showArchivedBarangays && <button type="button" onClick={() => setBarangayImportOpen(true)} className="ga-btn-secondary">Import barangays</button>}
        {(view === 'staff' || !showArchivedBarangays) && <button type="button" onClick={() => view === 'staff' ? setStaffRolePickerOpen(true) : setBarangayForm({ barangay: null })} className="ga-btn-primary">{view === 'staff' ? 'Create staff account' : 'Add barangay'}</button>}
      </div>
    </header>
    <details className="ga-admin-guide mt-4">
      <summary>How to set up a barangay and facilitator account</summary>
      <ol className="grid md:grid-cols-3">
        {[
          ['administration', 'Add the barangay', 'Record the official name, city or municipality, and province.'],
          ['people', 'Create the staff account', 'Choose Barangay Facilitator and enter verified staff information.'],
          ['check', 'Assign and activate', 'Link the facilitator to the barangay and issue the one-time credentials.'],
        ].map(([icon, title, description], index) => <li key={title} className="border-b border-line p-5 last:border-b-0 md:border-b-0 md:border-r md:last:border-r-0"><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-lg bg-info-soft text-brand-blue"><Icon name={icon} className="size-4" strokeWidth={2.2} /></span><span className="text-xs font-bold tabular-nums text-muted-copy">STEP {index + 1}</span></div><h3 className="mt-4 font-bold text-ink">{title}</h3><p className="mt-1 text-sm leading-6 text-muted-copy">{description}</p></li>)}
      </ol>
      <p className="border-t border-line bg-slate-50 px-5 py-3 text-xs leading-5 text-muted-copy">Account, role, assignment, status, and barangay changes are recorded in the audit log.</p>
    </details>
    <div className="mt-5 inline-flex w-full rounded-xl border border-line bg-white p-1 shadow-sm sm:w-auto" role="group" aria-label="Administration section"><button type="button" aria-pressed={view === 'staff'} onClick={() => setView('staff')} className={`min-h-11 flex-1 rounded-lg px-5 text-sm font-bold transition-colors sm:flex-none ${view === 'staff' ? 'bg-brand-navy text-white' : 'text-copy hover:bg-slate-50'}`}>Staff accounts <span className="ml-1 opacity-75">{staffData?.pagination.total ?? '—'}</span></button><button type="button" aria-pressed={view === 'barangays'} onClick={() => setView('barangays')} className={`min-h-11 flex-1 rounded-lg px-5 text-sm font-bold transition-colors sm:flex-none ${view === 'barangays' ? 'bg-brand-navy text-white' : 'text-copy hover:bg-slate-50'}`}>Barangays <span className="ml-1 opacity-75">{barangays.length}</span></button></div>

    {view === 'staff' ? <section ref={staffRegistryRef} className="mt-4" aria-labelledby="staff-registry-heading">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 ref={staffRegistryHeadingRef} tabIndex={-1} id="staff-registry-heading" className="text-base font-semibold text-ink outline-none">{showingArchived ? 'Archived accounts' : 'Current staff accounts'} <span className="ml-2 font-normal text-muted-copy">Records: {staffData?.pagination.total ?? '—'}</span></h2><a href="/admin/staff-security" onClick={(event) => { event.preventDefault(); onNavigate('/admin/staff-security') }} className="ga-admin-link">Authenticator recovery</a></div>
      <details className="mt-1 text-sm text-copy"><summary className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">Account status and archive rules</summary><p className="max-w-3xl pb-3 leading-6">{showingArchived ? 'Restore returns an archived account to the inactive list. Reactivate it separately before the staff member can sign in.' : 'Deactivation stops sign-in and can be reversed. Archive inactive accounts with official history to preserve their records. Only eligible unused or audit-only accounts can be permanently deleted.'}</p></details>
      <form onSubmit={applyStaffFilters} className={`ga-card mt-4 grid gap-3 p-4 sm:grid-cols-2 ${showingArchived ? 'xl:grid-cols-[minmax(0,1fr)_14rem_auto]' : 'xl:grid-cols-[minmax(0,1fr)_14rem_11rem_auto]'}`} aria-label={`${showingArchived ? 'Archived' : 'Current'} staff account filters`}><div><label htmlFor="staff-search" className="sr-only">Search staff accounts</label><input id="staff-search" value={staffDraft.search} onChange={(event) => setStaffDraft((current) => ({ ...current, search: event.target.value }))} placeholder="Search name, Staff ID, username, or email" className="ga-input" /></div><div><label htmlFor="staff-filter-role" className="sr-only">Staff role</label><select id="staff-filter-role" value={staffDraft.role} onChange={(event) => setStaffDraft((current) => ({ ...current, role: event.target.value }))} className="ga-input">{roles.map((role) => <option key={role || 'ALL'} value={role}>{role ? STAFF_ROLE_LABELS[role] : 'All roles'}</option>)}</select></div>{!showingArchived && <div><label htmlFor="staff-filter-status" className="sr-only">Account status</label><select id="staff-filter-status" value={staffDraft.isActive} onChange={(event) => setStaffDraft((current) => ({ ...current, isActive: event.target.value }))} className="ga-input"><option value="">All statuses</option><option value="true">Active</option><option value="false">Inactive</option></select></div>}<button type="submit" className="ga-btn-primary">Apply filters</button></form>
      <div className="ga-card mt-4 overflow-hidden">
        {staffLoading ? <LoadingRows label="Loading staff accounts" /> : staffError ? <div className="p-6" role="alert"><h2 className="font-extrabold">Staff accounts could not be loaded</h2><p className="mt-2 text-sm text-muted-copy">{staffError}</p><button type="button" onClick={() => { setStaffLoading(true); setStaffReload((value) => value + 1) }} className="ga-btn-primary mt-4">Try again</button></div> : staffRows.length === 0 ? <div className="p-10 text-center"><span className="mx-auto grid size-12 place-items-center rounded-full bg-info-soft font-black text-brand-blue">0</span><h2 className="mt-4 font-extrabold">{staffFilters.archived === 'true' ? 'No archived accounts' : 'No staff accounts found'}</h2><p className="mt-2 text-sm text-muted-copy">{staffFilters.archived === 'true' ? 'Archived staff accounts will appear here and can be restored.' : 'Adjust the filters or create the first account in this scope.'}</p></div> : <>
          <div className="hidden overflow-x-auto lg:block"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-copy"><tr><th className="px-5 py-3">Staff member</th><th className="px-5 py-3">Role and scope</th><th className="px-5 py-3">Security</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead><tbody className="divide-y divide-line">{staffRows.map((user) => <tr key={user.userId} className="hover:bg-slate-50"><td className="px-5 py-4"><div className="flex items-center gap-3"><span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-navy text-xs font-bold text-white">{initials(user.fullName)}</span><div className="min-w-0"><p className="font-bold text-ink">{user.fullName}</p><p className="mt-1 text-xs text-muted-copy">{user.employeeId} · {user.username || 'Staff ID login'}</p><p className="mt-1 text-xs text-muted-copy">{user.email}</p></div></div></td><td className="px-5 py-4"><p className="font-bold">{STAFF_ROLE_LABELS[user.role]}</p><p className="mt-1 text-xs text-muted-copy">{staffBarangayScope(user)}</p></td><td className="px-5 py-4"><StaffSecurity user={user} /></td><td className="px-5 py-4"><StatusBadge active={user.isActive} archivedAt={user.archivedAt} /></td><td className="px-5 py-4"><div className="flex justify-end"><StaffActions user={user} isSelf={user.userId === session.user.userId} onEdit={(record) => setStaffForm({ user: record })} onToggle={toggleStaff} onEmailHistory={setEmailHistoryUser} onRecover={(record) => onNavigate('/admin/staff-security?staff=' + encodeURIComponent(record.userId))} /></div></td></tr>)}</tbody></table></div>
          <div className="divide-y divide-line lg:hidden">{staffRows.map((user) => <article key={user.userId} className="p-5"><div className="flex items-start gap-3"><span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-navy text-xs font-bold text-white">{initials(user.fullName)}</span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-start justify-between gap-2"><h2 className="font-extrabold">{user.fullName}</h2><StatusBadge active={user.isActive} archivedAt={user.archivedAt} /></div><p className="mt-1 text-sm text-muted-copy">{user.employeeId} · {STAFF_ROLE_LABELS[user.role]}</p><p className="mt-2 text-sm font-semibold text-copy">{staffBarangayScope(user)}</p><div className="mt-2 text-sm"><StaffSecurity user={user} /></div></div></div><div className="mt-4 border-t border-line pt-3"><StaffActions user={user} isSelf={user.userId === session.user.userId} onEdit={(record) => setStaffForm({ user: record })} onToggle={toggleStaff} onEmailHistory={setEmailHistoryUser} onRecover={(record) => onNavigate('/admin/staff-security?staff=' + encodeURIComponent(record.userId))} /></div></article>)}</div>
          {staffData.pagination.totalPages > 1 && <div className="flex flex-col gap-3 border-t border-line px-5 py-4 text-sm sm:flex-row sm:items-center sm:justify-between"><span>Page {staffPage} of {staffData.pagination.totalPages}</span><div className="flex gap-2"><button type="button" disabled={staffPage === 1} onClick={() => { setStaffLoading(true); setStaffPage((value) => value - 1) }} className="ga-btn-secondary min-h-11 px-4 text-sm">Previous</button><button type="button" disabled={staffPage === staffData.pagination.totalPages} onClick={() => { setStaffLoading(true); setStaffPage((value) => value + 1) }} className="ga-btn-secondary min-h-11 px-4 text-sm">Next</button></div></div>}
        </>}
      </div>
    </section> : <section className="mt-5" aria-labelledby="barangay-registry-heading">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="ga-card-flat p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted-copy">Registered barangays</p><p className="mt-1 text-2xl font-extrabold tabular-nums">{barangays.length}</p></div>
        <div className="ga-card-flat p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted-copy">Active service areas</p><p className="mt-1 text-2xl font-extrabold tabular-nums text-brand-green">{activeBarangayCount}</p></div>
        <div className="ga-card-flat p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted-copy">Archived barangays</p><p className="mt-1 text-2xl font-extrabold tabular-nums">{barangays.length - activeBarangayCount}</p></div>
      </div>
      <h2 ref={barangayRegistryHeadingRef} id="barangay-registry-heading" tabIndex={-1} className="mt-6 text-base font-semibold text-ink outline-none">{showArchivedBarangays ? 'Archived barangays' : 'Current barangays'} <span className="ml-2 font-normal text-muted-copy">Records: {visibleBarangays.length}</span></h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-copy">{showArchivedBarangays ? 'Archived barangays are inactive service areas. Their linked records and audit history remain available. Restore a barangay when it is needed again.' : 'Archive barangays no longer in use. Resolve active facilitator assignments and unfinished distributions first. Existing beneficiary records and receipts are retained.'}</p>
      <div className="ga-card mt-4 p-4" aria-label="Barangay filters"><label htmlFor="barangay-search" className="sr-only">Search barangays</label><input id="barangay-search" value={barangaySearch} onChange={(event) => setBarangaySearch(event.target.value)} placeholder="Search name, code, city, or province" className="ga-input" /></div>
      <div className="ga-card mt-4 overflow-hidden">
        {barangayLoading ? <LoadingRows label="Loading barangays" /> : barangayError ? <div className="p-6" role="alert"><h2 className="font-extrabold">Barangays could not be loaded</h2><p className="mt-2 text-sm text-muted-copy">{barangayError}</p><button type="button" onClick={() => { setBarangayLoading(true); setBarangayReload((value) => value + 1) }} className="ga-btn-primary mt-4">Try again</button></div> : visibleBarangays.length === 0 ? <div className="p-8 text-center"><h3 className="font-extrabold">{showArchivedBarangays ? 'No archived barangays found' : 'No current barangays found'}</h3><p className="mt-2 text-sm text-muted-copy">{barangaySearch ? 'Try another name, code, city, or province.' : showArchivedBarangays ? 'Archived service areas will appear here and can be restored.' : 'Add a barangay or restore an archived service area.'}</p></div> : <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-muted-copy"><tr><th className="px-5 py-3">Barangay</th><th className="px-5 py-3">Jurisdiction</th><th className="px-5 py-3">Sitios / Puroks</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead>
              <tbody className="divide-y divide-line">{visibleBarangays.map(barangay => <tr key={barangay.barangayId} className="hover:bg-slate-50">
                <td className="px-5 py-4"><p className="font-bold">{barangay.barangayName}</p><p className="mt-1 text-xs text-muted-copy">{barangay.barangayCode || 'No barangay code recorded'}</p></td>
                <td className="px-5 py-4"><p>{barangay.city}</p><p className="mt-1 text-xs text-muted-copy">{barangay.province}</p></td>
                <td className="max-w-64 px-5 py-4"><p className="text-sm">{barangay.serviceAreas?.length ? barangay.serviceAreas.join(', ') : 'Not listed'}</p></td><td className="px-5 py-4"><StatusBadge active={barangay.isActive} archived={!barangay.isActive} /></td>
                <td className="px-5 py-4"><div className="flex justify-end"><BarangayActions barangay={barangay} onEdit={record => setBarangayForm({ barangay: record })} onToggle={toggleBarangay} /></div></td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="divide-y divide-line md:hidden">{visibleBarangays.map(barangay => <article key={barangay.barangayId} className="p-5">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="break-words font-extrabold">{barangay.barangayName}</h3><p className="mt-1 break-words text-sm text-muted-copy">{barangay.barangayCode || 'No code'} · {barangay.city}, {barangay.province}</p></div><StatusBadge active={barangay.isActive} archived={!barangay.isActive} /></div>
            <p className="mt-3 text-sm text-copy">Sitios / Puroks: {barangay.serviceAreas?.join(', ') || 'Not listed'}</p><div className="mt-4 border-t border-line pt-3"><BarangayActions barangay={barangay} onEdit={record => setBarangayForm({ barangay: record })} onToggle={toggleBarangay} /></div>
          </article>)}</div>
        </>}
      </div>
    </section>}
    {barangayImportOpen && <BarangayImportDialog accessToken={session.accessToken} onClose={() => setBarangayImportOpen(false)} onImported={() => { setBarangayLoading(true); setBarangayReload(value => value + 1) }} onSessionExpired={onSessionExpired} />}
    {staffImportOpen && <StaffImportDialog accessToken={session.accessToken} barangays={activeBarangays} onClose={() => setStaffImportOpen(false)} onImported={() => { setStaffLoading(true); setStaffReload(value => value + 1) }} onSessionExpired={onSessionExpired} />}
    {staffRolePickerOpen && <StaffRoleDialog onClose={() => setStaffRolePickerOpen(false)} onSelect={(role) => { setStaffRolePickerOpen(false); setStaffForm({ user: null, role }) }} />}
    {staffForm && <StaffFormDialog activeBarangays={activeBarangays} currentUserId={session.user.userId} initialRole={staffForm.role} user={staffForm.user} onBack={staffForm.user ? undefined : () => { setStaffForm(null); setStaffRolePickerOpen(true) }} onClose={() => setStaffForm(null)} onSave={saveStaff} />}
    {emailHistoryUser && <StaffEmailHistoryDialog key={emailHistoryUser.userId} user={emailHistoryUser} accessToken={session.accessToken} onClose={() => setEmailHistoryUser(null)} onSessionExpired={onSessionExpired} />}
    {createdStaff && <StaffAccountCreatedDialog account={createdStaff} onClose={() => setCreatedStaff(null)} />}
    {barangayForm && <BarangayFormDialog barangay={barangayForm.barangay} cities={[...new Set(barangays.map(item => item.city))].sort()} onClose={() => setBarangayForm(null)} onSave={saveBarangay} />}
    <ConfirmationDialog open={Boolean(confirmation)} title={confirmation?.title} description={confirmation?.description} actionLabel={confirmation?.actionLabel} confirmationText={confirmation?.confirmationText} destructive={confirmation?.destructive} error={confirmation?.error} onCancel={() => setConfirmation(null)} onConfirm={confirmStatusChange} />
  </DashboardShell>
}

export default StaffBarangayAdministrationPage
