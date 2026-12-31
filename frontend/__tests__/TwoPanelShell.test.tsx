import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import TwoPanelShell from '@/components/TwoPanelShell'
import { useChatStore } from '@/store/useChatStore'
import { useUIStore } from '@/store/useUIStore'

const { signOut } = vi.hoisted(() => ({
  signOut: vi.fn(async () => ({ error: null })),
}))

vi.mock('@/lib/supabase', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { email: 'reader@example.test', id: 'test-reader' } } }),
      signOut,
    },
  }),
}))
vi.mock('@/lib/hooks/useDocuments', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/hooks/useDocuments')>(),
  useDocuments: vi.fn(() => ({ error: false, retry: vi.fn() })),
}))

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  useChatStore.setState(useChatStore.getInitialState())
  useUIStore.setState(useUIStore.getInitialState())
})

afterEach(() => vi.unstubAllGlobals())

async function renderShell() {
  render(<TwoPanelShell />)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Account' })).toHaveTextContent('RE'))
}

describe('TwoPanelShell', () => {
  it('renders the hosted shell and signs out through the account menu', async () => {
    const replace = vi.fn()
    vi.stubGlobal('window', Object.create(window, { location: { value: { replace } } }))
    await renderShell()
    expect(screen.getByTestId('left-panel')).toBeInTheDocument()
    expect(screen.getByTestId('main-panel')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Account' }))
    expect(screen.getByText('reader@example.test')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Sign out?')
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))

    await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1))
    expect(replace).toHaveBeenCalledWith('/sign-in')
  })

  it('opens and closes the mobile drawer from the header and overlay', async () => {
    await renderShell()
    fireEvent.click(screen.getByRole('button', { name: 'Open sources' }))
    expect(screen.getByTestId('left-panel')).toHaveClass('open')
    fireEvent.click(screen.getByRole('button', { name: 'Close sources' }))
    expect(screen.getByTestId('left-panel')).not.toHaveClass('open')
  })

  it('reveals sources from the empty chat on mobile', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    await renderShell()
    fireEvent.click(screen.getByRole('button', { name: /reveal sources panel/i }))
    expect(screen.getByTestId('left-panel')).toHaveClass('open')
  })
})
