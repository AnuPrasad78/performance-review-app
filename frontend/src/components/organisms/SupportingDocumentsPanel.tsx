import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { Icon } from '../atoms/Icon'
import { DocumentPreviewModal } from '../molecules/DocumentPreviewModal'
import { formatInstant } from '../../lib/dates'
import { PRIOR_MANAGER_REVIEW_STEPS } from '../../lib/selfEvaluationContent'
import type {
  EmailPreview,
  SupportingDocument,
  SupportingDocumentPreviewResult,
} from '../../lib/types'

export interface SupportingDocumentsPanelProps {
  documents: readonly SupportingDocument[]
  loading: boolean
  busy: boolean
  actionError: string | null
  /** The mandatory-document rule's verdict when the gate is Yes — the
      panel displays it beside the action errors as part of the submit
      rules the reader sees where the field is. */
  submitError?: string | null
  /** A No keeps the same attachment surface but reads as optional free
      evidence (client appreciation, awards); a Yes reads as the required
      manager response. */
  purpose?: 'prior-manager' | 'additional-evidence'
  readOnly: boolean
  onUpload(file: File): void
  onDelete(documentId: number): void
  onDownload(document: SupportingDocument): void
  /** The reader's in-place preview: the page fetches the bytes (or, for the
      email family, the parsed fields), the panel opens its own reader over
      them. Present only where a reader exists (the manager view); a
      DOC/DOCX has no browser preview, so those rows never show the button. */
  onPreview?(
    document: SupportingDocument,
  ): Promise<SupportingDocumentPreviewResult>
  /** Card-title override for other readers of the same panel (the manager
      view reads the employee's list); the default is the employee's own. */
  caption?: string
  /** Explainer line under the title; null hides it — reader-facing renders
      don't upload-talk. */
  prompt?: string | null
  /** A reader-placed action rendered inside the card under the prompt (the
      manager review's View summary), so the panel itself stays attachment
      vocabulary only. */
  actionSlot?: ReactNode
}

const ACCEPTED_FILES =
  '.pdf,.doc,.docx,.jpg,.png,.eml,.msg,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,message/rfc822,application/vnd.ms-outlook'

/** The employee's own defaults, per purpose — a prop override (the manager
    view's reader-facing wording) replaces the whole pair, and `prompt:
    null` hides the explainer line entirely. */
const DEFAULT_CAPTION = 'Response documents from other managers'
const DEFAULT_PROMPT =
  'Upload the response document(s) from the other manager(s) for the review period Jan. 1, 2026 to Dec. 31, 2026.'
const EVIDENCE_CAPTION = 'Additional evidence documents'
const EVIDENCE_PROMPT =
  'Optional: Attach any additional evidence that supports your review, such as client appreciation emails or awards.'

/** Rendered bytes as a "1.2 MB"-shaped value — the only reader the row's
    sizeBytes has, so the unit ladder exists once here. */
function formatSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(0)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

/** The rows a reader can open in place: the browser renders PDF and image
    bytes itself, and the email family previews as its parsed fields (by
    extension — some Outlook saves arrive as the generic octet stream).
    Everything else (the Word family) is download-only. */
function isPreviewable(document: SupportingDocument): boolean {
  if (document.contentType === 'application/pdf' || document.contentType.startsWith('image/')) {
    return true
  }
  const lower = document.fileName.toLowerCase()
  return lower.endsWith('.eml') || lower.endsWith('.msg')
}

export function SupportingDocumentsPanel({
  documents,
  loading,
  busy,
  actionError,
  submitError = null,
  purpose = 'prior-manager',
  readOnly,
  onUpload,
  onDelete,
  onDownload,
  onPreview,
  caption,
  prompt,
  actionSlot,
}: SupportingDocumentsPanelProps) {
  const resolvedCaption =
    caption ?? (purpose === 'prior-manager' ? DEFAULT_CAPTION : EVIDENCE_CAPTION)
  const resolvedPrompt =
    prompt === undefined
      ? purpose === 'prior-manager'
        ? DEFAULT_PROMPT
        : EVIDENCE_PROMPT
      : prompt
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  /** The card's hover guide rides the required-response variant only — an
      optional evidence sheet needs no how-to, and a read-only render (the
      manager reading the employee's list) is not the uploader the steps
      speak to. A click on one surfaces it too, so touch and keyboard reach
      the same steps. */
  const [guideOpen, setGuideOpen] = useState(false)
  const guideTriggerRef = useRef<HTMLButtonElement | null>(null)
  const guidePopoverRef = useRef<HTMLDivElement | null>(null)
  const [guidePlacement, setGuidePlacement] = useState<{
    top: number
    right: number
  } | null>(null)

  /** The reader's open preview: either the fetched bytes' object URL or the
      parsed email; the URL is revoked when the reader closes or the panel
      unmounts. */
  const [preview, setPreview] = useState<{
    document: SupportingDocument
    url: string | null
    email: EmailPreview | null
  } | null>(null)
  const [previewDocId, setPreviewDocId] = useState<number | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  useEffect(() => {
    return () => {
      if (preview?.url !== null && preview !== null) URL.revokeObjectURL(preview.url)
    }
  }, [preview])

  async function handlePreview(document: SupportingDocument): Promise<void> {
    if (onPreview === undefined) return
    setPreviewDocId(document.documentId)
    setPreviewError(null)
    try {
      const result = await onPreview(document)
      if (!result.ok) {
        setPreviewError(result.detail)
      } else if ('preview' in result) {
        setPreview({ document, url: null, email: result.preview })
      } else {
        setPreview({ document, url: URL.createObjectURL(result.blob), email: null })
      }
    } finally {
      setPreviewDocId(null)
    }
  }

  /** The popover renders through a portal at fixed viewport coordinates —
      the wizard card clips its own overflow, so an in-card absolute layer
      would cut the steps short. The top clamps inside the viewport (the
      internal max-height scroll takes over when the trigger sits low), so
      the whole hint stays on-screen beside its trigger. */
  const measureGuidePlacement = (): void => {
    const trigger = guideTriggerRef.current
    if (trigger === null) return
    const rect = trigger.getBoundingClientRect()
    setGuidePlacement({
      top: Math.max(8, Math.min(rect.bottom + 6.4, window.innerHeight - 8)),
      right: Math.max(8, window.innerWidth - rect.right),
    })
  }

  useEffect(() => {
    if (!guideOpen) return
    measureGuidePlacement()
    // A page scroll while reading means the trigger is moving away: the hint
    // closes instead of chasing (fixed coordinates would go stale).
    const onScroll = (): void => setGuideOpen(false)
    const onResize = (): void => measureGuidePlacement()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [guideOpen])

  /** Moving straight into the popover keeps the guide alive: the portal puts
      it outside the wrapper, so each side's leave defers to the hover that
      follows instead of closing between the two. A mouseout that leaves the
      document (or synthetic dispatches jsdom fills with the global) reads as
      "nowhere" rather than a hover inside the popover. */
  const closeGuideUnlessHovering = (event: React.MouseEvent): void => {
    const target = event.relatedTarget instanceof Node ? event.relatedTarget : null
    if (target !== null && guidePopoverRef.current?.contains(target)) return
    setGuideOpen(false)
  }

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) onUpload(file)
  }

  /** Drag-and-drop rides the same onUpload seam as the file picker. The
      card always swallows the drop — a stray drop reads as browser file
      navigation — while only an open panel accepts a file from it. */
  function handleDragOver(event: React.DragEvent<HTMLElement>) {
    event.preventDefault()
    event.dataTransfer.dropEffect = readOnly ? 'none' : 'copy'
    if (!readOnly && !dragging) setDragging(true)
  }

  function handleDragLeave(event: React.DragEvent<HTMLElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDragging(false)
  }

  function handleDrop(event: React.DragEvent<HTMLElement>) {
    event.preventDefault()
    setDragging(false)
    if (readOnly || busy) return
    const file = event.dataTransfer.files?.[0]
    if (file) onUpload(file)
  }

  const classes = ['documents-panel', dragging ? 'documents-panel--dragover' : '']
    .filter(Boolean)
    .join(' ')

  return (
    <Card
      caption={resolvedCaption}
      captionAccent
      className={classes}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {purpose === 'prior-manager' && !readOnly ? (
        <div
          className="documents-guide"
          onMouseEnter={() => setGuideOpen(true)}
          onMouseLeave={closeGuideUnlessHovering}
        >
          <button
            ref={guideTriggerRef}
            type="button"
            className="documents-guide__trigger"
            aria-label="How to attach a prior manager review"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((open) => !open)}
          >
            <Icon name="info" size={27.5} />
          </button>
        </div>
      ) : null}
      {resolvedPrompt !== null ? (
        <p className="muted documents-panel__prompt">{resolvedPrompt}</p>
      ) : null}
      {!readOnly ? (
        <>
          <Button variant="ghost" busy={busy} onClick={() => inputRef.current?.click()}>
            Upload documents
          </Button>
          <p className="muted documents-panel__hint">
            File formats: PDF, DOC, DOCX, JPG, PNG, EML, MSG | Total upload limit: 5 MB.
          </p>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED_FILES}
            onChange={handleChange}
            style={{ display: 'none' }}
            aria-hidden="true"
            tabIndex={-1}
          />
        </>
      ) : null}
      {actionError !== null ? (
        <p className="field__error documents-panel__error" role="alert">
          {actionError}
        </p>
      ) : null}
      {submitError !== null && submitError !== undefined ? (
        <p className="field__error documents-panel__error" role="alert">
          {submitError}
        </p>
      ) : null}
      {loading ? (
        <p className="muted" role="status">
          Loading your documents.
        </p>
      ) : documents.length === 0 ? null : (
        <ul className="documents-panel__list">
          {documents.map((document) => (
            <li key={document.documentId} className="documents-panel__row">
              <span className="documents-panel__name" title={document.fileName}>
                {document.fileName}
              </span>
              <span className="muted documents-panel__meta">
                {formatSize(document.sizeBytes)}
                {document.uploadedAt !== null ? ` · ${formatInstant(document.uploadedAt)}` : ''}
              </span>
              <span className="documents-panel__actions">
                {onPreview !== undefined && isPreviewable(document) ? (
                  <Button
                    variant="link"
                    size="sm"
                    busy={previewDocId === document.documentId}
                    disabled={previewDocId !== null && previewDocId !== document.documentId}
                    aria-label={`Preview ${document.fileName}`}
                    onClick={() => void handlePreview(document)}
                  >
                    Preview
                  </Button>
                ) : null}
                <Button
                  variant="link"
                  size="sm"
                  aria-label={`Download ${document.fileName}`}
                  onClick={() => onDownload(document)}
                >
                  Download
                </Button>
                {!readOnly ? (
                  <Button
                    variant="link"
                    size="sm"
                    busy={busy}
                    aria-label={`Delete ${document.fileName}`}
                    onClick={() => onDelete(document.documentId)}
                  >
                    Delete
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {actionSlot !== undefined ? actionSlot : null}
      {previewError !== null ? (
        <p className="field__error documents-panel__error" role="alert">
          {previewError}
        </p>
      ) : null}
      {preview !== null ? (
        <DocumentPreviewModal
          doc={preview.document}
          url={preview.url}
          email={preview.email}
          onClose={() => setPreview(null)}
        />
      ) : null}
      {purpose === 'prior-manager' && guideOpen && guidePlacement !== null
        ? createPortal(
            <div
              ref={guidePopoverRef}
              className="documents-guide__popover"
              role="group"
              aria-label="How to attach a prior manager review"
              style={guidePlacement}
              onMouseEnter={() => setGuideOpen(true)}
              onMouseLeave={closeGuideUnlessHovering}
            >
              <p className="documents-guide__intro">
                If you reported to a manager at any time during the review period of
                Jan.–Dec. 2026, follow these steps:
              </p>
              <ol className="guide-steps">
                {PRIOR_MANAGER_REVIEW_STEPS.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>,
            document.body,
          )
        : null}
    </Card>
  )
}
