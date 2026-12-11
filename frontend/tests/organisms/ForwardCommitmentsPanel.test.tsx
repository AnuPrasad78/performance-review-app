import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ForwardCommitmentsPanel } from '../../src/components/organisms/ForwardCommitmentsPanel'
import type { ForwardCommitment } from '../../src/lib/types'

const noop = (): void => {}

function row(id: number, commitment: string): ForwardCommitment {
  return { id, commitment, support: '', managerComment: '' }
}

function atCap(): ForwardCommitment[] {
  return Array.from({ length: 10 }, (_unused, index) => row(index + 1, `#${index + 1}`))
}

describe('ForwardCommitmentsPanel', () => {
  it('offers Add more while fewer than the cap is filled', () => {
    render(
      <ForwardCommitmentsPanel
        commitments={[row(1, 'one'), row(2, 'two'), row(3, '')]}
        readOnly={false}
        onAdd={noop}
        onRemove={noop}
      />,
    )

    expect(screen.getByRole('button', { name: 'Add commitment' })).toBeInTheDocument()
  })

  it('hides Add more once ten commitments are filled', () => {
    render(
      <ForwardCommitmentsPanel
        commitments={atCap()}
        readOnly={false}
        onAdd={noop}
        onRemove={noop}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Add commitment' })).not.toBeInTheDocument()
  })

  it('keeps Add more away from read-only renders even below the cap', () => {
    render(
      <ForwardCommitmentsPanel
        commitments={[row(1, 'one')]}
        readOnly
        onAdd={noop}
        onRemove={noop}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Add commitment' })).not.toBeInTheDocument()
  })
})
