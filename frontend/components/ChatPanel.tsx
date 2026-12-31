'use client'
import { useCallback, useEffect, useRef } from 'react'
import { useChatStore } from '@/store/useChatStore'
import { useDocumentStore } from '@/store/useDocumentStore'
import { useUIStore } from '@/store/useUIStore'
import { useConfirm } from '@/lib/hooks/useConfirm'
import { useChat } from '@/lib/hooks/useChat'
import { LOCAL_DEMO } from '@/lib/localDemo'
import { DOCUMENT_STATUS } from '@/lib/types'
import MessageItem from './MessageItem'
import ChatInput from './ChatInput'
import { Plus, Sparkle } from './Icons'

const STARTERS = [
  'Summarize my sources',
  'List my sources',
  'Give me the key takeaways for a random source',
]

export default function ChatPanel() {
  const { messages, isStreaming, pendingReview, clearMessages } = useChatStore()
  const { documents, openDocument } = useDocumentStore()
  const { setLeftCollapsed, setMobileDrawerOpen } = useUIStore()
  const chat = useChat()
  const requestConfirm = useConfirm()
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
  }, [messages, isStreaming])

  const revealSources = useCallback(() => {
    setLeftCollapsed(false)
    if (window.matchMedia('(max-width: 880px)').matches) setMobileDrawerOpen(true)
  }, [setLeftCollapsed, setMobileDrawerOpen])

  const openDoc = useCallback((id: string) => {
    revealSources()
    openDocument(id)
  }, [revealSources, openDocument])

  const send = useCallback((text: string) => {
    const t = text.trim()
    if (!t || isStreaming || pendingReview) return
    chat.send(t)
  }, [isStreaming, pendingReview, chat])

  const resolveHITL = useCallback((conflictId: string, reviewId: string, choice: string, notes?: string) => {
    if (choice === 'reject') return chat.resolveHITL(conflictId, reviewId, 'reject')
    if (choice === 'modify') return chat.resolveHITL(conflictId, reviewId, 'modify', undefined, notes)
    return chat.resolveHITL(conflictId, reviewId, 'approve', choice)
  }, [chat])

  const handleNewChat = useCallback(async () => {
    const ok = await requestConfirm({
      title: 'Start a new chat?',
      message: 'This conversation will close, but your files stay where they are.',
      confirmText: 'New chat',
      cancelText: 'Keep this one',
    })
    if (!ok) return
    clearMessages()
  }, [requestConfirm, clearMessages])

  const readyCount = documents.filter((d) => d.status === DOCUMENT_STATUS.READY).length

  return (
    <>
      <div className="panel-header">
        <span className="label">Chat</span>
        <div className="meta">
          <button className="ghost-btn primary" onClick={handleNewChat}>
            <Plus />
            <span>New chat</span>
          </button>
        </div>
      </div>

      <div className="chat-body" ref={bodyRef}>
        {messages.length === 0 ? (
          <div className="chat-empty">
            <div className="ce-glyph"><Sparkle width={22} height={22} /></div>
            {readyCount === 0 ? (
              <>
                <div className="ce-title">Add your sources.</div>
                <div className="ce-sub">Upload a document and I’ll answer with citations.</div>
                <div className="suggestion-chips">
                  <button className="suggestion-chip" onClick={revealSources}>
                    <span className="arrow">↗</span> Reveal sources panel
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="ce-title">Ask your knowledge.</div>
                <div className="ce-sub">
                  <span className="num">{readyCount}</span> {readyCount === 1 ? 'source' : 'sources'} indexed · answers come cited
                </div>
                <div className="suggestion-chips">
                  {STARTERS.map((s) => (
                    <button key={s} className="suggestion-chip" onClick={() => send(s)}>
                      <span className="arrow">↗</span> {s}
                    </button>
                  ))}
                </div>
                <div className="ce-cap">
                  cited <span className="dot" /> {LOCAL_DEMO ? 'keyword search' : 'conflict-aware'} <span className="dot" /> {readyCount} in scope
                </div>
              </>
            )}
          </div>
        ) : (
          messages.map((m) => (
            <MessageItem
              key={m.id}
              msg={m}
              onOpenDoc={openDoc}
              onResolveHitl={resolveHITL}
              onQuery={send}
            />
          ))
        )}
      </div>

      <ChatInput
        onSend={send}
        isStreaming={isStreaming}
        pendingHITL={pendingReview !== null}
        readyCount={readyCount}
      />
    </>
  )
}
