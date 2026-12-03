import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/icon.jsx'
import { SkeletonRows } from '../ui/skeleton.jsx'

const birthDate = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
const nameOf = person => [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ')
const barangayOf = person => person.barangay?.barangayName ?? 'Barangay unavailable'
const birthDateOf = person => person.birthDate ? birthDate.format(new Date(person.birthDate)) : 'Unavailable'
const referenceOf = person => person.beneficiaryId.slice(0, 8).toUpperCase()

export default function BiometricBeneficiaryPicker({ beneficiaryId, selected, query, result, onQuery, onSelect, onRetry, disabled }) {
  const [browsing, setBrowsing] = useState(false)
  const [search, setSearch] = useState(query.search)
  const searchInput = useRef(null)
  const changeButton = useRef(null)
  const showSearch = browsing || !beneficiaryId
  const term = search.trim()
  const waiting = term !== query.search || !result
  const records = result?.data?.beneficiaries ?? []
  const pagination = result?.data?.pagination

  useEffect(() => {
    if (!showSearch || disabled || term === query.search) return
    const timer = setTimeout(() => onQuery({ search: term, page: 1 }), 300)
    return () => clearTimeout(timer)
  }, [disabled, onQuery, query.search, showSearch, term])

  function toggleSearch() {
    setBrowsing(!showSearch)
    if (!showSearch) requestAnimationFrame(() => {
      searchInput.current?.focus()
      searchInput.current?.select()
    })
  }

  function select(person) {
    onSelect(person)
    setBrowsing(false)
    requestAnimationFrame(() => changeButton.current?.focus())
  }

  return <section className="ga-card p-5 sm:p-6" aria-labelledby="beneficiary-selection-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 id="beneficiary-selection-heading" className="ga-section-heading">{beneficiaryId ? 'Selected beneficiary' : 'Find a beneficiary'}</h2>
        {selected && <p className="mt-1 text-lg font-semibold text-ink [overflow-wrap:anywhere]">{nameOf(selected)}</p>}
      </div>
      {beneficiaryId && <button ref={changeButton} type="button" className="ga-btn-secondary"
        aria-expanded={showSearch} aria-controls={showSearch ? 'biometric-beneficiary-results' : undefined} disabled={disabled} onClick={toggleSearch}>
        {showSearch ? 'Close search' : 'Change beneficiary'}
      </button>}
    </div>
    {selected && <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-line bg-slate-50 p-4 text-sm sm:grid-cols-3">
      <div><dt className="text-muted-copy">Barangay</dt><dd className="mt-1 font-medium text-ink">{barangayOf(selected)}</dd></div>
      <div><dt className="text-muted-copy">Birth date</dt><dd className="mt-1 font-medium text-ink">{birthDateOf(selected)}</dd></div>
      <div><dt className="text-muted-copy">Staff reference</dt><dd className="mt-1 font-medium text-ink">{referenceOf(selected)}</dd></div>
    </dl>}
    {showSearch && <div id="biometric-beneficiary-results" className="mt-4">
      <form role="search" aria-label="Find a beneficiary" onSubmit={(event) => {
        event.preventDefault()
        if (!disabled && (term !== query.search || query.page !== 1)) onQuery({ search: term, page: 1 })
      }}>
        <label htmlFor="biometric-beneficiary-search" className="ga-label">Search by name</label>
        <div className="relative mt-2">
          <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-copy" />
          <input ref={searchInput} id="biometric-beneficiary-search" type="text" autoComplete="off" maxLength={100}
            placeholder="First name, last name, or full name" disabled={disabled} value={search} onChange={event => setSearch(event.target.value)}
            className="ga-input min-h-11 pl-11 pr-14" />
          {search && <button type="button" aria-label="Clear name search" disabled={disabled}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-copy hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand-blue"
            onClick={() => { setSearch(''); onQuery({ search: '', page: 1 }); searchInput.current?.focus() }}>
            <Icon name="close" className="size-4" />
          </button>}
        </div>
      </form>
      {waiting ? <SkeletonRows label="Searching beneficiaries" rows={2} className="mt-3" />
        : result.error ? <div role="alert" className="mt-3 text-sm text-brand-red">
          <p>{result.error}</p><button type="button" onClick={onRetry} disabled={disabled} className="ga-btn-secondary mt-2">Try search again</button>
        </div>
          : records.length === 0 ? <p role="status" className="mt-4 rounded-lg border border-line bg-slate-50 px-4 py-3 text-sm text-copy">
            {query.search ? 'No matching beneficiaries. Try a different name.' : 'No active beneficiaries are available in your scope.'}
          </p>
            : <>
              <p role="status" className="mb-2 mt-4 text-sm text-muted-copy">{pagination.total} {pagination.total === 1 ? 'beneficiary' : 'beneficiaries'} found</p>
              <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-lg border border-line" aria-label="Matching beneficiaries">
                {records.map(person => <li key={person.beneficiaryId}>
                  <button type="button" aria-current={beneficiaryId === person.beneficiaryId ? 'true' : undefined} disabled={disabled}
                    className="flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-blue disabled:opacity-60 aria-[current=true]:bg-info-soft"
                    onClick={() => select(person)}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink [overflow-wrap:anywhere]">{nameOf(person)}</span>
                      <span className="mt-0.5 block text-xs text-copy">{barangayOf(person)} · Born {birthDateOf(person)} · {referenceOf(person)}</span>
                    </span>
                    <Icon name={beneficiaryId === person.beneficiaryId ? 'check' : 'arrowRight'} className="size-4 shrink-0 text-brand-blue" />
                  </button>
                </li>)}
              </ul>
              {pagination.totalPages > 1 && <nav aria-label="Beneficiary result pages" className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-copy">Page {query.page} of {pagination.totalPages}</span>
                <div className="flex gap-2">
                  <button type="button" disabled={disabled || query.page === 1} onClick={() => onQuery({ ...query, page: query.page - 1 })} className="ga-btn-secondary">Previous</button>
                  <button type="button" disabled={disabled || query.page >= pagination.totalPages} onClick={() => onQuery({ ...query, page: query.page + 1 })} className="ga-btn-secondary">Next</button>
                </div>
              </nav>}
            </>}
    </div>}
  </section>
}
