/** The AI document summaries surface: the summaries card's states (results,
    loading, every error envelope), the status words the manager reads, and
    the Summarize action riding the attachments panel. Component tests — no
    fetch, no network. */

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { DocumentSummariesPanel } from '../src/components/organisms/DocumentSummariesPanel'
import { summaryErrorCopy, summaryStatusTone } from '../src/lib/documentSummaries'
import type { DocumentSummary, EvaluationDocumentSummary } from '../src/lib/types'

function summaryFixture(): EvaluationDocumentSummary {
  const documents: DocumentSummary[] = [
    { documentId: 1, fileName: 'goals.docx', status: 'summarized', summary: 'Delivered the intake rewrite on time.' },
    { documentId: 2, fileName: 'scan.png', status: 'document_not_summarizable', summary: null },
    { documentId: 3, fileName: 'blank.pdf', status: 'document_empty', summary: null },
  ]
  return { documents, consolidatedSummary: 'A strong year anchored by the intake rewrite.' }
}

describe('DocumentSummariesPanel', () => {
  it('renders the consolidated summary and every per-document status', () => {
    render(<DocumentSummariesPanel summary={summaryFixture()} loading={false} error={null} />)

    expect(screen.getByText('Consolidated summary')).toBeInTheDocument()
    expect(
      screen.getByText('A strong year anchored by the intake rewrite.'),
    ).toBeInTheDocument()
    expect(screen.getByText('goals.docx')).toBeInTheDocument()
    expect(screen.getByText('Delivered the intake rewrite on time.')).toBeInTheDocument()
    expect(screen.getByText('Summarised')).toBeInTheDocument()
    expect(screen.getByText('Not summarizable')).toBeInTheDocument()
    expect(screen.getByText('Empty document')).toBeInTheDocument()
    expect(screen.getByText('Auto-extracted. Check the original before relying on it.')).toBeInTheDocument()
  })

  it('reads the skips as statuses, never as error alerts', () => {
    render(<DocumentSummariesPanel summary={summaryFixture()} loading={false} error={null} />)

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getAllByText(/Not summarizable|Empty document/)).toHaveLength(2)
  })

  it('shows the loading state while the summaries run', () => {
    render(<DocumentSummariesPanel summary={null} loading error={null} />)

    expect(screen.getByRole('status')).toHaveTextContent('Summarizing the attached documents')
    expect(screen.queryByText('Consolidated summary')).toBeNull()
  })

  it('renders the error envelope as the alert, with no results', () => {
    render(
      <DocumentSummariesPanel
        summary={null}
        loading={false}
        error="The summary service is unavailable right now. Try again shortly."
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('summary service is unavailable')
  })
})

describe('summaryStatusTone', () => {
  it('keeps the fixed pill pairs: green for a summary, grey for the skips', () => {
    expect(summaryStatusTone('summarized')).toBe('approved')
    expect(summaryStatusTone('document_not_summarizable')).toBe('cancelled')
    expect(summaryStatusTone('document_empty')).toBe('cancelled')
  })
})

describe('summaryErrorCopy', () => {
  it('maps every backend envelope the Summarize action can meet', () => {
    expect(summaryErrorCopy('detail', 'ai_not_configured')).toMatch(/not configured/)
    expect(summaryErrorCopy('detail', 'ai_provider_unavailable')).toMatch(/Try again shortly/)
    expect(summaryErrorCopy('detail', 'ai_request_rejected')).toMatch(/rejected/)
    expect(summaryErrorCopy('detail', 'ai_context_exceeded')).toMatch(/too large/)
    expect(summaryErrorCopy('detail', 'not_a_direct_reportee')).toMatch(/direct reports/)
    expect(summaryErrorCopy('detail', 'manager_required')).toMatch(/reporting managers/)
    expect(summaryErrorCopy('detail', 'review_not_completed')).toMatch(/not been submitted/)
    expect(summaryErrorCopy('detail', 'auth_required')).toMatch(/Sign in again/)
    expect(summaryErrorCopy('detail', 'network_error')).toMatch(/review API/)
  })

  it('falls back to the server detail for anything unmapped', () => {
    expect(summaryErrorCopy('The review froze mid-flight.', 'review_frozen')).toBe(
      'The review froze mid-flight.',
    )
  })
})
