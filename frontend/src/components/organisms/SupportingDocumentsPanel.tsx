import { useRef, useState } from 'react'
import { Button } from '../atoms/Button'
import { Card } from '../atoms/Card'
import { formatInstant } from '../../lib/dates'
import type { SupportingDocument } from '../../lib/types'

export interface SupportingDocumentsPanelProps {
  documents: readonly SupportingDocument[]
  loading: boolean
  busy: boolean
  actionError: string | null
  readOnly: boolean
  onUpload(file: File): void
  onDelete(documentId: number): void
  onDownload(document: SupportingDocument): void
  /** Card-title override for other readers of the same panel (the manager
      view reads the employee's list); the default is the employee's own. */
  caption?: string
  /** Explainer line under the title; null hides it — reader-facing renders
      don't upload-talk. */
  prompt?: string | null
}

const ACCEPTED_FILES =
  '.pdf,.doc,.docx,.jpg,.png,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png'

const DEFAULT_CAPTION = 'Manager Evaluation Response Documents'
const DEFAULT_PROMPT = 'Upload the prior/another manager response for the current cycle.'

/** Rendered bytes as a "1.2 MB"-shaped value — the only reader the row's
    sizeBytes has, so the unit ladder exists once here. */
function formatSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(0)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

export function SupportingDocumentsPanel({
  documents,
  loading,
  busy,
  actionError,
  readOnly,
  onUpload,
  onDelete,
  onDownload,
  caption = DEFAULT_CAPTION,
  prompt = DEFAULT_PROMPT,
}: SupportingDocumentsPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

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
      caption={caption}
      captionAccent
      className={classes}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {prompt !== null ? (
        <p className="muted documents-panel__prompt">{prompt}</p>
      ) : null}
      {!readOnly ? (
        <>
          <Button variant="ghost" busy={busy} onClick={() => inputRef.current?.click()}>
            Upload documents
          </Button>
          <p className="muted documents-panel__hint">
            PDF, DOC, DOCX, JPG, PNG · Max file size 5 MB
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
    </Card>
  )
}
