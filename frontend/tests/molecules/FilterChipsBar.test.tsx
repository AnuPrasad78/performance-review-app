import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FilterChipsBar } from '../../src/components/molecules/FilterChipsBar'

describe('FilterChipsBar', () => {
  it('renders each applied filter as a chip; the X removes exactly its own', async () => {
    const user = userEvent.setup()
    const onRemoveUnit = vi.fn()
    const onRemoveSearch = vi.fn()
    render(
      <FilterChipsBar
        chips={[
          { key: 'businessUnit', label: 'Business unit', value: 'Payer Digital', onRemove: onRemoveUnit },
          { key: 'search', label: 'Search', value: 'Priya', onRemove: onRemoveSearch },
        ]}
        onClearAll={vi.fn()}
      />,
    )

    const bar = screen.getByRole('list', { name: 'Applied filters' })
    expect(bar).toBeInTheDocument()
    expect(within(bar).getByText('Business unit')).toBeInTheDocument()
    expect(within(bar).getByText('Payer Digital')).toBeInTheDocument()
    expect(within(bar).getByText('Search')).toBeInTheDocument()
    expect(within(bar).getByText('Priya')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove Business unit filter' }))
    expect(onRemoveUnit).toHaveBeenCalledTimes(1)
    expect(onRemoveSearch).not.toHaveBeenCalled()
  })

  it('Clear all clears the whole bar through the page handler, once', async () => {
    const user = userEvent.setup()
    const onClearAll = vi.fn()
    render(
      <FilterChipsBar
        chips={[{ key: 'search', label: 'Search', value: 'Priya', onRemove: vi.fn() }]}
        onClearAll={onClearAll}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Clear all filters' }))
    expect(onClearAll).toHaveBeenCalledTimes(1)
  })

  it('renders nothing when nothing is applied — no chips, no orphan Clear all', () => {
    render(<FilterChipsBar chips={[]} onClearAll={vi.fn()} />)
    expect(screen.queryByRole('list', { name: 'Applied filters' })).not.toBeInTheDocument()
  })
})
