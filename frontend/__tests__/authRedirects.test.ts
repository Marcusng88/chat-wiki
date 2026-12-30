import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/auth/callback/route'
import { proxy } from '@/proxy'

const { createServerClient, exchangeCodeForSession, cookieStore } = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  exchangeCodeForSession: vi.fn(),
  cookieStore: { getAll: vi.fn().mockReturnValue([]), set: vi.fn() },
}))

vi.mock('@supabase/ssr', () => ({ createServerClient }))
vi.mock('next/headers', () => ({ cookies: async () => cookieStore }))

beforeEach(() => {
  vi.clearAllMocks()
  exchangeCodeForSession.mockResolvedValue({ error: null })
  createServerClient.mockReturnValue({ auth: { exchangeCodeForSession } })
})

it('allows password recovery to return to the existing update form', async () => {
  const response = await GET(new NextRequest('https://fixture.test/auth/callback?code=fixture&next=/update-password'))
  expect(exchangeCodeForSession).toHaveBeenCalledWith('fixture')
  expect(response.headers.get('location')).toBe('https://fixture.test/update-password')
})

it('uses the workspace when the callback destination is unsupported', async () => {
  const response = await GET(new NextRequest('https://fixture.test/auth/callback?code=fixture&next=/missing'))
  expect(response.headers.get('location')).toBe('https://fixture.test/')
  expect(response.headers.get('cache-control')).toContain('no-store')
})

it('redirects failed exchanges to the sign-in error state', async () => {
  exchangeCodeForSession.mockRejectedValueOnce(new Error('auth service unavailable'))
  const response = await GET(new NextRequest('https://fixture.test/auth/callback?code=fixture'))
  expect(response.headers.get('location')).toBe('https://fixture.test/sign-in?error=auth')
})

it('preserves refreshed cookies and sets private caching on an authenticated redirect', async () => {
  createServerClient.mockImplementationOnce((_url, _key, { cookies }) => ({
    auth: {
      async getUser() {
        cookies.setAll([{ name: 'fixture-session', value: 'refreshed', options: { path: '/', httpOnly: true } }], {
          'Cache-Control': 'private, no-cache, no-store',
        })
        return { data: { user: { id: 'fixture' } } }
      },
    },
  }))
  const response = await proxy(new NextRequest('https://fixture.test/sign-in'))
  expect(response.headers.get('location')).toBe('https://fixture.test/')
  expect(response.cookies.get('fixture-session')).toMatchObject({ value: 'refreshed', httpOnly: true, path: '/' })
  expect(response.headers.get('cache-control')).toContain('no-store')
})
