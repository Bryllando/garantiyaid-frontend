import { Icon } from './icon.jsx'

export function AuditChangeBadge() {
  return (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-blue-200 bg-info-soft px-2.5 py-0.5 text-xs font-bold text-brand-blue">
      <Icon name="pen" className="size-3 shrink-0" />Record change
    </span>
  )
}

export function AuditChangeSummary({ fields, transition, limit = 3 }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs leading-5 text-copy">
      {transition && <span className="inline-flex flex-wrap items-center gap-1.5">
        <span className="sr-only">Status changed from </span>
        <span>{transition.from}</span>
        <Icon name="arrowRight" className="size-3 shrink-0 text-brand-blue" />
        <span className="sr-only"> to </span>
        <strong className="rounded-md bg-info-soft px-1.5 text-brand-blue">{transition.to}</strong>
      </span>}
      {fields.length > 0 && <span className="sr-only">Fields recorded </span>}
      {fields.slice(0, limit).map((field, index) => (
        <span key={index} className="max-w-full rounded-md bg-white px-2 py-0.5 font-semibold wrap-break-word ring-1 ring-inset ring-line">{field}</span>
      ))}
      {fields.length > limit && <span className="text-muted-copy">+{fields.length - limit} more</span>}
    </div>
  )
}
