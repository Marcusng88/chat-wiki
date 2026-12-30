import { afterEach, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import MessageItem from '@/components/MessageItem'
import { useChatStore } from '@/store/useChatStore'

vi.mock('@/components/OpenUIRenderer', () => ({
  default: ({ content, isStreaming }: { content: string, isStreaming: boolean }) =>
    <span>{content} {isStreaming ? 'streaming' : 'complete'}</span>,
}))

afterEach(() => useChatStore.setState(useChatStore.getInitialState()))

it('keeps previous OpenUI sections settled when a later response streams', () => {
  useChatStore.setState({ isStreaming: true, currentTurnId: 'second' })
  render(<>{['first', 'second'].map(id => (
    <MessageItem key={id} msg={{ id, role: 'agent', ts: '12:00', blocks: [{ id, type: 'openui', content: id }] }} />
  ))}</>)
  expect(screen.getByText('first complete')).toBeInTheDocument()
  expect(screen.getByText('second streaming')).toBeInTheDocument()
  act(() => useChatStore.setState({ isStreaming: false, currentTurnId: null }))
  expect(screen.getByText('second complete')).toBeInTheDocument()
})
