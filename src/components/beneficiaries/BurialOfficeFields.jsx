import { useEffect, useId, useState } from 'react'
import { getAuthErrorMessage, isSessionExpiredError, requestBurialOfficeOptions } from '../../auth/staffAuth.js'
import { burialLocationLabel, burialOfficeFields } from '../../utils/burialOffice.js'
import { Icon } from '../ui/icon.jsx'

export default function BurialOfficeFields({ token, values, onChange, onSessionExpired }) {
  const id = useId()
  const [read, setRead] = useState(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    requestBurialOfficeOptions(token).then(data => {
      if (active) setRead({ data })
    }).catch(error => {
      if (!active) return
      if (isSessionExpiredError(error)) onSessionExpired()
      else setRead({ error: getAuthErrorMessage(error) })
    })
    return () => { active = false }
  }, [onSessionExpired, retry, token])

  const offices = read?.data?.offices ?? []
  const locations = read?.data?.locations ?? []
  return <fieldset className="min-w-0 space-y-4">
    <legend className="mb-3 flex items-center gap-2 text-base font-semibold text-ink">
      <Icon name="office" className="size-5 shrink-0 text-brand-blue" />Offices and signatory
    </legend>
    {!read && <p role="status" className="text-sm text-muted-copy">Loading saved offices and locations…</p>}
    {read?.error && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-slate-50 p-3 text-sm text-copy">
      <p role="status">{read.error} You can enter the details below.</p>
      <button type="button" className="ga-btn-secondary" onClick={() => { setRead(null); setRetry(value => value + 1) }}>Reload saved choices</button>
    </div>}
    {offices.length > 0 && <div className="min-w-0 rounded-lg border border-blue-200 bg-info-soft p-3 sm:p-4">
      <label htmlFor={`${id}-saved-office`} className="ga-label">Use a saved receiving office</label>
      <select id={`${id}-saved-office`} value="" className="ga-input mt-2 min-w-0" onChange={event => {
        const option = offices[Number(event.target.value)]
        if (event.target.value !== '' && option) onChange({ receivingOffice: option.receivingOffice, receivingAddress: option.receivingAddress })
      }}>
        <option value="">Choose an office or enter the details below</option>
        {offices.map((item, index) => <option key={`${item.receivingOffice}\n${item.receivingAddress}`} value={index}>{item.receivingOffice} · {item.receivingAddress}</option>)}
      </select>
      <p className="mt-2 text-xs leading-5 text-copy">Fills the office name and address from an earlier referral. You can edit both.</p>
    </div>}
    <div className="grid gap-4 sm:grid-cols-2">
      {burialOfficeFields.map(([key, label, max, icon, placeholder]) => <div key={key} className={key === 'sendingOffice' ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
        <label htmlFor={`${id}-${key}`} className="ga-label">{label}</label>
        <div className="relative mt-2">
          <Icon name={icon} className="pointer-events-none absolute left-3 top-3.5 size-5 text-muted-copy" />
          <input id={`${id}-${key}`} required maxLength={max} placeholder={placeholder} value={values[key] ?? ''}
            onChange={event => onChange({ [key]: event.target.value })} className="ga-input min-w-0 pl-11" />
        </div>
        {key === 'receivingAddress' && locations.length > 0 && <div className="mt-3">
          <label htmlFor={`${id}-address-location`} className="text-sm font-semibold text-copy">Fill address from a barangay</label>
          <select id={`${id}-address-location`} value="" className="ga-input mt-1 min-w-0" onChange={event => {
            const chosen = locations.find(location => location.barangayId === event.target.value)
            if (chosen) onChange({ receivingAddress: burialLocationLabel(chosen).slice(0, max) })
          }}>
            <option value="">Choose a registered location</option>
            {locations.map(location => <option key={location.barangayId} value={location.barangayId}>{burialLocationLabel(location)}</option>)}
          </select>
          <p className="mt-1 text-xs leading-5 text-muted-copy">Add the street or building to the address above.</p>
        </div>}
      </div>)}
    </div>
  </fieldset>
}
