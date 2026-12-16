import { useEffect, useState } from 'react'
import { Card } from '../atoms/Card'
import { Icon } from '../atoms/Icon'
import { SUMMARY_STATUS_LABELS, summaryBullets, summaryStatusTone } from '../../lib/documentSummaries'
import type { EvaluationDocumentSummary } from '../../lib/types'

/** The read-aloud control rides the browser's own speech engine — no
    backend voice service, so it lives and dies with the client's support. */
const SPEECH_SUPPORTED =
  typeof window !== 'undefined' &&
  'speechSynthesis' in window &&
  'SpeechSynthesisUtterance' in window

export interface DocumentSummariesPanelProps {
  /** The on-demand summaries for the open review; null while none has been
      fetched (and after a failure) — the card then only renders what went
      wrong or what is running. */
  summary: EvaluationDocumentSummary | null
  loading: boolean
  error: string | null
  /** The consolidated summary and its lifecycle: generated alongside the
      individual ones (two or more summaries reduce into it) and shown as
      the card's lead block. */
  consolidated: string | null
  consolidatedError: string | null
}

/** The manager view's AI summaries card, opened by the review flow's
    "Generate summary" action: the consolidated summary leads the card and
    every document's individual summary follows, each with its status word
    (images and empty files read as skips, never errors) and the integrity
    line the manager-view spec pins to auto-extracted prose. Each block
    folds under its own chevron, open by default like the sign-off sheet's
    sections, and carries a read-aloud control. */
export function DocumentSummariesPanel({
  summary,
  loading,
  error,
  consolidated,
  consolidatedError,
}: DocumentSummariesPanelProps) {
  const [consolidatedOpen, setConsolidatedOpen] = useState(true)
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set())
  const [speaking, setSpeaking] = useState<
    { kind: 'consolidated' } | { kind: 'document'; id: number } | null
  >(null)
  useEffect(
    () => () => {
      // Unmounting the card (a new save, a review closed) must not leave a
      // voice behind reading a summary nobody is looking at.
      if (SPEECH_SUPPORTED) window.speechSynthesis.cancel()
    },
    [],
  )
  // The consolidated lead is the card's headline; the individual rows start
  // collapsed — a fresh summary set (stored or newly generated) seeds every
  // row folded, and the chevrons open them one by one.
  useEffect(() => {
    if (summary === null) return
    setFolded(new Set(summary.documents.map((document) => document.documentId)))
  }, [summary])
  const toggleDocument = (documentId: number): void => {
    setFolded((current) => {
      const next = new Set(current)
      if (next.has(documentId)) {
        next.delete(documentId)
      } else {
        next.add(documentId)
      }
      return next
    })
  }
  /** One voice at a time: a fresh read stops whatever was reading; a second
      click on the active speaker silences it. */
  const toggleSpeech = (
    token: { kind: 'consolidated' } | { kind: 'document'; id: number },
    text: string,
  ): void => {
    if (!SPEECH_SUPPORTED) return
    const active =
      token.kind === 'consolidated'
        ? speaking?.kind === 'consolidated'
        : speaking?.kind === 'document' && speaking.id === token.id
    if (active) {
      window.speechSynthesis.cancel()
      setSpeaking(null)
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    const settle = (): void => setSpeaking((current) => (current === token ? null : current))
    utterance.onend = settle
    utterance.onerror = settle
    window.speechSynthesis.speak(utterance)
    setSpeaking(token)
  }
  return (
    <Card caption="AI-Generated Document Summaries" captionAccent className="summaries-panel">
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
          {
            <>
              {consolidatedError !== null ? (
                <p className="field__error" role="alert">
                  {consolidatedError}
                </p>
              ) : null}
              {consolidated !== null ? (
                <div className="summaries-panel__consolidated">
                  <div className="summaries-panel__head">
                    <button
                      type="button"
                      className="summaries-panel__toggle summaries-panel__toggle--lead"
                      aria-expanded={consolidatedOpen}
                      onClick={() => setConsolidatedOpen((current) => !current)}
                    >
                      <Icon name={consolidatedOpen ? 'chevron-up' : 'chevron-down'} size={14} />
                      <span className="summaries-panel__lead">Consolidated summary</span>
                    </button>
                    {SPEECH_SUPPORTED ? (
                      <button
                        type="button"
                        className={`summaries-panel__speak${speaking?.kind === 'consolidated' ? ' summaries-panel__speak--on' : ''}`}
                        aria-pressed={speaking?.kind === 'consolidated'}
                        aria-label={
                          speaking?.kind === 'consolidated'
                            ? 'Stop reading the consolidated summary'
                            : 'Read the consolidated summary aloud'
                        }
                        onClick={() => toggleSpeech({ kind: 'consolidated' }, consolidated)}
                      >
                        <Icon name="volume" size={15} />
                      </button>
                    ) : null}
                  </div>
                  {consolidatedOpen ? (
                    <ul className="summaries-panel__text summaries-panel__bullets">
                      {summaryBullets(consolidated).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              <ul className="summaries-panel__list">
            {summary.documents.map((document) => {
              const isOpen = !folded.has(document.documentId)
              return (
                <li key={document.documentId} className="summaries-panel__row">
                  <div className="summaries-panel__head">
                    <button
                      type="button"
                      className="summaries-panel__toggle"
                      aria-expanded={isOpen}
                      onClick={() => toggleDocument(document.documentId)}
                    >
                      <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size={14} />
                      <span className="summaries-panel__name" title={document.fileName}>
                        {document.fileName}
                      </span>
                    </button>
                    {SPEECH_SUPPORTED && document.summary !== null ? (
                      <button
                        type="button"
                        className={`summaries-panel__speak${speaking?.kind === 'document' && speaking.id === document.documentId ? ' summaries-panel__speak--on' : ''}`}
                        aria-pressed={speaking?.kind === 'document' && speaking.id === document.documentId}
                        aria-label={
                          speaking?.kind === 'document' && speaking.id === document.documentId
                            ? `Stop reading the summary of ${document.fileName}`
                            : `Read the summary of ${document.fileName} aloud`
                        }
                        onClick={() =>
                          toggleSpeech({ kind: 'document', id: document.documentId }, document.summary ?? '')
                        }
                      >
                        <Icon name="volume" size={15} />
                      </button>
                    ) : null}
                    <span className={`pill pill--${summaryStatusTone(document.status)}`}>
                      {SUMMARY_STATUS_LABELS[document.status]}
                    </span>
                  </div>
                  {isOpen && document.summary !== null ? (
                    <ul className="summaries-panel__text summaries-panel__bullets">
                      {summaryBullets(document.summary).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <p className="muted summaries-panel__meta">
            AI-generated content. Please verify against the original document.
          </p>
            </>
          }
        </>
      ) : null}
    </Card>
  )
}
