import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../atoms/Icon'
import type { SupportingDocument } from '../../lib/types'

export interface DocumentPreviewModalProps {
  /** The previewed document — kept as `doc` so the global `document` the
      portal and key listener need stays in reach. */
  doc: SupportingDocument
  /** The fetched bytes as an object URL; the owner revokes it on close. */
  url: string
  onClose: () => void
}

/** The supporting-document preview: one white reader over a dark backdrop —
    the browser's own PDF viewer in an iframe, images inline. A DOC/DOCX has
    no browser preview, so the panel never opens this for one. */
export function DocumentPreviewModal({ doc, url, onClose }: DocumentPreviewModalProps) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [onClose])
  const isImage = doc.contentType.startsWith('image/')
  return createPortal(
    <>
      <div className="doc-preview__backdrop" role="presentation" aria-hidden="true" onClick={onClose} />
      <div className="doc-preview" role="dialog" aria-modal="true" aria-label={`Preview ${doc.fileName}`}>
        <header className="doc-preview__head">
          <span className="doc-preview__name" title={doc.fileName}>
            {doc.fileName}
          </span>
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="doc-preview__body">
          {isImage ? (
            <img src={url} alt={doc.fileName} />
          ) : (
            <iframe src={url} title={doc.fileName} />
          )}
        </div>
      </div>
    </>,
    document.body,
  )
}
