/** The AI document summaries' display vocabulary: the per-document status
    words the manager reads, and every backend envelope the Summarize action
    can answer with, each mapped to the copy the manager acts on. Anything
    unmapped falls back to the server's own detail line. */

import type { DocumentSummaryStatus } from './types'

export const SUMMARY_STATUS_LABELS: Record<DocumentSummaryStatus, string> = {
  summarized: 'Summarised',
  document_not_summarizable: 'Not summarizable',
  document_empty: 'Empty document',
}

/** The pill tone per status, from the fixed signal pairs: a summary is the
    one green word; the skips are greys — a skip is information, not trouble. */
export function summaryStatusTone(status: DocumentSummaryStatus): 'approved' | 'cancelled' {
  return status === 'summarized' ? 'approved' : 'cancelled'
}

const ERROR_COPY: Record<string, string> = {
  ai_not_configured: 'AI summaries are not configured in this environment yet.',
  ai_provider_unavailable: 'The summary service is unavailable right now. Try again shortly.',
  ai_request_rejected: 'The AI provider rejected this summary request.',
  ai_context_exceeded: 'These documents are too large to summarize together.',
  not_a_direct_reportee: "Only your direct reports' reviews can be summarized.",
  manager_required: 'The manager view is for reporting managers.',
  review_not_completed: 'This self-evaluation has not been submitted yet.',
  auth_required: 'Your session has expired. Sign in again to summarize.',
  network_error: 'Could not reach the review API. Check that the backend is running.',
}

export function summaryErrorCopy(detail: string, code: string): string {
  return ERROR_COPY[code] ?? detail
}

/** The AI summaries arrive as '- ' bullet lines; split them into display
    items, tolerating a stray paragraph that came back without any. */
export function summaryBullets(summary: string): readonly string[] {
  const lines = summary
    .split('\n')
    .map((line) => line.replace(/^[-•*]\s*/, '').trim())
    .filter((line) => line !== '')
  return lines.length > 0 ? lines : [summary.trim()]
}

/** The same content read as one flowing paragraph — the markers stripped,
    the sentences joined, no bullet list. */
export function summaryParagraph(summary: string): string {
  return summaryBullets(summary).join(' ')
}
