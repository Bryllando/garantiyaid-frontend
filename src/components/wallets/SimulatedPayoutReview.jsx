import { useEffect, useState } from 'react'
import { cancelLegacyPayout, getAuthErrorMessage, isSessionExpiredError, requestSimulatedPayouts } from '../../auth/staffAuth.js'
import { ConfirmationDialog } from '../ui/confirmation-dialog.jsx'
import { Icon } from '../ui/icon.jsx'
import { SkeletonRows } from '../ui/skeleton.jsx'

const money = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' })
const statuses = {
  PENDING: ['Reservation held', 'bg-warning-soft text-brand-amber'],
  FAILED: ['Failed / reservation held', 'bg-danger-soft text-brand-red'],
  REVERSED: ['Cancelled', 'bg-slate-100 text-copy'],
  COMPLETED: ['Completed (simulated)', 'bg-success-soft text-brand-green'],
}

const name = (beneficiary) => [beneficiary.firstName, beneficiary.middleName, beneficiary.lastName].filter(Boolean).join(' ')

export default function SimulatedPayoutReview({ distributionId, token, canApprove, onChange, onSessionExpired, onReceipt, loadingReceiptId }) {
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [result, setResult] = useState(null)
  const [selected, setSelected] = useState(null)
  const [message, setMessage] = useState('')
  const [approvalError, setApprovalError] = useState('')
  const queryKey = `${page}:${status}:${reload}`
  const current = result?.key === queryKey ? result : null

  useEffect(() => {
    let active = true
    requestSimulatedPayouts(token, { distributionId, page, status }).then(data => {
      if (active) setResult({ key: queryKey, data })
    }).catch(error => {
      if (!active) return
      if (isSessionExpiredError(error)) return onSessionExpired()
      setResult({ key: queryKey, error: getAuthErrorMessage(error) })
    })
    return () => { active = false }
  }, [distributionId, token, page, status, queryKey, onSessionExpired])

  async function confirm(reason) {
    setApprovalError('')
    try {
      const payout = await cancelLegacyPayout(token, selected.claimId, reason)
      setSelected(null)
      setMessage(`Reservation released. Reference ${payout.referenceNo}.`)
      setReload(value => value + 1)
      onChange()
    } catch (error) {
      if (isSessionExpiredError(error)) return onSessionExpired()
      setApprovalError(getAuthErrorMessage(error))
      throw error
    }
  }

  return (
    <section className="ga-card mt-5 overflow-hidden" aria-labelledby="payout-review-heading">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line bg-slate-50 p-5">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-info-soft text-brand-blue"><Icon name="ledger" /></span>
          <div><h2 id="payout-review-heading" className="scroll-mt-40 text-xl font-bold text-ink">Historical GCash payouts</h2><p className="mt-1 text-sm text-copy">Review completed receipts and outstanding reservations. DSWD can cancel a reservation after checking the original credit. To reassign the aid for cash pickup, reverse that prior credit in Transactions before staff allocate it again.</p></div>
        </div>
        <span className="rounded-md bg-info-soft px-3 py-1.5 text-xs font-semibold text-brand-blue">Simulation · No real funds transferred</span>
      </header>
      <div className="flex flex-wrap items-end gap-3 border-b border-line px-5 py-4">
        <label className="min-w-0 flex-1 text-sm font-semibold text-ink sm:max-w-60">Payout status
          <select className="ga-input mt-1.5" value={status} onChange={event => { setStatus(event.target.value); setPage(1) }}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <button type="button" className="ga-btn-secondary" onClick={() => setReload(value => value + 1)}><Icon name="reset" className="size-4" />Refresh payouts</button>
      </div>
      {message && <p role="status" className="mx-5 mt-4 break-words rounded-lg bg-info-soft p-3 text-sm text-ink">{message}</p>}
      {!current ? <SkeletonRows label="Loading payout requests" className="p-5" rows={2} /> : current.error
        ? <p role="alert" className="p-5 text-sm text-brand-red">{current.error}</p>
        : current.data.payouts.length === 0
          ? <p className="p-5 text-sm text-copy">{status ? 'No payouts match this status.' : 'No historical payouts for this distribution.'}</p>
          : <ul className="grid gap-3 p-4 sm:p-5 lg:grid-cols-2">{current.data.payouts.map(payout => {
            const [label, tone] = statuses[payout.status]
            return <li key={payout.claimId} className="flex min-w-0 flex-col gap-3 rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><p className="break-words font-semibold text-ink">{name(payout.beneficiary)}</p><p className="mt-1 text-sm text-copy">{payout.distribution.program.programName}</p></div>
                <span className={`rounded-md px-2 py-1 text-xs font-semibold ${tone}`}>{label}</span>
              </div>
              <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3"><div><dt className="text-xs text-copy">Approved amount</dt><dd className="font-bold tabular-nums text-ink">{money.format(payout.amount)}</dd></div><div><dt className="text-xs text-copy">GCash destination</dt><dd className="text-sm font-medium text-ink">{payout.maskedDestination}</dd></div></dl>
              <p className="break-all text-xs text-muted-copy">{payout.referenceNo}</p>
              {payout.receipt ? <button type="button" disabled={Boolean(loadingReceiptId)} className="ga-btn-secondary mt-auto self-start" onClick={() => onReceipt(payout.receipt)}>View payout receipt</button>
                : canApprove && ['PENDING', 'FAILED'].includes(payout.status) && <button type="button" className="ga-btn-primary mt-auto self-start" onClick={() => { setApprovalError(''); setSelected(payout) }}>Review reservation</button>}
            </li>
          })}</ul>}
      {current?.data && (page > 1 || page < current.data.totalPages) && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3 text-sm"><span>Page {page} of {current.data.totalPages}</span><div className="flex gap-2"><button type="button" className="ga-btn-secondary" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" className="ga-btn-secondary" disabled={page >= current.data.totalPages} onClick={() => setPage(value => value + 1)}>Next</button></div></div>}
      <ConfirmationDialog open={Boolean(selected)} title="Cancel this historical reservation?" actionLabel="Cancel reservation" reasonLabel="Reason for releasing the reservation" reasonMaxLength={500} destructive
        description={selected ? `${name(selected.beneficiary)} · ${money.format(selected.amount)} · GCash ${selected.maskedDestination}` : ''}
        error={approvalError} onCancel={() => setSelected(null)} onConfirm={confirm}>
        <p className="mt-3 rounded-md bg-info-soft p-3 text-sm text-copy">Simulation · No real funds transferred</p>
      </ConfirmationDialog>
    </section>
  )
}
