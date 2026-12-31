import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ConfirmDialog from '@/components/ConfirmDialog'
import LeftPanel from '@/components/LeftPanel'
import { deleteDocument, getDocumentRaw } from '@/lib/api'
import type { Document } from '@/lib/types'
import { useDocumentStore } from '@/store/useDocumentStore'
import { useUIStore } from '@/store/useUIStore'

vi.mock('@/lib/hooks/useDocuments', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/hooks/useDocuments')>(),
  useDocuments: vi.fn(() => ({ error: false, retry: vi.fn() })),
}))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/api')>(),
  deleteDocument: vi.fn(async () => undefined),
  getDocumentRaw: vi.fn(async () => 'Original architecture excerpt.'),
}))

const source: Document = {
  id: 'doc-1',
  title: 'architecture.pdf',
  fileType: 'pdf',
  status: 'ready',
  hasConflict: false,
  scanned: true,
  pages: 1,
  addedAt: '2026-01-01',
  size: '2 KB',
  wikiPage: 'Architecture wiki summary.',
}

const otherSource: Document = {
  ...source,
  id: 'doc-2',
  title: 'notes.md',
  fileType: 'md',
  hasConflict: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  useDocumentStore.setState(useDocumentStore.getInitialState())
  useUIStore.setState(useUIStore.getInitialState())
  useDocumentStore.getState().setDocuments([source, otherSource])
})

describe('LeftPanel', () => {
  it('renders source titles and the conflict marker', () => {
    render(<LeftPanel />)
    expect(screen.getByTitle(source.title)).toBeInTheDocument()
    expect(screen.getByTitle(otherSource.title)).toBeInTheDocument()
    expect(screen.getByLabelText('conflict flagged')).toBeInTheDocument()
  })

  it('keeps document detail visible in the drawer and loads hosted raw text', async () => {
    useUIStore.getState().setMobileDrawerOpen(true)
    render(<LeftPanel />)
    fireEvent.click(screen.getByTitle(source.title))

    expect(screen.getByText(source.wikiPage!)).toBeInTheDocument()
    expect(useUIStore.getState().isMobileDrawerOpen).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Raw' }))
    expect(await screen.findByText('Original architecture excerpt.')).toBeInTheDocument()
    expect(getDocumentRaw).toHaveBeenCalledWith(source.id)
    fireEvent.click(screen.getByRole('button', { name: 'Back to sources' }))
    expect(screen.getByTitle(otherSource.title)).toBeInTheDocument()
  })

  it('opens a confirmation and removes only the selected source', async () => {
    render(<><LeftPanel /><ConfirmDialog /></>)
    fireEvent.click(screen.getAllByRole('button', { name: 'More actions' })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Delete source' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Delete "architecture.pdf"?')
    expect(deleteDocument).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/ }))
    await waitFor(() => expect(deleteDocument).toHaveBeenCalledWith(source.id))
    expect(screen.queryByTitle(source.title)).toBeNull()
    expect(screen.getByTitle(otherSource.title)).toBeInTheDocument()
  })

  it('shows supported upload types and toggles drag feedback', () => {
    render(<LeftPanel />)
    const zone = screen.getByTestId('upload-zone')
    expect(screen.getByText(/pdf.*md.*txt.*pptx.*img/i)).toBeInTheDocument()
    fireEvent.dragOver(zone)
    expect(zone).toHaveClass('drag')
    fireEvent.dragLeave(zone)
    expect(zone).not.toHaveClass('drag')
  })
})
