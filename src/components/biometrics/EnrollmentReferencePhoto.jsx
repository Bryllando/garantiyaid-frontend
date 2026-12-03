import { useEffect, useRef, useState } from 'react'
import { Icon } from '../ui/icon.jsx'

const imageLimit = 5 * 1024 * 1024
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]

export default function EnrollmentReferencePhoto({ photo, onChange, disabled }) {
  const fileInput = useRef(null)
  const pasteInput = useRef(null)
  const request = useRef(0)
  const [showPaste, setShowPaste] = useState(false)
  const [error, setError] = useState('')
  const url = photo?.url

  useEffect(() => () => { request.current += 1 }, [])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])

  function removePhoto() {
    request.current += 1
    onChange(null)
    setError('')
  }

  async function selectPhoto(file, source) {
    const current = ++request.current
    setError('')
    onChange({ status: 'loading' })
    try {
      if (!file?.size) throw new Error('Copy or select a JPG or PNG image.')
      if (file.size > imageLimit) throw new Error('Choose a JPG or PNG image up to 5 MB.')
      const header = new Uint8Array(await file.slice(0, pngSignature.length).arrayBuffer())
      const jpg = header[0] === 255 && header[1] === 216 && header[2] === 255
      const png = pngSignature.every((byte, index) => header[index] === byte)
      if (!jpg && !png) throw new Error('Choose a JPG or PNG image.')
      if (current !== request.current) return
      const image = new Blob([file], { type: jpg ? 'image/jpeg' : 'image/png' })
      onChange({ status: 'loading', url: URL.createObjectURL(image), source })
      setShowPaste(false)
    } catch (failure) {
      if (current !== request.current) return
      onChange({ status: 'error' })
      setError(failure.message)
    }
  }

  return <fieldset disabled={disabled} className="min-w-0 rounded-lg border border-line bg-slate-50 p-4">
    <legend className="ga-label px-1">Optional reference photo</legend>
    <p className="text-sm leading-6 text-copy">Compare a JPG or PNG up to 5 MB with the live camera photo.</p>
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className="ga-btn-secondary" aria-expanded={showPaste} aria-controls="enrollment-reference-paste"
        onClick={() => { setShowPaste(true); requestAnimationFrame(() => pasteInput.current?.focus()) }}>
        Paste image
      </button>
      <button type="button" className="ga-btn-secondary" onClick={() => fileInput.current?.click()}>
        <Icon name="upload" className="size-4" />Upload image
      </button>
    </div>
    <input ref={fileInput} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" aria-label="Upload reference photo"
      className="sr-only" tabIndex={-1} onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void selectPhoto(file, 'Uploaded')
      }} />
    <div id="enrollment-reference-paste" hidden={!showPaste} className="mt-3">
      <label htmlFor="enrollment-reference-clipboard" className="ga-label">Paste reference photo here</label>
      <textarea ref={pasteInput} id="enrollment-reference-clipboard" rows={1} readOnly aria-describedby="reference-paste-help"
        className="ga-input mt-2 min-h-11 resize-none"
        onPaste={event => {
          event.preventDefault()
          const file = [...event.clipboardData.files].find(item => item.type.startsWith('image/'))
          void selectPhoto(file, 'Pasted')
        }} />
      <p id="reference-paste-help" className="mt-1 text-xs text-muted-copy">Copy an image, then use Ctrl+V or ⌘+V here.</p>
    </div>
    {photo?.status === 'loading' && <p role="status" className="mt-3 text-sm text-copy">Checking reference image…</p>}
    {url && <figure className="mt-3 overflow-hidden rounded-lg border border-line bg-white">
      <img key={url} src={url} alt="Selected enrollment reference photo" draggable={false}
        className="aspect-[4/3] max-h-64 w-full object-contain"
        onLoad={() => onChange({ ...photo, status: 'ready' })}
        onError={() => { onChange({ status: 'error' }); setError('The reference image could not be opened. Try another JPG or PNG.') }} />
      <figcaption className="border-t border-line px-3 py-2 text-sm text-copy">{photo.source} reference photo</figcaption>
    </figure>}
    {error && photo?.status === 'error' && <p role="alert" className="mt-3 text-sm text-brand-red">{error}</p>}
    {photo && <button type="button" className="ga-admin-link mt-2 min-h-11" onClick={removePhoto}>Remove reference photo</button>}
  </fieldset>
}
