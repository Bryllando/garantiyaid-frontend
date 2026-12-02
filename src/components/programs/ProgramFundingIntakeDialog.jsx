import { useEffect, useRef, useState } from 'react'
import { getAuthErrorMessage } from '../../auth/staffAuth.js'
import { LoadingLabel } from '../ui/spinner.jsx'

export default function ProgramFundingIntakeDialog({ program, funding, onSave, onClose }) {
  const dialog = useRef(null)
  const sending = useRef(false)
  const previous = useRef(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const reopening = !funding && program.status === 'CANCELLED'
  const label = funding ? 'Record additional funding' : reopening ? 'Reopen program' : program.acceptingApplications ? 'Edit application period' : 'Resume applications'

  useEffect(() => { dialog.current.showModal() }, [])

  async function submit(event) {
    event.preventDefault()
    if (sending.current) return
    const form = new FormData(event.currentTarget)
    const fields = Object.fromEntries(form)
    if (funding) {
      fields.reference = fields.reference.trim()
      if (fields.reference.length < 5) { setError('Enter at least five characters for the funding reference or reason.'); return }
      const signature = JSON.stringify(fields)
      if (previous.current?.signature !== signature) previous.current = { signature, id: crypto.randomUUID() }
      fields.requestId = previous.current.id
    }
    sending.current = true
    setSaving(true)
    setError('')
    try {
      await onSave(fields)
    } catch (failure) {
      setError(getAuthErrorMessage(failure))
    } finally {
      sending.current = false
      setSaving(false)
    }
  }

  return <dialog ref={dialog} onClose={onClose} onCancel={event => { if (saving) event.preventDefault() }} aria-labelledby="program-operation-title" className="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100%-2rem))] overflow-y-auto rounded-xl border border-line bg-white text-ink shadow-lg backdrop:bg-slate-950/55">
    <form className="p-5 sm:p-6" onSubmit={submit}>
      <h2 id="program-operation-title" className="text-xl font-extrabold">{label}</h2>
      <p className="mt-1 break-words text-sm text-copy">{program.programName}</p>
      <fieldset disabled={saving} className="mt-5 space-y-4">
        {funding ? <>
          <div><label htmlFor="program-top-up" className="ga-label">Approved funding amount (PHP)</label><input id="program-top-up" name="amount" type="number" min="0.01" max="999999999999.99" step="0.01" required autoFocus className="ga-input mt-2" /></div>
          <div><label htmlFor="program-funding-reference" className="ga-label">Funding reference or reason</label><textarea id="program-funding-reference" name="reference" className="ga-input mt-2 resize-y" required minLength={5} maxLength={500} rows={3} /></div>
          <p className="text-sm text-copy">The additional amount becomes available for new allocations.</p>
        </> : <>
          <div><label htmlFor="program-intake-start" className="ga-label">Applications open</label><input id="program-intake-start" name="applicationStartDate" type="date" defaultValue={program.applicationStartDate?.slice(0, 10) ?? ''} autoFocus className="ga-input mt-2" /></div>
          <div><label htmlFor="program-intake-end" className="ga-label">Applications close</label><input id="program-intake-end" name="applicationEndDate" type="date" defaultValue={program.applicationEndDate?.slice(0, 10) ?? ''} className="ga-input mt-2" /></div>
          <p className="text-sm text-copy">Dates follow Philippine time. Blank dates mean no limit for that date.</p>
          {reopening && <div><label htmlFor="program-reopen-reason" className="ga-label">Reason for reopening</label><textarea id="program-reopen-reason" name="reason" className="ga-input mt-2 resize-y" required minLength={5} maxLength={500} rows={3} /></div>}
        </>}
      </fieldset>
      {error && <p role="alert" className="mt-4 rounded-lg bg-danger-soft p-3 text-sm text-brand-red">{error}</p>}
      <div className="mt-5 flex flex-col-reverse justify-end gap-3 sm:flex-row">
        <button type="button" className="ga-btn-secondary" disabled={saving} onClick={() => dialog.current.close()}>Cancel</button>
        <button type="submit" disabled={saving} className="ga-btn-primary">{saving ? <LoadingLabel>Saving…</LoadingLabel> : label}</button>
      </div>
    </form>
  </dialog>
}
