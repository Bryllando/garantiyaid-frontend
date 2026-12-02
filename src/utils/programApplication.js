export function programApplicationStatus(status) {
  switch (status) {
    case 'PENDING': return 'Pending review'
    case 'FOR_VALIDATION': return 'Under validation'
    case 'NEEDS_CORRECTION': return 'Needs correction'
    case 'MISSING_REQUIRED_DOCUMENTS': return 'Missing required documents'
    case 'PROGRAM_APPLICATION_NOT_STARTED': return 'Application period has not started'
    case 'PROGRAM_APPLICATION_CLOSED': return 'Application period ended'
    case 'PROGRAM_NOT_ACCEPTING_ENROLLMENTS': return 'Program closed to applications'
    case 'PROGRAM_NOT_FOUND': return 'Program unavailable'
    default: return status ? status.charAt(0) + status.slice(1).toLowerCase().replaceAll('_', ' ') : 'Awaiting account link'
  }
}

export function registrationProgramSummary(program) {
  if (!program?.application) return undefined
  const { application, programName } = program
  return `${programName} · ${programApplicationStatus(application.status)}.`
}
