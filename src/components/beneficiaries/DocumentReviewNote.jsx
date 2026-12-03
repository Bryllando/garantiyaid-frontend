const reviewTones = {
  ACCEPTED: 'ga-status-success',
  REJECTED: 'ga-status-danger',
}

export default function DocumentReviewNote({ document }) {
  if (!document.reviewNotes) return null
  const tone = reviewTones[document.reviewStatus] ?? 'border-line bg-slate-50 text-copy'
  return <p className={'mt-3 rounded-md border p-3 text-sm leading-6 [overflow-wrap:anywhere] ' + tone}>{document.reviewNotes}</p>
}
