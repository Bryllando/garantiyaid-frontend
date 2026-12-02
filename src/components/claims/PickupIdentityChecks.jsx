import { claimChecks } from '../../utils/claimWorkflow.js'

export default function PickupIdentityChecks({ claim, distribution }) {
  if (!claim || distribution?.verificationRequirement !== 'QR_AND_BIOMETRIC') return null

  return (
    <dl aria-label="Pickup identity checks" className="mt-4 divide-y divide-line rounded-lg border border-line bg-white px-3 text-sm">
      {claimChecks(claim, distribution).filter(check => check.required).map(check => (
        <div key={check.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <dt className="font-medium text-ink">{check.key === 'QR' ? 'QR check' : 'Live face check'}</dt>
          <dd className={`font-semibold ${check.complete ? 'text-brand-green' : 'text-brand-amber'}`}>{check.complete ? 'Saved' : 'Required'}</dd>
        </div>
      ))}
    </dl>
  )
}
