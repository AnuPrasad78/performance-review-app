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
}

const ACCEPTED_FILES =
  '.pdf,.doc,.docx,.jpg,.png,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png'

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
      caption="Supporting Documents"
      captionAccent
      className={classes}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <p className="muted documents-panel__prompt">
        Upload relevant documents to support your self-evaluation, such as certification proofs or
        prior manager review for the current cycle.
      </p>
      {!readOnly ? (
        <>
          <Button variant="ghost" busy={busy} onClick={() => inputRef.current?.click()}>
            Upload documents
          </Button>
          <p className="muted documents-panel__hint">PDF, DOC, DOCX, JPG, PNG</p>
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
      ) : documents.length === 0 ? (
        <p className="muted documents-panel__empty">
          Upload your first document with the button above — they travel with your
          self-evaluation.
        </p>
      ) : (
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
