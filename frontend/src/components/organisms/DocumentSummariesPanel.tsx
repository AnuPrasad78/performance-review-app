import { Card } from '../atoms/Card'
import { SUMMARY_STATUS_LABELS, summaryStatusTone } from '../../lib/documentSummaries'
import type { EvaluationDocumentSummary } from '../../lib/types'

export interface DocumentSummariesPanelProps {
  /** The on-demand summaries for the open review; null while none has been
      fetched (and after a failure) — the card then only renders what went
      wrong or what is running. */
  summary: EvaluationDocumentSummary | null
  loading: boolean
  error: string | null
}

/** The manager view's AI summaries card, opened by the review flow's
    "View summary" action: the consolidated summary on top, every document's
    individual summary under it with its status word (images and empty files
    read as skips, never errors), and the integrity line the manager-view
    spec pins to auto-extracted prose. Fetching and open/close state live in
    the page; this panel only reads. */
export function DocumentSummariesPanel({ summary, loading, error }: DocumentSummariesPanelProps) {
  return (
    <Card caption="AI document summaries" captionAccent className="summaries-panel">
      {loading ? (
        <p className="muted" role="status">
          Summarizing the attached documents…
        </p>
      ) : null}
      {error !== null ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : null}
      {summary !== null ? (
        <>
          {summary.consolidatedSummary !== null ? (
            <div className="summaries-panel__consolidated">
              <p className="summaries-panel__lead">Consolidated summary</p>
              <p className="summaries-panel__text">{summary.consolidatedSummary}</p>
            </div>
          ) : null}
          <ul className="summaries-panel__list">
            {summary.documents.map((document) => (
              <li key={document.documentId} className="summaries-panel__row">
                <div className="summaries-panel__head">
                  <span className="summaries-panel__name" title={document.fileName}>
                    {document.fileName}
                  </span>
                  <span className={`pill pill--${summaryStatusTone(document.status)}`}>
                    {SUMMARY_STATUS_LABELS[document.status]}
                  </span>
                </div>
                {document.summary !== null ? (
                  <p className="summaries-panel__text">{document.summary}</p>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="muted summaries-panel__meta">
            Auto-extracted. Check the original before relying on it.
          </p>
        </>
      ) : null}
    </Card>
  )
}
