import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import SignInPage from '@/app/sign-in/page'
import SignUpPage from '@/app/sign-up/page'

const { push, signInWithPassword, signUp } = vi.hoisted(() => ({
  push: vi.fn(),
  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({ auth: { signInWithPassword, signUp } }),
}))

beforeEach(() => vi.resetAllMocks())

function submit(label: RegExp) {
  fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'fixture@example.test' } })
  fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'sample-pass' } })
  fireEvent.submit(screen.getByRole('form', { name: label }))
}

it('shows email confirmation instructions when sign-up creates no session', async () => {
  signUp.mockResolvedValue({ data: { user: { id: 'fixture' }, session: null }, error: null })
  render(<SignUpPage />)
  submit(/sign up/i)
  expect(await screen.findByRole('status')).toHaveTextContent(/check your email/i)
  expect(push).not.toHaveBeenCalled()
})

it('restores the sign-in form after auth rejects unexpectedly', async () => {
  signInWithPassword.mockRejectedValue(new Error('network failed'))
  render(<SignInPage />)
  submit(/sign in/i)
  expect(await screen.findByRole('alert')).toHaveTextContent(/try again/i)
  expect(screen.getByRole('button', { name: /^sign in$/i })).toBeEnabled()
})
