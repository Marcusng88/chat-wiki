'use client'

import { useEffect, useRef } from 'react'
import { EventSchemas, EventType, type AGUIEvent, type RunAgentInput } from '@ag-ui/client'
import { createChatAgent } from '@/lib/agentClient'
import { requireSession } from '@/lib/api'
import { LOCAL_DEMO } from '@/lib/localDemo'
import { useChatStore } from '@/store/useChatStore'
import { useDocumentStore } from '@/store/useDocumentStore'
import { refreshDocuments } from '@/lib/hooks/useDocuments'
import { HITLPayloadSchema, type HITLResumeCommand } from '@/lib/contract/hitl'
import type { ChatAction } from '@/lib/contract/events'
import type { OpenUIBlock } from '@/lib/types'

const CONNECTION_ERROR = 'Connection interrupted. Try again.'
const CHAT_IDLE_TIMEOUT = 120_000

function agUiEventToAction(event: AGUIEvent): ChatAction | null {
  switch (event.type) {
    case EventType.TOOL_CALL_START:
      return { type: 'TOOL_OPENED', stepId: event.toolCallId, name: event.toolCallName ?? event.toolCallId }
    case EventType.TOOL_CALL_ARGS:
      return { type: 'TOOL_ARGS', stepId: event.toolCallId, argsDelta: event.delta ?? '' }
    case EventType.TOOL_CALL_END:
      return { type: 'TOOL_CLOSED', stepId: event.toolCallId }
    case EventType.TEXT_MESSAGE_START:
      return { type: 'BLOCK_STARTED', blockId: event.messageId }
    case EventType.TEXT_MESSAGE_CONTENT:
      return { type: 'BLOCK_DELTA', blockId: event.messageId, delta: event.delta ?? '' }
    case EventType.TEXT_MESSAGE_END:
      return { type: 'BLOCK_CLOSED', blockId: event.messageId }
    case EventType.RUN_FINISHED:
      return { type: 'RUN_FINISHED' }
    case EventType.RUN_ERROR: {
      if (event.code === 'review_not_pending' || event.code === 'review_conflict_mismatch') {
        return { type: 'RUN_ERROR', message: event.message + '. Start a new chat to request another review.' }
      }
      return { type: 'RUN_ERROR', message: 'The assistant could not finish. Try again.' }
    }
    case EventType.CUSTOM: {
      if (event.name !== 'on_interrupt') return null
      // ag_ui_langgraph emits the interrupt value JSON-stringified (dump_json_safe),
      // so event.value arrives as a string. Tolerate a raw object too in case a
      // future adapter version stops stringifying.
      let raw: unknown = event.value
      if (typeof raw === 'string') {
        try {
          raw = JSON.parse(raw)
        } catch {
          return { type: 'RUN_ERROR', message: 'The assistant could not show this review. Try again.' }
        }
      }
      const parsed = HITLPayloadSchema.safeParse(raw)
      if (!parsed.success) {
        return { type: 'RUN_ERROR', message: 'The assistant could not show this review. Try again.' }
      }
      return { type: 'INTERRUPTED', hitl: parsed.data }
    }
    default:
      return null
  }
}

type TerminalAction = Extract<ChatAction, { type: 'RUN_FINISHED' | 'RUN_ERROR' }>
type ResumeChoice = HITLResumeCommand['command']['resume']['action']

function runChat(runId: string, messages: RunAgentInput['messages'], resume?: HITLResumeCommand) {
  return new Promise<boolean>((done) => {
    let agent: ReturnType<typeof createChatAgent> | undefined
    let subscription: { unsubscribe(): void } | undefined
    let timer: ReturnType<typeof setTimeout>
    let settled = false
    let interrupted = false

    const watch = useChatStore.subscribe((state) => {
      if (state.activeRunId !== runId) finish()
    })

    function finish(action?: TerminalAction) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      watch()
      subscription?.unsubscribe()
      agent?.abortRun()
      const succeeded = action?.type === 'RUN_FINISHED'
      if (action) {
        const { dispatch } = useChatStore.getState()
        if (succeeded && resume && !interrupted) {
          useChatStore.setState({ pendingReview: null })
        }
        dispatch(action)
        useChatStore.setState({ activeRunId: null })
        if (succeeded && resume) {
          const { threadId } = useChatStore.getState()
          void refreshDocuments().catch(() => {
            if (threadId === useChatStore.getState().threadId && useDocumentStore.getState().refreshError) {
              dispatch({ type: 'LIBRARY_REFRESH_FAILED' })
            }
          })
        }
      }
      done(succeeded)
    }

    function resetTimeout() {
      clearTimeout(timer)
      timer = setTimeout(() => finish({ type: 'RUN_ERROR', message: CONNECTION_ERROR }), CHAT_IDLE_TIMEOUT)
    }

    resetTimeout()
    void requireSession().then((session) => {
      if (settled) return
      const threadId = useChatStore.getState().threadId ?? session.user.id + '-' + crypto.randomUUID()
      useChatStore.setState({ threadId })
      agent = createChatAgent(session.access_token)
      subscription = agent.run({
        threadId, runId, messages, state: {}, tools: [], context: [],
        forwardedProps: resume ? { command: resume.command } : {},
      }).subscribe({
        next(event) {
          if (settled) return
          resetTimeout()
          const parsed = EventSchemas.safeParse(event)
          if (!parsed.success) {
            finish({ type: 'RUN_ERROR', message: 'The assistant sent an invalid response. Try again.' })
            return
          }
          const action = agUiEventToAction(parsed.data)
          if (!action) return
          if (action.type === 'RUN_FINISHED' || action.type === 'RUN_ERROR') {
            finish(action)
            return
          }
          if (action.type === 'INTERRUPTED') interrupted = true
          useChatStore.getState().dispatch(action)
        },
        error() {
          finish({ type: 'RUN_ERROR', message: CONNECTION_ERROR })
        },
        complete() {
          finish(interrupted
            ? { type: 'RUN_FINISHED' }
            : { type: 'RUN_ERROR', message: CONNECTION_ERROR })
        },
      })
      if (settled) subscription.unsubscribe()
    }).catch(() => finish({ type: 'RUN_ERROR', message: CONNECTION_ERROR }))
  })
}

export function useChat() {
  const run = useRef<string | null>(null)

  useEffect(() => () => {
    if (run.current && useChatStore.getState().activeRunId === run.current) {
      useChatStore.getState().dispatch({ type: 'RUN_FINISHED' })
      useChatStore.setState({ activeRunId: null })
    }
  }, [])

  function send(text: string) {
    const { messages, isStreaming, pendingReview, dispatch } = useChatStore.getState()
    if (!text.trim() || isStreaming || pendingReview) return Promise.resolve(false)

    const msgId = crypto.randomUUID()
    const history: RunAgentInput['messages'] = []
    for (const message of LOCAL_DEMO ? [] : messages) {
      if (message.role === 'user') history.push({ id: message.id, role: 'user', content: message.content })
      if (message.role !== 'agent') continue
      const content = message.blocks
        .filter((block): block is OpenUIBlock => block.type === 'openui')
        .map((block) => block.content)
        .join('\n\n')
      if (content) history.push({ id: message.id, role: 'assistant', content })
    }
    history.push({ id: msgId, role: 'user', content: text })
    dispatch({ type: 'USER_SENT', text, msgId })
    const runId = crypto.randomUUID()
    useChatStore.setState({ activeRunId: runId })
    run.current = runId
    return runChat(runId, history)
  }

  function resolveHITL(conflictId: string, reviewId: string, action: ResumeChoice, preferredDocId?: string, notes?: string) {
    const { threadId, isStreaming, pendingReview, dispatch } = useChatStore.getState()
    if (!threadId || isStreaming || pendingReview?.conflictId !== conflictId || pendingReview.reviewId !== reviewId) {
      return Promise.resolve(false)
    }
    dispatch({ type: 'RESUMING' })
    const runId = crypto.randomUUID()
    useChatStore.setState({ activeRunId: runId })
    run.current = runId
    return runChat(runId, [], {
      command: {
        resume: {
          conflict_id: conflictId,
          review_id: reviewId,
          action,
          preferred_document_id: preferredDocId ?? null,
          notes: notes ?? null,
        },
      },
    })
  }

  return { send, resolveHITL }
}
