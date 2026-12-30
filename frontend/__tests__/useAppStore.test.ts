import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/store/useChatStore'
import { useDocumentStore, useActiveConflicts } from '@/store/useDocumentStore'
import { useUIStore } from '@/store/useUIStore'
import { renderHook, act } from '@testing-library/react'
import type { Document } from '@/lib/types'

vi.mock('@/lib/session', () => ({ newThread: async () => 'fixture-thread-new' }))

beforeEach(() => {
  useChatStore.setState(useChatStore.getInitialState())
  useDocumentStore.setState(useDocumentStore.getInitialState())
  useUIStore.setState(useUIStore.getInitialState())
})

describe('workspace stores', () => {
  it('starts with an empty workspace', () => {
    expect(useDocumentStore.getState()).toMatchObject({
      documents: [],
      leftPanelView: 'list',
      selectedDocId: null,
    })
    expect(useChatStore.getState()).toMatchObject({
      messages: [],
      isStreaming: false,
      threadId: null,
    })
    expect(useUIStore.getState().isMobileDrawerOpen).toBe(false)
  })

  it('opens a source and clears its selection on return to the library', () => {
    const { openDocument, backToList } = useDocumentStore.getState()
    openDocument('fixture-document')
    expect(useDocumentStore.getState()).toMatchObject({
      leftPanelView: 'detail',
      selectedDocId: 'fixture-document',
    })
    backToList()
    expect(useDocumentStore.getState()).toMatchObject({
      leftPanelView: 'list',
      selectedDocId: null,
    })
  })

  it('derives conflicts from the current source list', () => {
    const source: Document = {
      id: 'fixture-document', title: 'Example', status: 'ready', fileType: 'txt',
      hasConflict: true, scanned: true, pages: 1, addedAt: 'today', size: '1 KB',
    }
    const { result } = renderHook(useActiveConflicts)
    act(() => useDocumentStore.getState().setDocuments([source]))
    expect(result.current).toEqual([source])
    act(() => useDocumentStore.getState().setDocuments([{ ...source, hasConflict: false }]))
    expect(result.current).toEqual([])
  })

  it('orders chat messages and releases input when a run ends', () => {
    const { dispatch } = useChatStore.getState()
    dispatch({ type: 'USER_SENT', msgId: 'question', text: 'Question' })
    expect(useChatStore.getState().isStreaming).toBe(true)
    dispatch({ type: 'BLOCK_STARTED', blockId: 'answer' })
    dispatch({ type: 'BLOCK_DELTA', blockId: 'answer', delta: 'Answer' })
    dispatch({ type: 'BLOCK_CLOSED', blockId: 'answer' })
    dispatch({ type: 'RUN_FINISHED' })
    expect(useChatStore.getState().isStreaming).toBe(false)
    expect(useChatStore.getState().messages).toMatchObject([
      { role: 'user', content: 'Question' },
      { role: 'agent', blocks: [{ type: 'openui', content: 'Answer' }] },
    ])
  })

  it('clears the messages and leaves the previous thread on new chat', async () => {
    const { dispatch, setThreadId, clearMessages } = useChatStore.getState()
    setThreadId('fixture-thread-old')
    dispatch({ type: 'USER_SENT', msgId: 'question', text: 'Question' })
    await clearMessages()
    expect(useChatStore.getState().messages).toEqual([])
    expect(useChatStore.getState().isStreaming).toBe(false)
    expect(useChatStore.getState().threadId).not.toBe('fixture-thread-old')
  })
})
