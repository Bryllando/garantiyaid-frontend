import { profileChangesLocation } from '../../utils/profileChanges.js'

const destinations = [
  ['/beneficiaries', 'Beneficiary records'],
  ['/enrollments', 'Enrollment review'],
  ['/biometrics', 'Biometric records'],
]

function BeneficiaryWorkflowNav({ currentPath, onNavigate, profilePending, isFacilitator = false }) {
  const links = isFacilitator ? destinations.slice(0, 1) : destinations
  const visibleLinks = profilePending === undefined ? links : [
    links[0], [profileChangesLocation(), 'Profile change requests', profilePending], ...links.slice(1),
  ]
  return <nav aria-label="Beneficiary services" className="ga-beneficiary-nav mt-4 flex flex-wrap gap-x-5 border-b border-line">
    {visibleLinks.map(([href, label, count]) => <a key={href} href={href} aria-current={currentPath === href ? 'page' : undefined} onClick={(event) => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); onNavigate(href) }} className={`inline-flex min-h-11 items-center gap-2 border-b-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand-blue ${currentPath === href ? 'border-brand-blue text-brand-blue' : 'border-transparent text-copy hover:border-slate-400'}`}>{label}{count > 0 && <span aria-label={`${count} awaiting review`} className="rounded-full bg-info-soft px-2 py-0.5 text-xs font-bold text-brand-blue">{count > 99 ? '99+' : count}</span>}</a>)}
  </nav>
}

export default BeneficiaryWorkflowNav
