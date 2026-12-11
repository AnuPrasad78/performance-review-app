import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ReviewSignoffPanel } from '../../src/components/organisms/ReviewSignoffPanel'
import type { SelfEvaluationDraft } from '../../src/lib/types'

function draft(): SelfEvaluationDraft {
  return {
    questions: [
      { id: 'contribution', title: 'Q1', question: 'q1?', employeeResponse: 'a', managerComment: null },
      { id: 'strengths', title: 'Q2', question: 'q2?', employeeResponse: 'a', managerComment: null },
      { id: 'development', title: 'Q3', question: 'q3?', employeeResponse: 'a', managerComment: null },
      { id: 'support', title: 'Q4', question: 'q4?', employeeResponse: 'a', managerComment: null },
    ],
    overallRating: 4,
    overallSummary: 'fine',
    priorManagerReview: false,
    acknowledged: false,
    commitments: [
      { id: 1, commitment: '', support: '' },
      { id: 2, commitment: '', support: '' },
      { id: 3, commitment: '', support: '' },
    ],
    employee: {
      employeeId: 'EMP-V001',
      name: 'Test Person',
      email: 'test@emids.com',
      designation: 'Software Engineer',
      location: 'India',
      org: 'Delivery',
      businessUnit: 'Payer Digital',
      currentAccount: 'Cigna One',
      project: 'Cigna One',
      reportingManager: 'Priya Raghavan',
      reportingManagerEmail: 'priya.raghavan@emids.com',
      deliveryManager: 'Priya Raghavan',
      deliveryManagerEmail: 'priya.raghavan@emids.com',
      deliveryHead: 'Arumugam Thiraviam',
      deliveryHeadEmail: 'arumugam.thiraviam@emids.com',
      businessPartner: 'John D',
      businessPartnerEmail: 'john.d@emids.com',
      status: 'Active',
      joiningDate: '2022-03-15',
    },
  }
}

const noop = (): void => {}

describe('ReviewSignoffPanel acknowledgment error', () => {
  it('flags the acknowledgment red and names the missing step on submit without the tick', () => {
    render(
      <ReviewSignoffPanel
        draft={draft()}
        signedAt={null}
        readOnly={false}
        acknowledged={false}
        error="Tick the acknowledgment at the bottom of the page before submitting."
        onAcknowledgeChange={noop}
      />,
    )

    const ack = screen.getByText(/acknowledge that I have completed/).closest('label')
    expect(ack).not.toBeNull()
    expect(ack).toHaveClass('review-summary__ack--error')
    expect(screen.getByRole('checkbox')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('Tick the acknowledgment')
  })

  it('carries no flag while the acknowledgment is simply unticked but unsent', () => {
    render(
      <ReviewSignoffPanel
        draft={draft()}
        signedAt={null}
        readOnly={false}
        acknowledged={false}
        onAcknowledgeChange={noop}
      />,
    )

    const ack = screen.getByText(/acknowledge that I have completed/).closest('label')
    expect(ack).toHaveClass('review-summary__ack')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
