import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import DashboardShell from '../components/layout/DashboardShell.jsx'
import { DistributionSessionPlanner, DistributionSessionSummary } from '../components/distributions/DistributionSessionPlanner.jsx'
import SlotCapacityDialog from '../components/distributions/SlotCapacityDialog.jsx'
import AiScheduleDraft from '../components/distributions/AiScheduleDraft.jsx'
import { ConfirmationDialog } from '../components/ui/confirmation-dialog.jsx'
import { Icon } from '../components/ui/icon.jsx'
import { Skeleton, SkeletonRows } from '../components/ui/skeleton.jsx'
import { LoadingLabel } from '../components/ui/spinner.jsx'
import { manualVerificationAllowed, eventVerificationLabel } from '../utils/claimVerification.js'
import PickupIdentityChecks from '../components/claims/PickupIdentityChecks.jsx'
import {
  cancelDistributionSchedule,
  generateDistributionSchedules,
  generateDistributionSlots,
  getAuthErrorMessage,
  isSessionExpiredError,
  previewDistributionQrClaim,
  requestDistribution,
  requestDistributionQueue,
  requestAllDistributions,
  requestDistributionSlots,
  requestEligibleDistributionEnrollments,
  requestOpenDistributions,
  reactivateDistributionSchedule,
  rescheduleDistributionSchedule,
  verifyDistributionQrClaim,
  updateDistributionSlotCapacity,
} from '../auth/staffAuth.js'
import { connectFacilitatorQueueRealtime } from '../realtime/staffRealtime.js'
import { createLiveRefresh } from '../utils/liveRefresh.js'
import { useDistributionActivity } from '../hooks/useDistributionActivity.js'
import DistributionLiveStatus from '../components/distributions/DistributionLiveStatus.jsx'
import DistributionActivity from '../components/distributions/DistributionActivity.jsx'
import { queueManualReviewHref, queueNextAction } from '../utils/claimWorkflow.js'
import { cameraConstraints, cameraErrorMessage, createQrDetector, watchCameraDisconnection } from '../utils/camera.js'
import { CameraDeviceSelect } from '../components/ui/camera-device-select.jsx'
import { useCameraDevices } from '../hooks/useCameraDevices.js'

const dateFormatter = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
const timeFormatter = new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })
const queueSyncTime = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Manila' })
const queueStatuses = ['', 'SCHEDULED', 'CHECKED_IN', 'MISSED', 'CANCELLED']

const statusStyles = {
  SCHEDULED: 'border-amber-200 bg-warning-soft text-brand-amber',
  CHECKED_IN: 'border-emerald-200 bg-success-soft text-brand-green',
  MISSED: 'border-line bg-slate-100 text-copy',
  CANCELLED: 'border-line bg-slate-100 text-muted-copy',
}

function beneficiaryName(beneficiary) {
  return [beneficiary?.firstName, beneficiary?.middleName, beneficiary?.lastName].filter(Boolean).join(' ')
}

const humanize = (value = '') => value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase())

function StatusBadge({ status }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${statusStyles[status] ?? statusStyles.CANCELLED}`}>{humanize(status)}</span>
}

function ClaimProgress({ claim, deliveryMode }) {
  if (!['VERIFIED', 'CLAIMED'].includes(claim?.claimStatus)) return null
  let label = 'Credited'
  if (claim.claimStatus === 'VERIFIED') {
    label = deliveryMode === 'PHYSICAL_CASH' && !claim.cashCreditRecorded ? 'Awaiting DSWD credit' : 'Ready for handover'
  } else if (['PHYSICAL_CASH', 'PHYSICAL_GOODS'].includes(claim.releaseMethod)) {
    label = 'Handed over'
  }
  return <p className={`mt-1 text-xs font-semibold ${claim.claimStatus === 'CLAIMED' ? 'text-brand-green' : 'text-brand-blue'}`}>{label}</p>
}

function DistributionSelector({ distributions, selectedId, onChange, disabled }) {
  return (
    <div className="min-w-0">
      <label htmlFor="distribution-event" className="block text-sm font-bold text-ink">Distribution event</label>
      <div className="relative mt-2">
        <Icon name="calendar" className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-copy" />
        <select
          id="distribution-event"
          value={selectedId}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="ga-input cursor-pointer pl-11 font-semibold"
        >
          <option value="" disabled>Choose a distribution event</option>
          {distributions.map((distribution) => (
            <option key={distribution.distributionId} value={distribution.distributionId}>
              {distribution.title}{distribution.barangay?.barangayName ? ` · ${distribution.barangay.barangayName}` : ''} · {humanize(distribution.status)} · {dateFormatter.format(new Date(distribution.distributionDate))}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

const distributionPickerLayout = 'ga-card mt-5 grid gap-4 p-4 sm:p-6'
const distributionPickerColumns = 'md:grid-cols-[minmax(0,1fr)_minmax(16rem,0.7fr)] md:items-start'

function DistributionPickerSkeleton({ showDetails }) {
  return <div role="status" aria-label="Loading distribution events">
    <div aria-hidden="true" className={`${distributionPickerLayout} ${showDetails ? distributionPickerColumns : ''}`}>
      <div><Skeleton className="h-5 w-32" /><Skeleton className="mt-2 h-11 w-full" /></div>
      {showDetails && <div className="grid gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">{[0, 1, 2, 3].map((index) => <div key={index} className="space-y-2"><Skeleton className="h-3 w-24 max-w-full" /><Skeleton className="h-4 w-36 max-w-full" /></div>)}</div>}
    </div>
  </div>
}

function QueueSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading beneficiary queue" aria-busy="true">
      <span className="sr-only">Loading beneficiary queue…</span>
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="flex items-center gap-4 rounded-lg border border-line p-4">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2"><Skeleton className="h-4 w-48 max-w-full" /><Skeleton className="h-3 w-64 max-w-full" /></div>
          <Skeleton className="hidden h-8 w-24 sm:block" />
        </div>
      ))}
    </div>
  )
}

function AccessDenied({ session, onLogout, onNavigate }) {
  return (
    <DashboardShell breadcrumbs={['Operations', 'Staff access']} currentPath={window.location.pathname} onLogout={onLogout} onNavigate={onNavigate} pageTitle="Distribution operations" user={session.user}>
      <section className="ga-card mx-auto max-w-lg p-7 text-center">
        <span aria-hidden="true" className="mx-auto grid size-12 place-items-center rounded-full bg-warning-soft font-black text-brand-amber">!</span>
        <h1 className="mt-4 text-2xl font-extrabold text-ink">Staff access required</h1>
        <p className="mt-3 text-sm leading-6 text-muted-copy">This work area is unavailable for your role. Open your dashboard to continue with your assigned work.</p>
        <button type="button" onClick={() => onNavigate('/dashboard')} className="ga-btn-primary mt-6">Return to dashboard</button>
      </section>
    </DashboardShell>
  )
}

function FacilitatorOperationsPage({ view, planning, session, onLogout, onNavigate, onSessionExpired }) {
  const [distributions, setDistributions] = useState([])
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(window.location.search).get('distribution') || '')
  const linkedDistribution = useRef(selectedId)
  const [distributionError, setDistributionError] = useState('')
  const [qrSelectionRequired, setQrSelectionRequired] = useState(false)
  const [isLoadingDistributions, setIsLoadingDistributions] = useState(true)
  const [distributionReload, setDistributionReload] = useState(0)

  const [queue, setQueue] = useState(null)
  const [queueError, setQueueError] = useState('')
  const [isLoadingQueue, setIsLoadingQueue] = useState(view === 'queue')
  const [queueReload, setQueueReload] = useState(0)
  const [scheduleNotice, setScheduleNotice] = useState('')
  const [assignmentError, setAssignmentError] = useState('')
  const [scheduleAction, setScheduleAction] = useState(null)
  const [reschedule, setReschedule] = useState(null)
  const [isScheduleBusy, setIsScheduleBusy] = useState(false)
  const [sessionPlan, setSessionPlan] = useState(null)
  const [sessionPlanError, setSessionPlanError] = useState('')
  const [isLoadingSessionPlan, setIsLoadingSessionPlan] = useState(true)
  const [capacitySlot, setCapacitySlot] = useState(null)
  const [searchInput, setSearchInput] = useState(() => new URLSearchParams(window.location.search).get('search') || '')
  const [search, setSearch] = useState(searchInput)
  const [status, setStatus] = useState(() => {
    const linkedStatus = new URLSearchParams(window.location.search).get('status')
    return queueStatuses.includes(linkedStatus) ? linkedStatus : ''
  })
  const [page, setPage] = useState(1)
  const [liveStatus, setLiveStatus] = useState('connecting')

  const [qrToken, setQrToken] = useState('')
  const [qrPreview, setQrPreview] = useState(null)
  const [verificationError, setVerificationError] = useState(null)
  const [verificationResult, setVerificationResult] = useState(null)
  const [pendingAttempt, setPendingAttempt] = useState(null)
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const qrRequestPending = useRef(false)
  const isFacilitator = session.user.role === 'BARANGAY_FACILITATOR'
  const isAdmin = session.user.role === 'SYSTEM_ADMIN'
  const isDswd = session.user.role === 'DSWD_STAFF'
  const canManageSchedules = isAdmin || isFacilitator
  const authorized = canManageSchedules || isDswd
  const isPlanning = planning && canManageSchedules
  const canPlanSessions = isPlanning || isFacilitator
  const selectedIdRef = useRef(selectedId)
  const selectedDistribution = distributions.find((distribution) => distribution.distributionId === selectedId)
  const [activity, recordActivity] = useDistributionActivity(selectedId, selectedDistribution?.title)
  const receiveActivity = useEffectEvent(recordActivity)
  const queuePath = isAdmin ? '/admin/schedules' : isDswd ? '/dswd/schedules' : '/facilitator/queue'
  const schedulerPath = isAdmin ? '/admin/distribution-scheduler' : '/facilitator/schedules'
  const qrPath = isAdmin ? '/admin/verify-claims' : isDswd ? '/dswd/verify-claims' : '/facilitator/qr-verification'
  const currentPath = view === 'queue' ? (isPlanning ? schedulerPath : queuePath) : qrPath
  const pageTitle = view === 'queue'
    ? isDswd ? 'Assigned schedules' : isPlanning ? 'AI distribution scheduler' : 'Queue & schedules'
    : isAdmin || isDswd ? 'Verify QR claims' : 'QR claim verification'

  useEffect(() => { selectedIdRef.current = selectedId }, [selectedId])

  useEffect(() => {
    if (!authorized || view !== 'queue') return undefined
    let active = true
    let interrupted = false
    const refreshQueue = createLiveRefresh(session.accessToken, () => setQueueReload(count => count + 1), { leading: true })
    const refreshDistributions = createLiveRefresh(session.accessToken, () => setDistributionReload(count => count + 1), { leading: true })
    const disconnect = connectFacilitatorQueueRealtime(session.accessToken, {
      onReady: () => {
        if (!active) return
        setLiveStatus('connected')
        if (interrupted) { refreshDistributions(); refreshQueue() }
        interrupted = false
      },
      onUpdate: (eventName, payload) => {
        if (!active) return
        if (eventName === 'distribution.updated') refreshDistributions()
        if (payload?.distributionId !== selectedIdRef.current) return
        refreshQueue()
        receiveActivity(eventName, payload)
      },
      onError: (socketError) => {
        if (!active) return
        if (['AUTHENTICATION_REQUIRED', 'INVALID_TOKEN', 'INVALID_SESSION'].includes(socketError?.data?.code)) return onSessionExpired()
        interrupted = true
        setLiveStatus('reconnecting')
      },
      onDisconnect: () => { if (active) { interrupted = true; setLiveStatus('reconnecting') } },
    })
    return () => {
      active = false
      refreshQueue.cancel()
      refreshDistributions.cancel()
      disconnect()
    }
  }, [authorized, onSessionExpired, session.accessToken, view])

  useEffect(() => {
    if (!authorized) return undefined
    let active = true
    const request = view === 'qr'
      ? requestOpenDistributions(session.accessToken)
      : Promise.all([
        requestAllDistributions(session.accessToken, { status: 'OPEN' }),
        requestAllDistributions(session.accessToken, { status: 'DRAFT' }),
      ]).then(([open, drafts]) => isPlanning ? [...drafts, ...open] : [...open, ...drafts])
    request
      .then(async (items) => {
        const linkedId = linkedDistribution.current
        if (view === 'queue' && linkedId && !items.some((item) => item.distributionId === linkedId)) {
          const linked = await requestDistribution(session.accessToken, linkedId)
          items = [linked, ...items]
        }
        if (!active) return
        const relevantItems = view === 'qr'
          ? items.filter((item) => item.status === 'OPEN' && ['QR', 'QR_AND_BIOMETRIC', 'QR_OR_BIOMETRIC'].includes(item.verificationRequirement))
          : items.filter((item) => ['DRAFT', 'OPEN'].includes(item.status))
        const linkedEventUnavailable = linkedId && !relevantItems.some((item) => item.distributionId === linkedId)
        if (linkedEventUnavailable && view === 'queue') {
          throw new Error('This event is closed or cancelled. Its schedules can be viewed in the event record.')
        }
        linkedDistribution.current = ''
        setDistributionError('')
        if (!relevantItems.some((item) => item.distributionId === selectedIdRef.current)) {
          setQueue(null)
          setPage(1)
        }
        setDistributions(relevantItems)
        if (linkedEventUnavailable) {
          setQrSelectionRequired(true)
          setSelectedId('')
        } else {
          setSelectedId((current) => relevantItems.some((item) => item.distributionId === current) ? current : relevantItems[0]?.distributionId || '')
        }
        if (relevantItems.length === 0) setIsLoadingQueue(false)
      })
      .catch((error) => {
        if (!active) return
        if (isSessionExpiredError(error)) return onSessionExpired()
        setDistributionError(getAuthErrorMessage(error))
      })
      .finally(() => { if (active) setIsLoadingDistributions(false) })
    return () => { active = false }
  }, [authorized, distributionReload, isPlanning, onSessionExpired, session.accessToken, view])

  useEffect(() => {
    if (!selectedDistribution || distributionError) return
    const url = new URL(window.location.href)
    url.searchParams.set('distribution', selectedId)
    if (view === 'queue') {
      if (status) url.searchParams.set('status', status)
      else url.searchParams.delete('status')
      if (search) url.searchParams.set('search', search)
      else url.searchParams.delete('search')
    }
    window.history.replaceState(window.history.state, '', url)
  }, [distributionError, search, selectedDistribution, selectedId, status, view])

  useEffect(() => {
    if (!authorized || view !== 'queue' || !selectedDistribution) return undefined
    let active = true
    requestDistributionQueue(session.accessToken, selectedId, { page, search, status })
      .then((data) => {
        if (!active) return
        const lastPage = Math.max(1, data.pagination.totalPages)
        if (page > lastPage) { setPage(lastPage); return }
        setQueueError('')
        setQueue({ ...data, distributionId: selectedId, updatedAt: new Date() })
      })
      .catch((error) => {
        if (!active) return
        if (isSessionExpiredError(error)) return onSessionExpired()
        setQueueError(getAuthErrorMessage(error))
      })
      .finally(() => { if (active) setIsLoadingQueue(false) })
    return () => { active = false }
  }, [authorized, onSessionExpired, page, queueReload, search, selectedDistribution, selectedId, session.accessToken, status, view])

  useEffect(() => {
    if (!canPlanSessions || view !== 'queue' || !selectedDistribution) return undefined
    let active = true
    Promise.all([
      requestDistributionSlots(session.accessToken, selectedId),
      selectedDistribution.status === 'DRAFT' ? requestEligibleDistributionEnrollments(session.accessToken, selectedId) : Promise.resolve(null),
    ]).then(([slots, eligible]) => {
      if (!active) return
      setSessionPlan({ ...slots, eligible, distributionId: selectedId, checkedAt: Date.now() })
      setSessionPlanError('')
    }).catch((error) => {
      if (!active) return
      if (isSessionExpiredError(error)) return onSessionExpired()
      setSessionPlanError(getAuthErrorMessage(error))
    }).finally(() => { if (active) setIsLoadingSessionPlan(false) })
    return () => { active = false }
  }, [canPlanSessions, onSessionExpired, queueReload, selectedDistribution, selectedId, session.accessToken, view])

  function selectDistribution(distributionId) {
    selectedIdRef.current = distributionId
    setSelectedId(distributionId)
    setQrSelectionRequired(false)
    setQueue(null)
    setSessionPlan(null)
    setIsLoadingSessionPlan(true)
    setSessionPlanError('')
    setCapacitySlot(null)
    setQueueError('')
    setScheduleNotice('')
    setAssignmentError('')
    setPage(1)
    setIsLoadingQueue(view === 'queue')
    setQrToken('')
    setQrPreview(null)
    setVerificationError(null)
    setVerificationResult(null)
    setPendingAttempt(null)
  }

  function filterQueue(event) {
    event.preventDefault()
    setQueueError('')
    setPage(1)
    setIsLoadingQueue(true)
    setSearch(searchInput.trim())
    setQueueReload((count) => count + 1)
  }

  function changeQueueStatus(nextStatus) {
    setStatus(nextStatus)
    setPage(1)
    setQueueError('')
    setIsLoadingQueue(true)
  }

  function clearQueueFilters() {
    setSearchInput('')
    setSearch('')
    setStatus('')
    setPage(1)
    setQueueError('')
    setIsLoadingQueue(true)
    setQueueReload(count => count + 1)
  }

  function refreshQueueRecords() {
    setIsLoadingQueue(true)
    setIsLoadingSessionPlan(true)
    setQueueReload((count) => count + 1)
    setDistributionReload((count) => count + 1)
  }

  async function generateSchedules() {
    setIsScheduleBusy(true)
    setQueueError('')
    setAssignmentError('')
    setScheduleNotice('')
    try {
      await generateDistributionSchedules(session.accessToken, selectedId)
      setScheduleNotice('Remaining beneficiaries were assigned using the event capacity and service-area rules.')
      setIsLoadingQueue(true)
      setQueueReload((count) => count + 1)
    } catch (error) {
      if (isSessionExpiredError(error)) return onSessionExpired()
      setAssignmentError(getAuthErrorMessage(error))
    } finally {
      setIsScheduleBusy(false)
    }
  }

  async function createSlots(sessions) {
    setIsScheduleBusy(true)
    setScheduleNotice('')
    try {
      await generateDistributionSlots(session.accessToken, selectedId, sessions)
      setScheduleNotice('Time slots generated.')
      refreshQueueRecords()
    } catch (error) {
      if (isSessionExpiredError(error)) onSessionExpired()
      throw error
    } finally { setIsScheduleBusy(false) }
  }

  async function saveCapacity(slotId, capacity) {
    setIsScheduleBusy(true)
    setScheduleNotice('')
    try {
      await updateDistributionSlotCapacity(session.accessToken, selectedId, slotId, capacity)
      setCapacitySlot(null)
      setScheduleNotice('Time-slot capacity updated. Existing appointments are unchanged.')
      refreshQueueRecords()
    } catch (error) {
      if (isSessionExpiredError(error)) onSessionExpired()
      throw error
    } finally { setIsScheduleBusy(false) }
  }

  async function confirmScheduleAction() {
    const action = scheduleAction
    if (!action) return
    try {
      if (action.kind === 'cancel') await cancelDistributionSchedule(session.accessToken, selectedId, action.schedule.scheduleId)
      else await reactivateDistributionSchedule(session.accessToken, selectedId, action.schedule.scheduleId)
      setScheduleNotice(action.kind === 'cancel' ? 'Schedule cancelled.' : 'Schedule reactivated.')
      setScheduleAction(null)
      setIsLoadingQueue(true)
      setQueueReload((count) => count + 1)
    } catch (error) {
      if (isSessionExpiredError(error)) return onSessionExpired()
      setQueueError(getAuthErrorMessage(error))
      throw error
    }
  }

  async function beginReschedule(schedule) {
    setIsScheduleBusy(true)
    setQueueError('')
    try {
      const data = await requestDistributionSlots(session.accessToken, selectedId)
      const area = schedule.beneficiary.sitioPurok?.trim().toLocaleLowerCase('en-PH')
      const now = Date.now()
      const slots = data.slots.filter((slot) => slot.slotId !== schedule.slotId && slot.slotStatus === 'AVAILABLE'
        && new Date(slot.slotEnd).getTime() > now
        && (!slot.serviceAreas.length || (area && slot.serviceAreas.some((name) => name.trim().toLocaleLowerCase('en-PH') === area))))
      if (slots.length === 0) {
        setQueueError(isAdmin ? 'No other available time slot covers this beneficiary’s service area. Return to the event to review capacity.' : 'No other available time slot covers this beneficiary’s service area. Review Service sessions and capacity.')
        return
      }
      setReschedule({ schedule, slots })
    } catch (error) {
      if (isSessionExpiredError(error)) return onSessionExpired()
      setQueueError(getAuthErrorMessage(error))
    } finally {
      setIsScheduleBusy(false)
    }
  }

  async function confirmReschedule(slotId) {
    try {
      await rescheduleDistributionSchedule(session.accessToken, selectedId, reschedule.schedule.scheduleId, slotId)
      setReschedule(null)
      setScheduleNotice('Beneficiary moved to the selected session.')
      setIsLoadingQueue(true)
      setQueueReload((count) => count + 1)
    } catch (error) {
      if (isSessionExpiredError(error)) return onSessionExpired()
      setQueueError(getAuthErrorMessage(error))
      throw error
    }
  }

  async function verifyToken(token) {
    if (qrRequestPending.current) return
    const submittedToken = token.trim()
    setVerificationResult(null)

    if (!submittedToken) {
      setVerificationError({ message: 'Scan a beneficiary QR credential before continuing.', code: 'TOKEN_REQUIRED' })
      return
    }

    const reusableAttempt = pendingAttempt?.distributionId === selectedId && pendingAttempt.qrToken === submittedToken
    qrRequestPending.current = true
    const idempotencyKey = reusableAttempt ? pendingAttempt.idempotencyKey : crypto.randomUUID()
    setPendingAttempt({ distributionId: selectedId, qrToken: submittedToken, idempotencyKey })
    setVerificationError(null)
    setIsVerifying(true)

    try {
      const result = await verifyDistributionQrClaim(session.accessToken, selectedId, submittedToken, idempotencyKey)
      setVerificationResult(result)
      setQrPreview(null)
      setPendingAttempt(null)
      setQrToken('')
    } catch (error) {
      if (isSessionExpiredError(error)) return onSessionExpired()
      const retryable = error instanceof TypeError || ['API_UNREACHABLE', 'QR_CLAIM_CONCURRENT_CHANGE'].includes(error.code) || error.status >= 500
      setVerificationError({ message: getAuthErrorMessage(error), code: error.code, claimId: error.details?.claimId, beneficiaryId: error.details?.beneficiaryId, retryable })
      if (!retryable) {
        setPendingAttempt(null)
        setQrPreview(null)
        setQrToken('')
      }
    } finally {
      qrRequestPending.current = false
      setIsVerifying(false)
    }
  }

  async function previewToken(token) {
    if (qrRequestPending.current) return
    const submittedToken = token.trim()
    setVerificationResult(null)
    setQrPreview(null)
    if (!submittedToken) {
      setVerificationError({ message: 'Scan a beneficiary QR credential before continuing.', code: 'TOKEN_REQUIRED' })
      return
    }
    setQrToken(submittedToken)
    qrRequestPending.current = true
    setVerificationError(null)
    setPendingAttempt(null)
    setIsPreviewing(true)
    try {
      const preview = await previewDistributionQrClaim(session.accessToken, selectedId, submittedToken)
      setQrPreview(preview)
    } catch (error) {
      if (isSessionExpiredError(error)) return onSessionExpired()
      setQrToken('')
      setVerificationError({ message: getAuthErrorMessage(error), code: error.code, claimId: error.details?.claimId, beneficiaryId: error.details?.beneficiaryId })
    } finally {
      qrRequestPending.current = false
      setIsPreviewing(false)
    }
  }

  async function previewQr(event) {
    event.preventDefault()
    await previewToken(qrToken)
  }

  if (!authorized) return <AccessDenied session={session} onLogout={onLogout} onNavigate={onNavigate} />

  const openQueue = view === 'queue' && selectedDistribution?.status === 'OPEN'
  const showQueueQr = openQueue && !isPlanning && canManageSchedules && ['QR', 'QR_AND_BIOMETRIC', 'QR_OR_BIOMETRIC'].includes(selectedDistribution.verificationRequirement)
  const showQueueManual = openQueue && !isPlanning && isFacilitator && manualVerificationAllowed(selectedDistribution)
  const currentQueue = queue?.distributionId === selectedId ? queue : null
  const queueBusy = isScheduleBusy || isLoadingQueue || Boolean(scheduleAction) || Boolean(reschedule)
  const draftScheduling = canManageSchedules && selectedDistribution?.status === 'DRAFT'
  const sessionSlots = sessionPlan?.distributionId === selectedId ? sessionPlan : null
  const slotCount = sessionSlots?.summary.matchingSlotCount ?? null
  const slotsReady = slotCount > 0
  const hasUpcomingSlots = sessionSlots?.slots.some(slot => slot.slotStatus === 'AVAILABLE' && new Date(slot.slotEnd).getTime() > sessionSlots.checkedAt)
  const remainingCount = currentQueue?.summary.schedulableAllocationCount
  const canAssign = draftScheduling && !queueBusy && Number.isInteger(remainingCount)
    && (isPlanning ? hasUpcomingSlots : !canPlanSessions || slotsReady)
  const scheduleCounts = currentQueue?.summary.countsByStatus
  const smsAvailable = Boolean(scheduleCounts?.SCHEDULED || scheduleCounts?.CANCELLED)
  let assignmentHint = 'Availability is checked against the current time slots and allocations.'
  if (openQueue) {
    assignmentHint = 'Use Assigned schedules to review or move existing appointments.'
  } else if (sessionPlanError) {
    assignmentHint = 'Reload the time slots to continue.'
  } else if (slotCount === 0) {
    assignmentHint = 'Generate time slots before assigning appointments.'
  } else if (slotsReady && Number.isInteger(remainingCount)) {
    if (remainingCount === 0) {
      assignmentHint = 'No approved allocations are waiting for an appointment. An administrator allocates beneficiaries from Distribution events.'
    } else if (!hasUpcomingSlots) {
      assignmentHint = 'No upcoming time slots have space. Review the slot capacity to continue.'
    } else {
      assignmentHint = `${remainingCount} ${remainingCount === 1 ? 'beneficiary needs' : 'beneficiaries need'} an appointment. Review and confirm the AI draft before saving it.`
    }
  }
  const aiDraft = draftScheduling && <AiScheduleDraft key={selectedId} accessToken={session.accessToken} distributionId={selectedId} remainingCount={remainingCount} disabled={!canAssign} onBusyChange={busy => { setIsScheduleBusy(busy); if (busy) setAssignmentError('') }} onSessionExpired={onSessionExpired} onSaved={result => {
    if (result) setScheduleNotice(`${result.generatedScheduleCount} appointments saved from the reviewed draft. The event is still a draft.`)
    refreshQueueRecords()
  }} />
  const scheduleSms = canManageSchedules && selectedDistribution && <button type="button" onClick={() => onNavigate(`/notifications?distribution=${encodeURIComponent(selectedId)}&compose=schedule${isPlanning ? '&from=scheduler' : ''}`)} disabled={queueBusy || !smsAvailable} className="ga-btn-secondary"><Icon name="notifications" className="size-4" />Send schedule SMS</button>
  const queueFilters = <QueueFilters searchInput={searchInput} setSearchInput={setSearchInput}
    status={status} filtered={Boolean(search || status || searchInput)} onFilter={filterQueue}
    onClear={clearQueueFilters} onStatusChange={changeQueueStatus} />
  const eventFacts = selectedDistribution && (
    <dl className="grid min-w-0 grid-cols-1 gap-4 rounded-lg bg-slate-50 p-4 text-sm [overflow-wrap:anywhere] sm:grid-cols-2">
      <div><dt className="text-xs font-semibold text-muted-copy">{isPlanning ? 'Barangay and venue' : 'Location'}</dt><dd className="mt-1 font-bold text-ink">{isPlanning && selectedDistribution.barangay?.barangayName && `${selectedDistribution.barangay.barangayName} · `}{selectedDistribution.location}</dd></div>
      <div><dt className="text-xs font-semibold text-muted-copy">Event time</dt><dd className="mt-1 font-bold text-ink">{isPlanning && `${dateFormatter.format(new Date(selectedDistribution.distributionDate))} · `}{selectedDistribution.startTime}–{selectedDistribution.endTime}{isPlanning && ' PHT'}</dd></div>
      <div><dt className="text-xs font-semibold text-muted-copy">Assistance</dt><dd className="mt-1 font-semibold text-ink">{selectedDistribution?.deliveryMode === 'PHYSICAL_GOODS' ? 'Goods pickup' : selectedDistribution?.deliveryMode === 'PHYSICAL_CASH' ? 'Cash pickup' : 'Historical wallet credit'}</dd></div>
      <div><dt className="text-xs font-semibold text-muted-copy">Allowed verification</dt><dd className="mt-1 font-semibold text-ink">{eventVerificationLabel(selectedDistribution)}</dd></div>
    </dl>
  )
  const serviceSessions = canPlanSessions && view === 'queue' && selectedDistribution && (
    <section id="scheduler-slots" tabIndex={-1} className="ga-card mt-6 scroll-mt-28 overflow-hidden" aria-labelledby="barangay-sessions-title" aria-busy={isLoadingSessionPlan}>
      <header className="border-b border-line p-5 sm:p-6"><h2 id="barangay-sessions-title" className="text-lg font-extrabold text-ink">{isPlanning ? 'Time slots and capacity' : 'Service sessions and capacity'}</h2><p className="mt-2 text-sm leading-6 text-muted-copy">{selectedDistribution.status === 'DRAFT' ? slotsReady ? 'Open a service session below to edit capacity for its individual time slots.' : 'Set the service sessions to generate time slots. Capacity limits how many beneficiaries can be assigned to each slot.' : 'Sessions and capacity are locked while the event is open.'}</p></header>
      <div className="p-5 sm:p-6">
        {sessionPlanError ? <div role="alert"><p className="text-sm text-brand-red">{sessionPlanError}</p><button type="button" disabled={isLoadingSessionPlan} onClick={() => { setIsLoadingSessionPlan(true); setQueueReload(count => count + 1) }} className="ga-btn-secondary mt-3">Reload service sessions</button></div> : sessionPlan?.distributionId !== selectedId ? <SkeletonRows label="Loading service sessions" rows={2} /> : <fieldset disabled={isScheduleBusy || isLoadingSessionPlan || Boolean(scheduleAction) || Boolean(reschedule)} className="min-w-0">
          {sessionPlan.summary.matchingSlotCount > 0 ? <DistributionSessionSummary slots={sessionPlan.slots} summary={sessionPlan.summary} onEditCapacity={selectedDistribution.status === 'DRAFT' ? setCapacitySlot : undefined} /> : selectedDistribution.status === 'DRAFT' ? <DistributionSessionPlanner key={selectedId} busy={isScheduleBusy || isLoadingSessionPlan} distribution={selectedDistribution} onGenerate={createSlots} serviceAreaSummary={sessionPlan.eligible?.summary} /> : <p className="text-sm text-muted-copy">No service sessions are available for this event.</p>}
        </fieldset>}
      </div>
    </section>
  )

  return (
    <DashboardShell breadcrumbs={['Operations', 'Distributions', pageTitle]} currentPath={currentPath} distributionId={selectedDistribution?.distributionId} onLogout={onLogout} onNavigate={onNavigate} pageTitle={pageTitle} showAssistant={isAdmin && view !== 'qr'} user={session.user}>
      <header className="ga-page-header ga-page-header-with-actions border-b border-line pb-6">
        <div className="ga-page-heading">
          <p className="ga-eyebrow">{isAdmin ? 'Distribution administration' : isDswd ? 'DSWD claim review' : 'Assigned barangay operations'}</p>
          <h1 className="ga-page-title mt-2">{pageTitle}</h1>
          <p className="ga-page-copy">
            {view === 'qr'
              ? 'Check the beneficiary, event, and approved allocation before confirming the claim.'
              : isDswd
                ? 'Review assigned appointments and queue status for a distribution event.'
                : isPlanning
                  ? (isAdmin ? 'Plan time slots and beneficiary appointments across barangays.' : 'Plan time slots and beneficiary appointments for your assigned barangay.')
                  : 'Find a beneficiary by name or queue number to see their next step.'}
          </p>
        </div>
        <div className="ga-page-actions">
          {isFacilitator && view === 'queue' && !isPlanning && selectedDistribution && <a href="#queue-heading" className="ga-btn-secondary" onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            const heading = document.getElementById('queue-heading')
            if (!heading) return
            event.preventDefault()
            heading.focus({ preventScroll: true })
            heading.scrollIntoView({ block: 'start', behavior: 'instant' })
          }}>{selectedDistribution.status === 'DRAFT' ? 'View beneficiary schedules' : 'View beneficiary queue'}<Icon name="arrowRight" className="size-4 rotate-90" /></a>}
          {view === 'queue' && <button type="button" onClick={refreshQueueRecords} disabled={isLoadingDistributions || isScheduleBusy || Boolean(scheduleAction) || Boolean(reschedule)} className="ga-btn-secondary"><Icon name="reset" className="size-4" />Refresh queue</button>}
          {(isAdmin ? Boolean(selectedDistribution) : view === 'qr') && <button type="button" onClick={() => onNavigate(isDswd ? `/claim-accountability${selectedId ? `?distribution=${encodeURIComponent(selectedId)}` : ''}` : isAdmin ? `/distributions/manage${selectedId ? `?event=${encodeURIComponent(selectedId)}` : ''}` : `${queuePath}${selectedId ? `?distribution=${encodeURIComponent(selectedId)}` : ''}`)} className="ga-btn-secondary"><Icon name="arrowLeft" className="size-4" />
            {isDswd ? 'View claims and receipts' : isAdmin ? 'Return to distribution event' : 'View beneficiary queue'}
          </button>}
        </div>
      </header>

      {view === 'queue' && liveStatus === 'reconnecting' && <p className="mt-3 text-sm text-copy">Live connection unavailable. Use Refresh queue to check for changes.</p>}

      {isLoadingDistributions ? (
        <DistributionPickerSkeleton showDetails={view === 'qr'} />
      ) : distributionError ? (
        <section className="mt-7 rounded-xl border border-amber-200 bg-white p-6" role="alert">
          <h2 className="font-extrabold text-ink">Unable to load distribution events</h2>
          <p className="mt-2 text-sm leading-6 text-muted-copy">{distributionError}</p>
          <button type="button" onClick={() => { setDistributionError(''); setIsLoadingDistributions(true); setDistributionReload((count) => count + 1) }} className="ga-btn-primary mt-4">Try again</button>
        </section>
      ) : distributions.length === 0 ? (
        <section className="ga-card mt-7 flex items-start gap-4 p-5 sm:p-7" aria-labelledby="no-distributions-title">
          <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-info-soft text-brand-blue"><Icon name={view === 'queue' ? 'calendar' : 'qr'} /></span>
          <div className="min-w-0">
            <h2 id="no-distributions-title" className="text-lg font-semibold text-ink">{view === 'queue' ? isFacilitator ? 'No distribution work assigned' : 'No draft or open distribution events' : 'No open distribution event'}</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-copy">{view === 'queue' ? isFacilitator ? 'Draft and open events assigned to your barangay appear here. Ask your administrator to check the event and barangay assignment.' : 'Draft and open events appear here with their current beneficiary schedules.' : isAdmin ? 'Open a distribution event configured for QR verification. Complete its sessions, allocations, and schedules before opening it.' : 'An administrator must open a QR-enabled event within your authorized area before you can check credentials.'}</p>
            {isAdmin && <button type="button" onClick={() => onNavigate('/distributions/manage')} className="ga-btn-primary mt-4"><Icon name="distributions" className="size-4" />View distribution events</button>}
          </div>
        </section>
      ) : (
        <>
          <section className={`${distributionPickerLayout} ${openQueue ? '' : distributionPickerColumns}`} aria-label="Selected distribution event">
            <DistributionSelector distributions={distributions} selectedId={selectedId} onChange={selectDistribution} disabled={isPreviewing || isVerifying || isScheduleBusy || Boolean(scheduleAction) || Boolean(reschedule)} />
            {view === 'queue' && <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {isPlanning && selectedDistribution && <span className="rounded-full border border-blue-200 bg-info-soft px-3 py-1 text-sm font-semibold text-brand-blue">{humanize(selectedDistribution.status)}</span>}
              <DistributionLiveStatus connection={liveStatus} />
              {currentQueue && <p className="text-sm text-copy">Queue last synced <time dateTime={currentQueue.updatedAt.toISOString()}>{queueSyncTime.format(currentQueue.updatedAt)} PHT</time></p>}
            </div>}
            {openQueue && !isPlanning && queueFilters}
            {openQueue && !isPlanning ? <details className="border-t border-line pt-2">
              <summary className="cursor-pointer py-2 text-sm font-semibold text-brand-blue">Event details and verification</summary>
              {eventFacts}
            </details> : eventFacts}

            {qrSelectionRequired && <p role="status" className="text-sm leading-6 text-copy">The linked event is unavailable for QR verification. Choose an open QR-enabled event to continue.</p>}
            {(showQueueQr || showQueueManual) && <div className="flex flex-wrap gap-2" role="group" aria-label="Verification for this event">
              {showQueueQr && <button type="button" disabled={queueBusy} onClick={() => onNavigate(`${qrPath}?distribution=${encodeURIComponent(selectedId)}`)} className="ga-btn-primary"><Icon name="qr" className="size-4" />{isAdmin ? 'Verify QR claims' : 'Open QR verification'}</button>}
              {showQueueManual && <button type="button" disabled={queueBusy} onClick={() => onNavigate(`/manual-verification?distribution=${encodeURIComponent(selectedId)}`)} className="ga-btn-secondary"><Icon name="idCard" className="size-4" />Open manual identity review</button>}
            </div>}
          </section>

          {isPlanning && selectedDistribution && (
            <nav aria-label="Scheduler sections" className="mt-5 grid gap-2 sm:grid-cols-3">
              {[
                ['scheduler-slots', 'calendar', 'Time slots and capacity', slotCount === null ? 'View session plan' : `${slotCount} time slots`],
                ['scheduler-assignment', 'beneficiaries', 'Assign appointments', openQueue ? 'Review assignments' : Number.isInteger(remainingCount) ? `${remainingCount} waiting for assignment` : 'View assignment options'],
                ['queue-heading', 'queue', 'Assigned schedules', scheduleCounts ? `${scheduleCounts.SCHEDULED ?? 0} scheduled` : 'View appointments'],
              ].map(([id, icon, label, detail]) => (
                <a key={id} href={`#${id}`} className="ga-card flex min-h-16 items-center gap-3 p-3 text-left text-ink hover:border-brand-blue focus-visible:outline-2 focus-visible:outline-brand-blue">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-info-soft text-brand-blue"><Icon name={icon} className="size-5" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{label}</span><span className="block text-sm text-muted-copy">{detail}</span></span>
                  <Icon name="arrowRight" className="size-4 shrink-0 text-brand-blue" />
                </a>
              ))}
            </nav>
          )}

          {(!openQueue || isPlanning) && serviceSessions}

          {view === 'queue' ? (
            <>
            {!isPlanning && selectedDistribution && <div className="mt-5"><DistributionActivity entries={activity} claimLink={claimId => {
              const href = `/claim-accountability?distribution=${encodeURIComponent(selectedId)}&claim=${encodeURIComponent(claimId)}`
              return <a href={href} className="ga-admin-link" onClick={event => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                onNavigate(href)
              }}>View claim</a>
            }} /></div>}
            {isPlanning ? <section id="scheduler-assignment" tabIndex={-1} aria-labelledby="scheduler-assignment-title" className="ga-card mt-6 scroll-mt-28">
              <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-5 sm:p-6">
                <div className="min-w-0 flex-1 basis-72">
                  <h2 id="scheduler-assignment-title" className="text-lg font-extrabold text-ink">Assign appointments</h2>
                  <p className="mt-2 text-sm leading-6 text-muted-copy">{assignmentHint}</p>
                </div>
                {isAdmin && draftScheduling && <button type="button" disabled={queueBusy} onClick={() => onNavigate(`/distributions/manage?event=${encodeURIComponent(selectedId)}&stage=beneficiaries`)} className="ga-btn-secondary">Review allocations</button>}
              </header>
              {draftScheduling && <div className="space-y-4 p-5 sm:p-6">
                {aiDraft}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm leading-6 text-copy">Slot rules assign to the earliest eligible time with room.</p>
                  <button type="button" disabled={!canAssign || !remainingCount} onClick={generateSchedules} className="ga-btn-secondary">{isScheduleBusy ? 'Please wait…' : 'Auto-assign by slot rules'}</button>
                </div>
                {assignmentError && <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-brand-red">{assignmentError}</p>}
              </div>}
            </section> : <>
              {aiDraft && <div className="mt-6">{aiDraft}</div>}
              {scheduleSms && <div className="mt-5">{scheduleSms}</div>}
              {assignmentError && <p role="alert" className="mt-5 rounded-lg bg-danger-soft p-3 text-sm text-brand-red">{assignmentError}</p>}
            </>}
            <QueueView
              queue={currentQueue}
              role={session.user.role}
              onNavigate={onNavigate}
              distribution={selectedDistribution}
              queueError={queueError}
              isLoading={isLoadingQueue}
              isScheduleBusy={isScheduleBusy}
              canManageSchedules={canManageSchedules}
              canAssign={canAssign}
              page={page}
              filters={openQueue && !isPlanning ? null : queueFilters}
              filtered={Boolean(search || status || searchInput)}
              onGenerate={isPlanning ? undefined : generateSchedules}
              onReschedule={beginReschedule}
              onScheduleAction={setScheduleAction}
              onPageChange={(nextPage) => { setPage(nextPage); setIsLoadingQueue(true) }}
              onRetry={() => { setQueueError(''); setIsLoadingQueue(true); setQueueReload((count) => count + 1) }}
              scheduleNotice={scheduleNotice}
              planning={isPlanning}
              scheduleSms={isPlanning && scheduleSms}
            />
            {openQueue && !isPlanning && serviceSessions}
            </>
          ) : selectedDistribution && (
            <QrVerificationView
              role={session.user.role}
              distribution={selectedDistribution}
              qrToken={qrToken}
              setQrToken={(value) => { setQrToken(value); setQrPreview(null); setVerificationError(null); setVerificationResult(null); if (pendingAttempt?.qrToken !== value.trim()) setPendingAttempt(null) }}
              error={verificationError}
              preview={qrPreview}
              result={verificationResult}
              isPreviewing={isPreviewing}
              isVerifying={isVerifying}
              onSubmit={previewQr}
              onCameraScan={previewToken}
              onConfirm={() => verifyToken(qrToken)}
              onReset={() => { setQrToken(''); setQrPreview(null); setVerificationError(null); setVerificationResult(null); setPendingAttempt(null) }}
              onNavigate={onNavigate}
            />
          )}
          <ConfirmationDialog
            open={Boolean(scheduleAction)}
            title={scheduleAction?.kind === 'cancel' ? 'Cancel this beneficiary schedule?' : 'Reactivate this beneficiary schedule?'}
            description={scheduleAction?.kind === 'cancel' ? 'The beneficiary will leave the active queue and the slot capacity will be released.' : 'The beneficiary will return to this session if capacity and service-area rules still allow it.'}
            actionLabel={scheduleAction?.kind === 'cancel' ? 'Cancel schedule' : 'Reactivate schedule'}
            destructive={scheduleAction?.kind === 'cancel'}
            onCancel={() => setScheduleAction(null)}
            onConfirm={confirmScheduleAction}
          />
          {reschedule && <RescheduleDialog schedule={reschedule.schedule} slots={reschedule.slots} onClose={() => setReschedule(null)} onSave={confirmReschedule} />}
          {capacitySlot && selectedDistribution?.status === 'DRAFT' && <SlotCapacityDialog slot={capacitySlot} onSave={saveCapacity} onClose={() => setCapacitySlot(null)} />}
        </>
      )}
    </DashboardShell>
  )
}

function RescheduleDialog({ schedule, slots, onClose, onSave }) {
  const dialogRef = useRef(null)
  const [slotId, setSlotId] = useState(slots[0]?.slotId ?? '')
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const errorRef = useRef(null)

  useEffect(() => { dialogRef.current?.showModal() }, [])

  async function submit(event) {
    event.preventDefault()
    setIsSaving(true)
    setError('')
    try { await onSave(slotId) } catch (requestError) {
      setError(getAuthErrorMessage(requestError))
      requestAnimationFrame(() => errorRef.current?.focus())
    } finally { setIsSaving(false) }
  }

  return (
    <dialog ref={dialogRef} onCancel={(event) => { event.preventDefault(); if (!isSaving) dialogRef.current?.close() }} onClose={onClose} aria-labelledby="reschedule-title" className="m-auto w-[min(38rem,calc(100%-2rem))] rounded-2xl border border-line bg-white p-0 text-ink shadow-lg backdrop:bg-slate-950/60 backdrop:backdrop-blur-[3px]">
      <form onSubmit={submit} className="p-6 sm:p-7">
        <div className="flex items-start justify-between gap-5"><div><p className="ga-eyebrow">Change session</p><h2 id="reschedule-title" className="mt-2 text-2xl font-extrabold">Move {beneficiaryName(schedule.beneficiary)}</h2><p className="mt-2 text-sm leading-6 text-muted-copy">Choose another available session in this distribution event. Capacity and service-area coverage are checked again before saving.</p></div><button type="button" disabled={isSaving} onClick={() => dialogRef.current?.close()} aria-label="Close reschedule dialog" className="grid size-11 shrink-0 place-items-center rounded-lg border border-line text-copy hover:bg-slate-50"><Icon name="close" /></button></div>
        <label htmlFor="reschedule-slot" className="ga-label mt-6 block">Available session</label>
        <select id="reschedule-slot" required value={slotId} onChange={(event) => setSlotId(event.target.value)} className="ga-input mt-2 cursor-pointer">{slots.map((slot) => <option key={slot.slotId} value={slot.slotId}>{slot.sessionLabel} · {dateFormatter.format(new Date(slot.slotStart))} · {timeFormatter.format(new Date(slot.slotStart))}–{timeFormatter.format(new Date(slot.slotEnd))} PHT</option>)}</select>
        {error && <p ref={errorRef} tabIndex={-1} role="alert" className="mt-4 rounded-lg border border-red-200 bg-danger-soft p-4 text-sm text-brand-red">{error}</p>}
        <div className="mt-6 flex flex-col-reverse gap-3 border-t border-line pt-5 sm:flex-row sm:justify-end"><button type="button" disabled={isSaving} onClick={() => dialogRef.current?.close()} className="ga-btn-secondary">Keep current session</button><button type="submit" disabled={isSaving || !slotId} className="ga-btn-primary">{isSaving ? <LoadingLabel>Moving...</LoadingLabel> : 'Move beneficiary'}</button></div>
      </form>
    </dialog>
  )
}

function ScheduleActions({ schedule, busy, rescheduleLabel, onReschedule, onScheduleAction }) {
  if (!['SCHEDULED', 'CANCELLED'].includes(schedule.status)) return null
  return (
    <div className="flex flex-wrap gap-2">
      {schedule.status === 'SCHEDULED' && <button type="button" disabled={busy} onClick={() => onReschedule(schedule)} className="min-h-11 rounded-lg border border-line px-3 text-sm font-bold text-brand-blue hover:bg-info-soft">{rescheduleLabel}</button>}
      <button type="button" disabled={busy} onClick={() => onScheduleAction({ kind: schedule.status === 'CANCELLED' ? 'reactivate' : 'cancel', schedule })} className={`min-h-11 rounded-lg border px-3 text-sm font-bold ${schedule.status === 'CANCELLED' ? 'border-blue-200 text-brand-blue hover:bg-info-soft' : 'border-red-200 text-brand-red hover:bg-danger-soft'}`}>{schedule.status === 'CANCELLED' ? 'Reactivate' : 'Cancel'}</button>
    </div>
  )
}

function QueueRowActions({ schedule, distribution, role, canEdit, isDraft, busy, planning, onNavigate, onReschedule, onScheduleAction }) {
  const action = queueNextAction(schedule, distribution, role)
  const manualHref = queueManualReviewHref(schedule, distribution, role)
  const options = [action, manualHref && action?.href !== manualHref && { label: 'Manual identity review', href: manualHref }].filter(Boolean)
  return <div className="flex flex-col items-start gap-1 md:items-end">
    {!isDraft && (options.length ? options.map(({ label, href }) => <a key={href} href={href} className="ga-admin-link inline-flex min-h-11 items-center" onClick={(event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      onNavigate(href)
    }}>{label}</a>) : <span className="text-xs text-muted-copy">{schedule.status === 'SCHEDULED' ? 'Awaiting authorized verification' : 'No claim action'}</span>)}
    {canEdit && <ScheduleActions schedule={schedule} busy={busy} rescheduleLabel={planning ? 'Reschedule' : 'Move'} onReschedule={onReschedule} onScheduleAction={onScheduleAction} />}
  </div>
}

function QueueFilters({ searchInput, filtered, setSearchInput, status, onFilter, onClear, onStatusChange }) {
  const searchRef = useRef(null)
  return (
    <form aria-label="Find beneficiary schedules" onSubmit={onFilter} className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_13rem] xl:grid-cols-[minmax(0,1fr)_13rem_auto]">
      <div className="min-w-0"><label htmlFor="queue-search" className="ga-label">Search beneficiary or queue number</label><div className="relative mt-2"><Icon name="search" className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-copy" /><input ref={searchRef} id="queue-search" type="search" autoComplete="off" value={searchInput} onChange={(event) => setSearchInput(event.target.value)} maxLength="100" placeholder="Name or queue number" className="ga-input pl-11" /></div></div>
      <div className="min-w-0"><label htmlFor="queue-status" className="ga-label">Filter by queue status</label><select id="queue-status" value={status} onChange={(event) => onStatusChange(event.target.value)} className="ga-input mt-2 cursor-pointer font-semibold">{queueStatuses.map((value) => <option key={value || 'ALL'} value={value}>{value ? humanize(value) : 'All statuses'}</option>)}</select></div>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 xl:col-span-1 xl:self-end"><button type="submit" className="ga-btn-primary"><Icon name="search" className="size-4" />Search</button>{filtered && <button type="button" onClick={() => { onClear(); searchRef.current?.focus() }} className="ga-btn-secondary"><Icon name="close" className="size-4" />Clear filters</button>}</div>
    </form>
  )
}

function QueueView({ distribution, queue, role, onNavigate, queueError, isLoading, isScheduleBusy, canManageSchedules, canAssign, page, filtered, filters, onGenerate, onReschedule, onScheduleAction, onPageChange, onRetry, scheduleNotice, planning, scheduleSms }) {
  const counts = queue?.summary.countsByStatus ?? {}
  const isDraft = distribution?.status === 'DRAFT'
  const canEditAppointment = schedule => canManageSchedules && (isDraft
    || (distribution.status === 'OPEN' && distribution.deliveryMode !== 'SIMULATED_WALLET' && schedule.status === 'SCHEDULED'))

  return (
    <section className="mt-6" aria-labelledby="queue-heading">
      {isDraft && canManageSchedules && onGenerate && (
        <div className="ga-card mb-5 flex flex-col gap-5 border-l-4 border-l-brand-blue p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-4">
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-info-soft text-brand-blue"><Icon name="queue" /></span>
            <div><p className="ga-eyebrow">Schedule planning</p><h2 className="mt-1 text-lg font-extrabold text-ink">Assign beneficiaries within approved capacity</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-muted-copy">Automated assignment creates first-time appointments in the earliest available session. To return a cancelled beneficiary to the queue, choose Reactivate on their existing schedule below.</p></div>
          </div>
          <button type="button" disabled={!canAssign || !queue?.summary.schedulableAllocationCount} onClick={onGenerate} className="ga-btn-primary shrink-0">{isScheduleBusy ? <LoadingLabel>Assigning...</LoadingLabel> : 'Assign remaining'}</button>
        </div>
      )}

      {scheduleNotice && <div role="status" className="mb-5 rounded-xl border border-emerald-200 bg-success-soft p-4 text-sm font-semibold text-brand-green">{scheduleNotice}</div>}

      <dl className="ga-admin-summary grid grid-cols-2 lg:grid-cols-4" aria-label="Queue summary">
        {[
          ['Scheduled', counts.SCHEDULED ?? 0, 'pending'],
          ['Checked in', counts.CHECKED_IN ?? 0, 'success'],
          ['Missed', counts.MISSED ?? 0, 'neutral'],
          ['Cancelled', counts.CANCELLED ?? 0, 'neutral'],
        ].map(([label, value, tone]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={`text-2xl font-semibold tabular-nums ${tone === 'success' ? 'text-brand-green' : tone === 'pending' ? 'text-brand-amber' : 'text-ink'}`}>{queue && !queueError ? value : '—'}</dd>
          </div>
        ))}
      </dl>

      <div className="ga-card mt-6 overflow-hidden">
        <div className="border-b border-line p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="queue-heading" tabIndex={-1} className="scroll-mt-28 text-xl font-extrabold text-ink">{planning ? 'Assigned schedules' : isDraft ? 'Beneficiary schedules' : 'Beneficiary queue'}</h2>
              {planning && <p className="mt-2 text-sm text-muted-copy">Find an appointment to reschedule it or open the schedule SMS form.</p>}
            </div>
            {scheduleSms}
          </div>
          {filters}
        </div>

        <div className="p-4 sm:p-6">
          {isLoading ? <QueueSkeleton /> : queueError ? (
            <div className="rounded-lg border border-amber-200 bg-warning-soft p-5" role="alert"><p className="font-bold text-ink">Unable to load schedules</p><p className="mt-2 text-sm text-muted-copy">{queueError}</p><button type="button" onClick={onRetry} className="ga-btn-primary mt-4">Try again</button></div>
          ) : !queue ? <QueueSkeleton /> : queue.schedules.length === 0 ? (
            <div className="flex items-start gap-3 rounded-lg border border-line bg-slate-50 p-5"><span className="grid size-10 shrink-0 place-items-center rounded-lg bg-white text-brand-blue"><Icon name={filtered ? 'search' : 'calendar'} /></span><div className="min-w-0"><h3 className="font-semibold text-ink">No schedules found</h3><p className="mt-2 text-sm leading-6 text-copy">{filtered ? 'Try another name or queue number, or clear the filters to see the full queue.' : isDraft ? planning ? 'Appointments appear here after you save an AI draft or auto-assign by slot rules.' : 'Allocate approved beneficiaries and assign the remaining schedules before opening this event.' : 'No beneficiary schedules are available for this event. Ask your administrator to review the event records.'}</p></div></div>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <caption className="sr-only">Beneficiary distribution schedules</caption>
                  <thead><tr className="border-b border-line text-xs uppercase tracking-[0.08em] text-muted-copy"><th scope="col" className="px-3 py-3">Queue</th><th scope="col" className="px-3 py-3">Beneficiary</th><th scope="col" className="px-3 py-3">Time slot</th><th scope="col" className="px-3 py-3">Status</th>{canManageSchedules && <th scope="col" className="px-3 py-3 text-right">Actions</th>}</tr></thead>
                  <tbody className="divide-y divide-line">{queue.schedules.map((schedule) => <tr key={schedule.scheduleId}><td className="px-3 py-4"><p className="text-lg font-black text-brand-navy">#{schedule.queueNumber}</p><p className="mt-1 text-xs text-muted-copy">{schedule.assignmentMethod === 'AUTOMATED_RULES' || schedule.assignedByAi ? 'Automatically assigned' : 'Staff assigned'}</p></td><td className="px-3 py-4"><p className="font-bold text-ink">{beneficiaryName(schedule.beneficiary)}</p><p className="mt-1 text-xs text-muted-copy">{schedule.beneficiary.sitioPurok ?? schedule.beneficiary.barangay?.barangayName}</p><ClaimProgress claim={schedule.claim} deliveryMode={distribution.deliveryMode} /></td><td className="px-3 py-4"><p className="font-semibold text-ink">{schedule.slot.sessionLabel}</p><p className="mt-1 text-xs text-muted-copy">{dateFormatter.format(new Date(schedule.slot.slotStart))} · {timeFormatter.format(new Date(schedule.slot.slotStart))}–{timeFormatter.format(new Date(schedule.slot.slotEnd))}</p><p className="mt-1 text-xs text-muted-copy">{schedule.slot.location}</p></td><td className="px-3 py-4"><StatusBadge status={schedule.status} /></td>{canManageSchedules && <td className="px-3 py-4 text-right"><QueueRowActions schedule={schedule} distribution={distribution} role={role} canEdit={canEditAppointment(schedule)} isDraft={isDraft} busy={isScheduleBusy} planning={planning} onNavigate={onNavigate} onReschedule={onReschedule} onScheduleAction={onScheduleAction} /></td>}</tr>)}</tbody>
                </table>
              </div>
              <ul className="divide-y divide-line md:hidden" aria-label="Beneficiary distribution schedules">
                {queue.schedules.map((schedule) => (
                  <li key={schedule.scheduleId} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-36">
                        <p className="text-sm font-semibold tabular-nums text-brand-blue">Queue #{schedule.queueNumber}</p>
                        <p className="mt-1 font-bold text-ink [overflow-wrap:anywhere]">{beneficiaryName(schedule.beneficiary)}</p>
                        <p className="mt-1 text-xs leading-5 text-muted-copy [overflow-wrap:anywhere]">{schedule.beneficiary.sitioPurok ?? schedule.beneficiary.barangay?.barangayName}</p>
                      </div>
                      <div><span className="sr-only">Queue status </span><StatusBadge status={schedule.status} /></div>
                    </div>
                    <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-2 border-y border-line py-2.5 text-sm leading-5">
                      <dt className="font-semibold text-muted-copy">Appointment</dt>
                      <dd className="min-w-0 [overflow-wrap:anywhere]">
                        <p className="font-semibold text-ink">{timeFormatter.format(new Date(schedule.slot.slotStart))}–{timeFormatter.format(new Date(schedule.slot.slotEnd))}</p>
                        <p className="mt-1 text-xs text-copy">{dateFormatter.format(new Date(schedule.slot.slotStart))} · {schedule.slot.sessionLabel}</p>
                        <p className="mt-1 text-xs text-copy">{schedule.slot.location}</p>
                      </dd>
                    </dl>
                    <div className="pt-2">
                      <ClaimProgress claim={schedule.claim} deliveryMode={distribution.deliveryMode} />
                      {canManageSchedules && <QueueRowActions schedule={schedule} distribution={distribution} role={role} canEdit={canEditAppointment(schedule)} isDraft={isDraft} busy={isScheduleBusy} planning={planning} onNavigate={onNavigate} onReschedule={onReschedule} onScheduleAction={onScheduleAction} />}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-5 flex items-center justify-between border-t border-line pt-4"><p className="text-xs font-semibold text-muted-copy">Page {queue.pagination.page} of {Math.max(queue.pagination.totalPages, 1)}</p><div className="flex gap-2"><button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="min-h-11 cursor-pointer rounded-lg border border-line px-4 text-sm font-bold text-copy disabled:cursor-not-allowed disabled:opacity-50">Previous</button><button type="button" disabled={page >= queue.pagination.totalPages} onClick={() => onPageChange(page + 1)} className="min-h-11 cursor-pointer rounded-lg border border-line px-4 text-sm font-bold text-copy disabled:cursor-not-allowed disabled:opacity-50">Next</button></div></div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function QrCameraDialog({ onClose, onDetected }) {
  const { devices, deviceId, setDeviceId, refresh } = useCameraDevices()
  const dialogRef = useRef(null)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const frameRef = useRef(0)
  const requestRef = useRef(0)
  const unwatchRef = useRef(null)
  const onDetectedRef = useRef(onDetected)
  const [state, setState] = useState('starting')
  const [error, setError] = useState('')
  const [activeLabel, setActiveLabel] = useState('')

  useEffect(() => { onDetectedRef.current = onDetected }, [onDetected])

  const stopCamera = useCallback(() => {
    requestRef.current += 1
    cancelAnimationFrame(frameRef.current)
    unwatchRef.current?.()
    unwatchRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setActiveLabel('')
    if (videoRef.current) videoRef.current.srcObject = null
  }, [])

  const close = useCallback((returnValue = '') => {
    stopCamera()
    dialogRef.current?.close(returnValue)
  }, [stopCamera])

  const startCamera = useCallback(async () => {
    setError('')
    stopCamera()
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('error')
      setError('Camera access is unavailable. Use HTTPS or localhost, check camera permissions, and connect a webcam.')
      return
    }

    const requestId = requestRef.current
    setState('starting')
    try {
      const detector = await createQrDetector()
      if (requestId !== requestRef.current) return
      const stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(deviceId, 'environment'))
      if (requestId !== requestRef.current || !videoRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      unwatchRef.current = watchCameraDisconnection(stream, () => {
        stopCamera()
        setState('error')
        setError('The camera disconnected. Reconnect the USB webcam or choose another camera, then retry.')
        void refresh()
      })
      void refresh()
      videoRef.current.srcObject = stream
      await videoRef.current.play()
      if (requestId !== requestRef.current) return

      let lastScanAt = 0
      let ready = false
      const scan = async (timestamp) => {
        if (requestId !== requestRef.current || !videoRef.current) return
        if (videoRef.current.readyState < 2 || !videoRef.current.videoWidth) {
          frameRef.current = requestAnimationFrame(scan)
          return
        }
        if (!ready) {
          ready = true
          setState('scanning')
          setActiveLabel(stream.getVideoTracks()[0]?.label || '')
        }
        if (timestamp - lastScanAt < 120) { frameRef.current = requestAnimationFrame(scan); return }
        lastScanAt = timestamp
        try {
          const detections = await detector.detect(videoRef.current)
          if (requestId !== requestRef.current) return
          const value = detections.find((item) => item.rawValue?.trim())?.rawValue.trim()
          if (value) {
            stopCamera()
            dialogRef.current?.close()
            onDetectedRef.current(value)
            return
          }
          frameRef.current = requestAnimationFrame(scan)
        } catch {
          if (requestId !== requestRef.current) return
          stopCamera()
          setState('error')
          setError('The camera feed could not be read. Try again, improve the lighting, or use the handheld scanner.')
        }
      }
      frameRef.current = requestAnimationFrame(scan)
    } catch (cameraError) {
      if (requestId !== requestRef.current) return
      stopCamera()
      setState('error')
      setError(cameraErrorMessage(cameraError))
    }
  }, [stopCamera, deviceId, refresh])

  useEffect(() => {
    dialogRef.current?.showModal()
    frameRef.current = requestAnimationFrame(startCamera)
    return stopCamera
  }, [startCamera, stopCamera])

  return (
    <dialog ref={dialogRef} aria-labelledby="qr-camera-title" aria-describedby="qr-camera-description" onCancel={(event) => { event.preventDefault(); close() }} onClose={(event) => onClose(event.currentTarget.returnValue)} className="m-auto max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100%-2rem))] overflow-y-auto rounded-xl border border-line bg-white p-0 text-ink shadow-lg backdrop:bg-slate-950/60">
      <div className="flex items-start justify-between gap-5 border-b border-line p-5 sm:p-6">
        <div><p className="ga-eyebrow">QR camera scanner</p><h2 id="qr-camera-title" className="mt-1 text-xl font-bold">Scan the beneficiary QR card</h2><p id="qr-camera-description" className="mt-2 text-sm leading-6 text-muted-copy">Hold a printed card or phone QR steady in the guide. You will review the beneficiary before confirming check-in.</p></div>
        <button type="button" onClick={() => close()} aria-label="Close QR camera" className="grid size-11 shrink-0 place-items-center rounded-lg border border-line text-copy transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue"><Icon name="close" /></button>
      </div>
      <div className="p-5 sm:p-6">
        <CameraDeviceSelect id="qr-camera-device" devices={devices} deviceId={deviceId} activeLabel={activeLabel} onChange={setDeviceId} />
        <div className="relative mx-auto aspect-[4/3] min-h-48 w-full max-w-[66.67dvh] overflow-hidden rounded-lg bg-slate-950">
          <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera preview for QR scanning" className={`h-full w-full object-contain ${state === 'scanning' ? 'block' : 'hidden'}`} />
          {state !== 'scanning' && <div className="absolute inset-0 grid place-items-center px-6 text-center text-white"><div><Icon name="camera" className="mx-auto size-8 text-slate-300" /><p className="mt-3 font-semibold">{state === 'starting' ? 'Starting camera…' : state === 'idle' ? 'Camera stopped' : 'Camera unavailable'}</p><p className="mt-2 text-sm text-slate-300">{state === 'starting' ? 'Allow camera access if your browser asks.' : state === 'idle' ? 'Start the camera when the QR card is ready.' : 'Check the message below to continue.'}</p></div></div>}
          {state === 'scanning' && <><div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 aspect-square h-2/3 -translate-x-1/2 -translate-y-1/2 border-2 border-white/90" /><span className="absolute left-3 top-3 rounded-md bg-slate-950/85 px-3 py-1.5 text-xs font-semibold text-white">Scanning for QR</span></>}
        </div>
        <p role="status" aria-live="polite" className="mt-3 min-h-6 text-sm text-copy">{state === 'scanning' ? 'Camera ready. Keep the full QR visible and avoid glare.' : state === 'starting' ? 'Waiting for the camera. No credential has been read.' : state === 'idle' ? 'Scanning is paused. No check-in has been recorded.' : 'Scanning stopped. No check-in has been recorded.'}</p>
        {error && <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-danger-soft p-4"><p className="font-bold text-brand-red">Camera scan unavailable</p><p className="mt-1 text-sm leading-6 text-copy">{error}</p></div>}
        <div className="mt-5 flex flex-wrap gap-3 sm:justify-end">
          <button type="button" onClick={() => close('handheld')} className="ga-btn-secondary">Use handheld scanner</button>
          {['starting', 'scanning'].includes(state)
            ? <button type="button" onClick={() => { stopCamera(); setState('idle'); setError('') }} className="ga-btn-secondary">Stop camera</button>
            : <button type="button" onClick={startCamera} className="ga-btn-primary"><Icon name="camera" className="size-4" />{state === 'error' ? 'Retry camera' : 'Start camera'}</button>}
        </div>
      </div>
    </dialog>
  )
}

function QrVerificationView({ role, distribution, qrToken, setQrToken, error, preview, result, isPreviewing, isVerifying, onSubmit, onCameraScan, onConfirm, onReset, onNavigate }) {
  const inputRef = useRef(null)
  const confirmRef = useRef(null)
  const resultRef = useRef(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const cameraButtonRef = useRef(null)
  const handheldRequestedRef = useRef(false)
  const duplicateError = ['QR_TOKEN_ALREADY_USED', 'DUPLICATE_CLAIM'].includes(error?.code)
  const biometricRequired = error?.code === 'BIOMETRIC_REQUIRED_BEFORE_QR'
  const pendingFace = error?.code === 'QR_FACE_CHECK_PENDING'
  const cashPickup = distribution?.deliveryMode === 'PHYSICAL_CASH'
  const errorClaimHref = error?.claimId ? `/claim-accountability?${new URLSearchParams({ distribution: distribution.distributionId, claim: error.claimId })}` : ''
  const isAdmin = role === 'SYSTEM_ADMIN'
  const isFacilitator = role === 'BARANGAY_FACILITATOR'
  const faceVerificationPath = `/biometrics?${new URLSearchParams({
    view: 'verify', distribution: distribution.distributionId,
    ...(error?.beneficiaryId ? { beneficiary: error.beneficiaryId } : {}),
  })}`
  const needsBiometric = result?.nextRequiredVerification === 'BIOMETRIC'
  const previewNeedsFace = preview?.nextRequiredVerification === 'BIOMETRIC'
  const claim = result?.claim
  const currentStep = result ? 3 : preview ? 2 : 1
  const busy = isPreviewing || isVerifying

  useEffect(() => {
    if (cameraOpen || busy) return
    if (result) resultRef.current?.focus()
    else if (preview) confirmRef.current?.focus()
    else {
      const target = handheldRequestedRef.current ? inputRef.current : cameraButtonRef.current ?? inputRef.current
      target?.focus({ preventScroll: true })
      handheldRequestedRef.current = false
    }
  }, [busy, cameraOpen, preview, result])

  return (
    <div className="mt-6">
      <ol aria-label="QR verification progress" className="ga-card grid grid-cols-3 overflow-hidden">
        {[isAdmin ? 'Enter credential' : 'Scan credential', 'Review identity', 'Record verification'].map((label, index) => {
          const step = index + 1
          const complete = currentStep > step
          const active = currentStep === step
          return (
            <li key={label} aria-current={active ? 'step' : undefined} className={`flex min-w-0 items-center gap-2 border-r border-line px-3 py-3 last:border-r-0 sm:gap-3 sm:px-5 ${active ? 'bg-info-soft text-brand-blue' : 'bg-white text-muted-copy'}`}>
              <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-black ${complete ? 'bg-brand-green text-white' : active ? 'bg-brand-blue text-white' : 'border border-line bg-slate-50'}`}>{complete ? <Icon name="check" className="size-4" strokeWidth={2.5} /> : step}</span>
              <span className="text-xs font-bold sm:text-sm"><span className="sm:hidden">{[isAdmin ? 'Enter' : 'Scan', 'Review', 'Record'][index]}</span><span className="hidden sm:inline">{label}</span></span>
            </li>
          )
        })}
      </ol>

      <div className="mt-5 grid items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(22rem,0.85fr)]">
        <section className="ga-card overflow-hidden" aria-labelledby="verification-form-heading">
          <header className="border-b border-line p-5 sm:p-7">
            <div>
              <h2 id="verification-form-heading" className="mt-1 text-2xl font-bold text-ink">{isAdmin ? 'Check a QR claim' : 'Review a beneficiary credential'}</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-copy">Reviewing a credential shows the beneficiary details. Confirm only after matching the person and their assigned event.</p>
            </div>
          </header>

          <div className="p-5 sm:p-7">
            <dl className="grid gap-4 rounded-xl border border-line bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <div><dt className="text-xs font-semibold text-muted-copy">Allowed verification</dt><dd className="mt-1 font-bold text-ink">{eventVerificationLabel(distribution)}</dd></div>
              <div><dt className="text-xs font-semibold text-muted-copy">Release handled by</dt><dd className="mt-1 font-bold text-ink">{['PHYSICAL_GOODS', 'PHYSICAL_CASH'].includes(distribution.deliveryMode) ? 'Barangay Facilitator' : 'DSWD Staff'}</dd></div>
            </dl>

            {distribution.verificationRequirement === 'QR_OR_BIOMETRIC' && <div className="mt-4 border-l-2 border-brand-blue bg-info-soft p-4 text-sm leading-6"><p>QR or live face match is enough for this event. Beneficiaries present their pass from the mobile app.</p>{!isAdmin && !result && <button type="button" disabled={busy} onClick={() => onNavigate(`/biometrics?view=verify&distribution=${encodeURIComponent(distribution.distributionId)}${preview?.beneficiary ? `&beneficiary=${encodeURIComponent(preview.beneficiary.beneficiaryId)}` : ''}`)} className="ga-btn-secondary mt-3"><Icon name="biometrics" className="size-4" />Use face match instead</button>}</div>}

            {distribution.verificationRequirement === 'QR_AND_BIOMETRIC' && !result && !preview && <div className="mt-4 border-l-2 border-brand-blue bg-info-soft p-4 text-sm leading-6">
              <p>Save the beneficiary’s QR check, then complete a live face check before releasing assistance.</p>
              {isAdmin ? <p className="mt-1">Ask DSWD Staff or the assigned Barangay Facilitator to complete the face check.</p>
                : <button type="button" disabled={busy} onClick={() => onNavigate(faceVerificationPath)} className="ga-btn-secondary mt-3"><Icon name="biometrics" className="size-4" />Open live face verification</button>}
            </div>}
            {!isAdmin && manualVerificationAllowed(distribution) && !result && !preview && <button type="button" disabled={busy} onClick={() => onNavigate(`/manual-verification?distribution=${encodeURIComponent(distribution.distributionId)}`)} className="ga-btn-secondary mt-4">Use permitted manual identity review</button>}

            <form onSubmit={onSubmit} className="mt-6" aria-busy={busy}>
              {isAdmin ? <>
                {!preview && !result && <button type="button" disabled={busy} onClick={() => setCameraOpen(true)} className="ga-btn-primary mb-4">Scan mobile pass with camera</button>}
                <label htmlFor="admin-qr-credential" className="ga-label">QR credential</label>
                <div className="relative mt-2"><Icon name="qr" className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-copy" /><input ref={inputRef} id="admin-qr-credential" type="password" autoComplete="off" spellCheck="false" maxLength="512" required placeholder="Paste the full QR credential" value={qrToken} onChange={(event) => setQrToken(event.target.value)} disabled={busy || Boolean(preview) || Boolean(result)} aria-describedby={`admin-qr-hint${error ? ' qr-token-error' : ''}`} aria-invalid={Boolean(error)} className="ga-input pl-11" /></div>
                <p id="admin-qr-hint" className="mt-2 text-sm leading-6 text-muted-copy">Paste the full backup credential printed on the beneficiary’s QR card. A claim reference or beneficiary number will not work.</p>
                {!preview && !result && <button type="submit" disabled={busy || !qrToken.trim()} className="ga-btn-primary mt-4">{isPreviewing ? <LoadingLabel>Checking credential...</LoadingLabel> : 'Review QR claim'}</button>}
              </> : <>
              <button ref={cameraButtonRef} type="button" disabled={busy || Boolean(preview) || Boolean(result)} onClick={() => setCameraOpen(true)} className="ga-btn-primary w-full py-3.5 text-base"><Icon name="camera" className="size-5" /> Scan with this device’s camera</button>

              <div className="my-5 flex items-center gap-3 text-xs font-bold uppercase tracking-[0.1em] text-muted-copy"><span className="h-px flex-1 bg-line" /><span>or use a USB 2D QR scanner</span><span className="h-px flex-1 bg-line" /></div>

              <label htmlFor="qr-scanner-input" className="sr-only">USB QR scanner input</label>
              <div className={`relative flex min-h-24 items-center gap-4 rounded-xl border bg-white p-4 transition-shadow focus-within:border-brand-blue focus-within:ring-4 focus-within:ring-blue-100 ${error ? 'border-amber-400' : 'border-line'} ${preview || result ? 'opacity-60' : ''}`}>
                <input ref={inputRef} id="qr-scanner-input" name="qrToken" type="password" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck="false" maxLength="512" disabled={busy || Boolean(preview) || Boolean(result)} value={qrToken} onChange={(event) => setQrToken(event.target.value)} aria-describedby={`qr-scanner-hint${error ? ' qr-token-error' : ''}`} aria-invalid={Boolean(error)} className="absolute inset-0 z-10 size-full cursor-text opacity-0 disabled:cursor-not-allowed" />
                <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-lg bg-info-soft text-brand-blue"><Icon name="qr" /></span>
                <div className="min-w-0"><p className="font-bold text-ink">{isPreviewing ? 'Checking credential…' : qrToken ? 'Credential detected' : 'Use a USB 2D QR scanner'}</p><p id="qr-scanner-hint" className="mt-1 text-xs leading-5 text-muted-copy">Select this panel, then scan the beneficiary’s QR from a phone or printed credential.</p></div>
                <span className="ml-auto hidden shrink-0 rounded-full border border-emerald-200 bg-success-soft px-3 py-1 text-xs font-bold text-brand-green sm:inline-flex">No typing needed</span>
              </div>

              {qrToken && !preview && !result && <button type="submit" disabled={busy} className="ga-btn-secondary mt-3 w-full">{isPreviewing ? <LoadingLabel>Checking credential...</LoadingLabel> : 'Review detected QR'}</button>}
              </>}

              {error && <div id="qr-token-error" role="alert" className={`mt-4 rounded-lg border p-4 ${duplicateError ? 'border-red-200 bg-danger-soft' : 'border-amber-200 bg-warning-soft'}`}>
                <p className={`font-bold ${duplicateError ? 'text-brand-red' : 'text-brand-amber'}`}>{pendingFace ? 'Live face check required' : error.code === 'QR_TOKEN_ALREADY_USED' ? 'Claim already verified' : duplicateError ? 'Possible duplicate claim' : error.retryable ? 'Verification not confirmed' : biometricRequired ? 'Face verification required' : 'Credential not accepted'}</p>
                <p className="mt-1 text-sm leading-6 text-copy">{error.message}</p>
                {!pendingFace && <p className="mt-2 text-xs text-muted-copy">{error.retryable ? 'Retry the confirmation using the review shown here. The same confirmation will be reused.' : duplicateError ? 'Open the existing claim to check completed verification, release, and any review hold. Do not scan again to create another claim.' : biometricRequired ? 'Scan the same QR again after face verification.' : 'Check the selected event and use the beneficiary’s current QR credential. Used or expired credentials cannot be accepted.'}</p>}
                {pendingFace && !isAdmin ? <button type="button" onClick={() => onNavigate(faceVerificationPath)} className="ga-btn-secondary mt-3">Continue to live face check</button> : errorClaimHref && <a href={errorClaimHref} onClick={(event) => { event.preventDefault(); onNavigate(errorClaimHref) }} className="ga-admin-link mt-3 inline-flex min-h-11 items-center">Review existing claim</a>}
              </div>}
            </form>

            {!isAdmin && <details className="mt-5 rounded-xl border border-line bg-slate-50 p-4 text-sm">
              <summary className="cursor-pointer font-bold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue">Having trouble scanning?</summary>
              <ul className="mt-3 space-y-2 leading-6 text-muted-copy"><li>Increase screen brightness or flatten the printed QR card.</li><li>Use the camera or an authorized USB handheld scanner.</li><li>For a damaged or expired credential, check the appointment and pass status with staff.</li></ul>
            </details>}
          </div>
        </section>

        <aside className="space-y-6" aria-label="Verification review and result">
          {result ? (
            <section ref={resultRef} tabIndex={-1} aria-label="QR validation result" className={`rounded-xl border p-6 shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue ${result.verificationComplete ? 'border-emerald-200 bg-success-soft' : 'border-amber-200 bg-warning-soft'}`}>
              <span aria-hidden="true" className={`grid size-12 place-items-center rounded-full text-white ${result.verificationComplete ? 'bg-brand-green' : 'bg-brand-amber'}`}><Icon name={result.verificationComplete ? 'check' : 'info'} className="size-6" strokeWidth={2.5} /></span>
              <p className="mt-4 text-xs font-bold uppercase tracking-[0.1em] text-muted-copy">Verification recorded</p>
              {result.walletTransactionCreated && <p role="status" className="mt-2 font-bold">{cashPickup ? 'Cash pickup credit recorded' : 'Simulated wallet credit recorded'} · {result.ledgerReference}</p>}
              <h2 className="mt-1 text-xl font-bold text-ink">{result.verificationComplete ? 'Claim verification complete' : 'QR saved. Live face check required.'}</h2>
              <PickupIdentityChecks claim={claim} distribution={distribution} />
              <p className="mt-2 text-sm leading-6 text-copy">{result.walletTransactionCreated ? cashPickup ? 'The beneficiary can see the credit in My Assistance. Barangay staff record the cash handover at the pickup counter.' : 'The beneficiary can see the simulated credit in My Assistance.' : result.verificationComplete ? distribution.deliveryMode === 'PHYSICAL_GOODS' ? 'The assigned Barangay Facilitator records the goods handover.' : cashPickup ? 'DSWD records the approved cash credit. The assigned Barangay Facilitator then confirms the cash handover.' : 'DSWD records the simulated wallet credit.' : 'Next: DSWD or the assigned Barangay Facilitator completes the live face check. The claim remains pending until all identity checks pass.'}</p>
              <dl className="mt-5 space-y-3 border-t border-current/10 pt-4 text-sm"><div className="flex justify-between gap-4"><dt className="text-muted-copy">Beneficiary</dt><dd className="text-right font-bold text-ink">{beneficiaryName(claim?.beneficiary) || 'Verified beneficiary'}</dd></div><div className="flex justify-between gap-4"><dt className="text-muted-copy">Queue number</dt><dd className="font-bold tabular-nums text-ink">{claim?.schedule?.queueNumber ? `#${claim.schedule.queueNumber}` : 'Recorded'}</dd></div><div className="flex justify-between gap-4"><dt className="text-muted-copy">Claim status</dt><dd className="font-bold text-ink">{humanize(claim?.claimStatus)}</dd></div><div className="flex justify-between gap-4"><dt className="text-muted-copy">Claim reference</dt><dd className="max-w-48 truncate font-mono text-xs font-bold text-ink" title={claim?.claimId}>{claim?.claimId}</dd></div></dl>
              {needsBiometric && !isAdmin
                ? <button type="button" onClick={() => onNavigate(`/biometrics?view=verify&distribution=${encodeURIComponent(claim.distributionId)}&beneficiary=${encodeURIComponent(claim.beneficiaryId)}`)} className="ga-btn-primary mt-5 w-full">Continue to live face check <Icon name="arrowRight" /></button>
                : <button type="button" onClick={() => onNavigate(`/claim-accountability?distribution=${encodeURIComponent(distribution.distributionId)}&claim=${encodeURIComponent(claim.claimId)}`)} className="ga-btn-primary mt-5 w-full">{isFacilitator && result.verificationComplete && (distribution.deliveryMode === 'PHYSICAL_GOODS' || claim.cashCreditRecorded) ? 'Continue to physical handover' : 'View claim record'}<Icon name="arrowRight" /></button>}
              <button type="button" onClick={onReset} className="ga-btn-secondary mt-3 w-full">{isAdmin ? 'Check another QR claim' : 'Scan next beneficiary'}</button>
            </section>
          ) : preview ? (
            <section role="status" aria-live="polite" className="rounded-xl border border-blue-200 bg-white p-6 shadow-sm">
              <div className="flex items-center justify-between gap-3"><span className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-info-soft px-3 py-1.5 text-xs font-bold text-brand-blue"><Icon name="security" className="size-4" /> Review required</span><span className="text-xs font-bold text-brand-green">Credential valid</span></div>
              <h2 className="mt-5 text-2xl font-bold text-ink">{beneficiaryName(preview.beneficiary)}</h2>
              <div className="mt-3 rounded-lg border border-blue-200 bg-info-soft p-3 text-sm">
                <p className="text-copy">{distribution.title}</p>
                {preview.package ? <p className="mt-1 font-bold text-ink">{preview.package.quantity} {preview.package.unit} / {preview.package.name}</p>
                  : preview.amount != null && <p className="mt-1 font-bold text-ink">{new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(Number(preview.amount))} {cashPickup ? 'cash pickup' : 'simulated wallet credit'}</p>}
              </div>
              {preview.amount != null && <p className="mt-2 font-semibold">Approved allocation: PHP {preview.amount}{role === 'DSWD_STAFF' && (cashPickup ? ' · Confirming authorizes one cash pickup credit after the required identity checks.' : ' · Confirming authorizes one simulated credit after the required identity checks.')}</p>}
              <p className="mt-2 text-sm leading-6 text-copy">Match the person present with the name and queue number below before confirming.</p>
              <dl className="mt-5 divide-y divide-line rounded-xl border border-line bg-slate-50 px-4 text-sm">
                <div className="flex justify-between gap-4 py-3"><dt className="text-muted-copy">Queue number</dt><dd className="font-bold tabular-nums text-ink">#{preview.schedule.queueNumber}</dd></div>
                <div className="flex justify-between gap-4 py-3"><dt className="text-muted-copy">Service area</dt><dd className="text-right font-bold text-ink">{preview.beneficiary.sitioPurok || preview.beneficiary.barangay?.barangayName || 'Assigned barangay'}</dd></div>
                <div className="flex justify-between gap-4 py-3"><dt className="text-muted-copy">Session</dt><dd className="text-right font-bold text-ink">{preview.schedule.slot?.sessionLabel || 'Scheduled session'}</dd></div>
                <div className="flex justify-between gap-4 py-3"><dt className="text-muted-copy">Remaining after QR confirmation</dt><dd className="text-right font-bold text-ink">{previewNeedsFace ? 'Live face check' : 'No further identity checks'}</dd></div>
              </dl>
              <p className="mt-4 flex gap-3 rounded-lg border border-emerald-200 bg-success-soft p-4 text-sm leading-6 text-copy"><Icon name="info" className="mt-0.5 size-5 shrink-0 text-brand-green" /><span>No queue or claim record has changed yet. Confirmation is required.</span></p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2"><button type="button" disabled={isVerifying} onClick={onReset} className="ga-btn-secondary">Use a different QR</button><button ref={confirmRef} type="button" disabled={isVerifying} onClick={onConfirm} className="ga-btn-primary">{isVerifying ? <LoadingLabel>Recording verification...</LoadingLabel> : <><Icon name="check" /> {previewNeedsFace ? 'Save QR check' : isAdmin ? 'Confirm QR validation' : role === 'DSWD_STAFF' && preview.amount != null ? 'Confirm and authorize credit' : preview.checksInBeneficiary ? 'Confirm check-in' : 'Confirm QR verification'}</>}</button></div>
            </section>
          ) : isPreviewing ? (
            <section className="ga-card p-6" role="status">
              <h2 className="font-bold text-ink">Reviewing credential...</h2>
              <div aria-hidden="true" className="mt-4 space-y-4"><Skeleton className="h-7 w-56 max-w-full" /><div className="space-y-4 rounded-lg border border-line bg-slate-50 p-4">{[0, 1, 2, 3].map((index) => <div key={index} className="flex justify-between gap-3"><Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-32" /></div>)}</div><Skeleton className="h-11 w-full" /></div>
            </section>
          ) : (
            <section className="rounded-xl border border-dashed border-line bg-white p-7 text-center"><span aria-hidden="true" className="mx-auto grid size-12 place-items-center rounded-full bg-info-soft text-brand-blue"><Icon name="qr" className="size-6" /></span><h2 className="mt-4 font-bold text-ink">Beneficiary review</h2><p className="mt-2 text-sm leading-6 text-muted-copy">{isAdmin ? 'Enter a QR credential to see the beneficiary, queue number, and remaining checks here.' : 'Scan with the camera or USB scanner. Beneficiary details will appear here for review before check-in.'}</p></section>
          )}

          <section className="border-t border-line p-5"><h2 className="font-bold text-ink">Before confirming</h2><ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-copy"><li>Check the event, beneficiary name, and queue number.</li><li>Use the beneficiary’s current credential.</li><li>Complete any remaining identity check before release.</li></ul></section>
        </aside>
        {cameraOpen && <QrCameraDialog onDetected={onCameraScan} onClose={(returnValue) => { handheldRequestedRef.current = returnValue === 'handheld'; setCameraOpen(false) }} />}
      </div>
    </div>
  )
}

export default FacilitatorOperationsPage
