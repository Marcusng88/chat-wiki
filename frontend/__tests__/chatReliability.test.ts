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

it('uses an account-scoped thread and ignores stale events after a reset', async () => {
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

const conflictId = '6b31c8cc-772c-457a-8464-d91bc9700a01'
const threadId = 'fixture-user-chat'
const pendingReview = {
  conflict_id: conflictId,
  conflict_type: 'contradictory',
  detail: 'Fixture sources disagree.',
  recommendation: 'Choose a source.',
  documents: [{ id: 'fixture-document', title: 'Fixture', created_at: '2026-12-30', stance: 'First view' }],
}

it.each([
  { action: 'approve', preferredDocId: 'fixture-document', notes: undefined },
  { action: 'reject', preferredDocId: undefined, notes: undefined },
  { action: 'modify', preferredDocId: undefined, notes: 'Use a different source.' },
] as const)('binds the $action request to the pending conflict and the original thread', async ({ action, preferredDocId, notes }) => {
  const { ready, run } = fixture()
  const { result } = renderHook(useChat)
  useChatStore.getState().setThreadId(threadId)
  useChatStore.getState().dispatch({ type: 'INTERRUPTED', hitl: pendingReview })

  await expect(result.current.resolveHITL('6b31c8cc-772c-457a-8464-d91bc9700a02', action, preferredDocId, notes))
    .resolves.toBe(false)
  expect(run).not.toHaveBeenCalled()

  const resumed = result.current.resolveHITL(conflictId, action, preferredDocId, notes)
  const observer = await ready
  expect(run).toHaveBeenCalledWith(expect.objectContaining({
    threadId,
    forwardedProps: {
      command: {
        resume: { conflict_id: conflictId, action, preferred_document_id: preferredDocId ?? null, notes: notes ?? null },
      },
    },
  }))
  await act(async () => observer.next({
    type: EventType.RUN_ERROR,
    code: 'review_conflict_mismatch',
    message: 'This review decision no longer matches the pending conflict',
  }))
  await expect(resumed).resolves.toBe(false)
  expect(useChatStore.getState().isStreaming).toBe(false)
  expect(useChatStore.getState().pendingConflictId).toBe(conflictId)
  expect(useChatStore.getState().messages.at(-1)).toMatchObject({
    role: 'agent',
    blocks: [{ type: 'error', message: expect.stringContaining('no longer matches the pending conflict') }],
  })
})
