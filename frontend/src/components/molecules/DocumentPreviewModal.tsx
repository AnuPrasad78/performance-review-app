import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../atoms/Icon'
import { formatInstant } from '../../lib/dates'
import type { EmailPreview, SupportingDocument } from '../../lib/types'

export interface DocumentPreviewModalProps {
  /** The previewed document — kept as `doc` so the global `document` the
      portal and key listener need stays in reach. */
  doc: SupportingDocument
  /** The fetched bytes as an object URL; the owner revokes it on close.
      Null in the email mode, which renders parsed fields instead. */
  url: string | null
  /** The email family's in-place read: header rows and a plain-text body.
      Rendered as text — the browser never sees the email's own markup. */
  email?: EmailPreview | null
  onClose: () => void
}

/** The supporting-document preview: one white reader over a dark backdrop —
    the browser's own PDF viewer in an iframe, images inline, and attached
    emails as their parsed header rows plus body text. A DOC/DOCX has no
    browser preview, so the panel never opens this for one. */
export function DocumentPreviewModal({ doc, url, email, onClose }: DocumentPreviewModalProps) {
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
          {email !== null && email !== undefined ? (
            <article className="email-preview">
              <dl className="email-preview__headers">
                {email.sender !== null ? (
                  <div className="email-preview__row">
                    <dt>From</dt>
                    <dd>{email.sender}</dd>
                  </div>
                ) : null}
                {email.recipients !== null ? (
                  <div className="email-preview__row">
                    <dt>To</dt>
                    <dd>{email.recipients}</dd>
                  </div>
                ) : null}
                {email.sentAt !== null ? (
                  <div className="email-preview__row">
                    <dt>Sent</dt>
                    <dd>{formatInstant(email.sentAt)}</dd>
                  </div>
                ) : null}
                {email.subject !== null ? (
                  <div className="email-preview__row email-preview__row--subject">
                    <dt>Subject</dt>
                    <dd>{email.subject}</dd>
                  </div>
                ) : null}
              </dl>
              {email.html !== null ? (
                /* The sanitized email markup in a script-less sandboxed
                   frame: the browser isolates the email's own CSS from the
                   app, and nothing in the message can execute. */
                <iframe
                  className="email-preview__frame"
                  sandbox=""
                  srcDoc={email.html}
                  title={doc.fileName}
                />
              ) : (
                <p className="email-preview__body">{email.body}</p>
              )}
            </article>
          ) : isImage ? (
            <img src={url ?? undefined} alt={doc.fileName} />
          ) : (
            <iframe src={url ?? undefined} title={doc.fileName} />
          )}
        </div>
      </div>
    </>,
    document.body,
  )
}
