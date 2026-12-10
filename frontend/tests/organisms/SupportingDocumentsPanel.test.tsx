import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SupportingDocumentsPanel } from '../../src/components/organisms/SupportingDocumentsPanel'
import type { SupportingDocument } from '../../src/lib/types'

function wire(overrides: Partial<SupportingDocument> = {}): SupportingDocument {
  return {
    documentId: 1,
    fileName: 'acm-cert.pdf',
    contentType: 'application/pdf',
    sizeBytes: 7500,
    uploadedAt: '2026-12-01T09:30:00+00:00',
    ...overrides,
  }
}

const noop = (): void => {}

describe('SupportingDocumentsPanel', () => {
  it('writes nothing to the browser console while it renders', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(noop)
    render(
      <SupportingDocumentsPanel
        documents={[wire()]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly={false}
        onUpload={noop}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    expect(log).not.toHaveBeenCalled()
    log.mockRestore()
  })

  it('keeps the quiet empty state when nothing is attached yet', () => {
    render(
      <SupportingDocumentsPanel
        documents={[]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly={false}
        onUpload={noop}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Response documents from previous manager' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload documents' })).toBeEnabled()
  })

  it('reveals the how-to steps while the required variant is hovered, and hides them on leave', async () => {
    render(
      <SupportingDocumentsPanel
        purpose="prior-manager"
        documents={[]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly={false}
        onUpload={noop}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    const guide = document.querySelector('.documents-guide')
    if (!(guide instanceof HTMLElement)) throw new Error('missing guide anchor')
    expect(screen.queryByText(/follow these steps/)).not.toBeInTheDocument()

    fireEvent.mouseEnter(guide)
    expect(screen.getByText(/follow these steps/)).toBeInTheDocument()
    // The steps read the latest rule set: manager reach-out, the fallback
    // authority when the manager has left, uploads, and the ceiling.
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.getByText(/next reporting authority of the respective project or team/)).toBeInTheDocument()
    expect(screen.getByText(/combined size limit of 5 MB/)).toBeInTheDocument()

    // React synthesizes onMouseEnter/Leave from mouseout — the honest way to
    // leave the trigger while the hint is portal-rendered outside the card.
    fireEvent.mouseOut(guide, { relatedTarget: null })
    try {
      await waitFor(
        () => {
          expect(screen.queryByText(/follow these steps/)).toBeNull()
        },
        { timeout: 800 },
      )
      // eslint-disable-next-line no-useless-return
      return
    } catch (error) {
      console.error('DEBUG popover after mouseout:', screen.queryAllByText(/follow these steps/).length)
      throw error
    }
  })

  it('renders no how-to guide on the optional evidence variant', () => {
    render(
      <SupportingDocumentsPanel
        purpose="additional-evidence"
        documents={[]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly={false}
        onUpload={noop}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Additional evidence documents' })).toBeInTheDocument()
    expect(screen.queryByText(/follow these steps/)).not.toBeInTheDocument()
    expect(document.querySelector('.documents-guide__trigger')).toBeNull()
  })

  it('shows the attached rows with size and stamp, and download wired', async () => {
    const user = userEvent.setup()
    const onDownload = vi.fn()
    render(
      <SupportingDocumentsPanel
        documents={[wire(), wire({ documentId: 2, fileName: 'goals.png', sizeBytes: 340000, contentType: 'image/png' })]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly={false}
        onUpload={noop}
        onDelete={noop}
        onDownload={onDownload}
      />,
    )

    expect(screen.getByText('acm-cert.pdf')).toBeInTheDocument()
    expect(screen.getByText(/7 KB/)).toBeInTheDocument()
    expect(screen.getByText(/332 KB/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Download acm-cert.pdf' }))
    expect(onDownload).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: 1, fileName: 'acm-cert.pdf' }),
    )
  })

  it('hands the picked file up through the hidden input', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const onUpload = vi.fn()
    render(
      <SupportingDocumentsPanel
        documents={[]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly={false}
        onUpload={onUpload}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).not.toBeNull()
    await user.upload(input, new File(['pdf'], 'a.pdf', { type: 'application/pdf' }))

    await waitFor(() => {
      expect(onUpload).toHaveBeenCalledWith(expect.objectContaining({ name: 'a.pdf' }))
    })
  })

  it('hides upload and delete once submitted; download stays', () => {
    const onDelete = vi.fn()
    render(
      <SupportingDocumentsPanel
        documents={[wire()]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly
        onUpload={noop}
        onDelete={onDelete}
        onDownload={noop}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Upload documents' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Delete acm-cert/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download acm-cert.pdf' })).toBeEnabled()
  })

  it('surfaces the action error envelope', () => {
    render(
      <SupportingDocumentsPanel
        documents={[]}
        loading={false}
        busy={false}
        actionError="The file exceeds the 10 MB limit."
        readOnly={false}
        onUpload={noop}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('The file exceeds the 10 MB limit.')
  })

  it('accepts a file dropped onto the card through the same upload seam', () => {
    const onUpload = vi.fn()
    const { container } = render(
      <SupportingDocumentsPanel
        documents={[]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly={false}
        onUpload={onUpload}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    const card = container.querySelector('.documents-panel') as HTMLElement
    const file = new File(['pdf'], 'dropped.pdf', { type: 'application/pdf' })
    fireEvent.dragOver(card, { dataTransfer: { dropEffect: 'copy', files: [] } })
    expect(card.className).toContain('documents-panel--dragover')

    fireEvent.drop(card, { dataTransfer: { files: [file] } })
    expect(card.className).not.toContain('documents-panel--dragover')
    expect(onUpload).toHaveBeenCalledWith(expect.objectContaining({ name: 'dropped.pdf' }))
  })

  it('a dropped file on the submitted panel goes nowhere', () => {
    const onUpload = vi.fn()
    const { container } = render(
      <SupportingDocumentsPanel
        documents={[]}
        loading={false}
        busy={false}
        actionError={null}
        readOnly
        onUpload={onUpload}
        onDelete={noop}
        onDownload={noop}
      />,
    )

    const card = container.querySelector('.documents-panel') as HTMLElement
    const file = new File(['pdf'], 'late.pdf', { type: 'application/pdf' })
    fireEvent.dragOver(card, { dataTransfer: { dropEffect: 'none', files: [] } })
    expect(card.className).not.toContain('documents-panel--dragover')

    fireEvent.drop(card, { dataTransfer: { files: [file] } })
    expect(onUpload).not.toHaveBeenCalled()
  })
})
