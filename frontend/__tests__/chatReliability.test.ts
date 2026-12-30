import { act, renderHook } from '@testing-library/react'
import { EventType } from '@ag-ui/client'
import { beforeEach, expect, it, vi } from 'vitest'
import { createChatAgent } from '@/lib/agentClient'
import { useChat } from '@/lib/hooks/useChat'
import { useChatStore } from '@/store/useChatStore'

vi.mock('@/lib/agentClient', () => ({ createChatAgent: vi.fn() }))
vi.mock('@/lib/supabase', () => ({
  createClient: () => ({
    auth: { getSession: async () => ({ data: { session: { access_token: 'fixture', user: { id: 'fixture-user' } } } }) },
  }),
}))

type Observer = { next: (value: unknown) => void; error: () => void; complete?: () => void }

function fixture() {
  const ready = Promise.withResolvers<Observer>()
  const unsubscribe = vi.fn()
  const abortRun = vi.fn()
  const run = vi.fn().mockReturnValue({
    subscribe(observer: Observer) {
      ready.resolve(observer)
      return { unsubscribe }
    },
  })
  vi.mocked(createChatAgent).mockReturnValue({ run, abortRun } as unknown as ReturnType<typeof createChatAgent>)
  return { ready: ready.promise, run, unsubscribe }
}

beforeEach(() => {
  useChatStore.setState(useChatStore.getInitialState())
})

it('releases the chat and shows an error after premature stream completion', async () => {
  const { ready } = fixture()
  const { result } = renderHook(useChat)
  void result.current.send('question')
  const observer = await ready
  await act(async () => observer.complete?.())
  expect(useChatStore.getState().isStreaming).toBe(false)
  expect(useChatStore.getState().messages.at(-1)).toMatchObject({
    role: 'agent', blocks: [{ type: 'error' }],
  })
})

it('keeps an account-scoped thread across chat and review and ignores stale events after a reset', async () => {
  const { ready, run, unsubscribe } = fixture()
  const { result } = renderHook(useChat)
  void result.current.send('question')
  const observer = await ready
  expect(run.mock.calls[0][0].threadId).toMatch(/^fixture-user-/)
  await act(async () => {
    await useChatStore.getState().clearMessages()
    observer.next({ type: EventType.TEXT_MESSAGE_START, messageId: 'stale' })
  })
  expect(unsubscribe).toHaveBeenCalled()
  expect(useChatStore.getState().messages).toEqual([])
})
