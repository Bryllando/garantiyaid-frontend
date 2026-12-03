import { useEffect, useState } from 'react'
import { getAuthErrorMessage, verifyBurialLetter } from '../auth/staffAuth.js'

export default function BurialVerificationPage() {
  const [initial] = useState(() => new URLSearchParams(window.location.search))
  const [reference, setReference] = useState(() => initial.get('reference') ?? '')
  const [code, setCode] = useState(() => initial.get('code') ?? '')
  const [submitted, setSubmitted] = useState(() => initial.has('reference') && initial.has('code') ? { reference, code } : null)
  const [reply, setReply] = useState(null)
  const pending = submitted && reply?.submitted !== submitted
  const result = pending ? null : reply?.result

  useEffect(() => {
    if (!submitted) return
    const controller = new AbortController()
    verifyBurialLetter(submitted.reference, submitted.code, controller.signal)
      .then(value => { if (!controller.signal.aborted) setReply({ submitted, result: value }) })
      .catch(error => { if (!controller.signal.aborted) setReply({ submitted, error: getAuthErrorMessage(error) }) })
    return () => controller.abort()
  }, [submitted])

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-10 sm:py-20">
      <section className="ga-card p-5 sm:p-8" aria-labelledby="burial-verify-title">
        <p className="text-sm font-semibold text-brand-blue">GarantiyAid</p>
        <h1 id="burial-verify-title" className="mt-2 text-2xl font-extrabold text-ink">Verify a burial referral</h1>
        <p className="mt-2 text-sm leading-6 text-copy">Use the reference and verification code printed on the applicant copy.</p>
        <form className="mt-5 space-y-4" onSubmit={event => { event.preventDefault(); setSubmitted({ reference: reference.trim(), code: code.trim() }) }}>
          <label className="ga-label block" htmlFor="verify-ref">Referral reference</label>
          <input id="verify-ref" className="ga-input" required maxLength={39} autoComplete="off" spellCheck={false} value={reference} onChange={event => setReference(event.target.value)} />
          <label className="ga-label block" htmlFor="verify-code">Verification code</label>
          <input id="verify-code" className="ga-input" required maxLength={10} autoComplete="off" spellCheck={false} autoCapitalize="characters" value={code} onChange={event => setCode(event.target.value)} />
          <button type="submit" className="ga-btn-primary w-full sm:w-auto" disabled={Boolean(pending)}>{pending ? 'Checking…' : 'Verify referral'}</button>
        </form>
        {!pending && reply?.error && <p role="alert" className="mt-5 text-sm text-brand-red">{reply.error}</p>}
        {result && <section aria-live="polite" className="mt-5 rounded-lg border border-line p-4">
          <h2 className="font-bold">{result.status}</h2>
          {result.valid ? <dl className="mt-3 space-y-2 text-sm text-copy">
            <div><dt className="font-semibold">Issued date</dt><dd>{result.issuedDate}</dd></div>
            <div><dt className="font-semibold">Receiving office</dt><dd>{result.receivingOffice}</dd></div>
            <div><dt className="font-semibold">Deceased person’s initials</dt><dd>{result.deceasedInitials}</dd></div>
          </dl> : <p className="mt-2 text-sm text-copy">Check the reference and code on the letter and try again.</p>}
        </section>}
      </section>
    </main>
  )
}
