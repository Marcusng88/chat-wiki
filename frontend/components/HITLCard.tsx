'use client'
import { useState } from 'react'
import type { HITLMessage } from '@/lib/types'
import { Check } from './Icons'
import Markdown from './Markdown'

interface Props {
  msg: HITLMessage
  onResolve?: (conflictId: string, reviewId: string, choice: string, notes?: string) => Promise<boolean>
}

export default function HITLCard({ msg, onResolve }: Props) {
  const [picked, setPicked] = useState(msg.recommendedId ?? msg.sources[0]?.id ?? '')
  const [resolvedAs, setResolvedAs] = useState<'approve' | 'reject' | 'modify' | null>(null)
  const [showNoteInput, setShowNoteInput] = useState(false)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState(false)

  async function resolve(action: 'approve' | 'modify' | 'reject') {
    if (!onResolve || submitting) return
    setSubmitting(true)
    setSubmitError(false)
    try {
      const saved = await onResolve(
        msg.conflictId,
        msg.reviewId,
        action === 'approve' ? picked : action,
        action === 'modify' ? note.trim() : undefined,
      )
      if (saved) setResolvedAs(action)
      else setSubmitError(true)
    } catch {
      setSubmitError(true)
    } finally {
      setSubmitting(false)
    }
  }

  if (!msg.sources?.length) return null

  if (resolvedAs) {
    const pickedSrc = msg.sources.find((s) => s.id === picked)
    const headTitle =
      resolvedAs === 'approve' ? 'Saved your choice' : resolvedAs === 'reject' ? 'Skipped' : 'Sent to assistant'
    return (
      <div
        className="hitl-card"
        style={{ borderColor: 'rgba(34,197,94,0.30)', background: 'rgba(34,197,94,0.04)' }}
      >
        <div
          className="hitl-head"
          style={{ background: 'rgba(34,197,94,0.06)', borderBottomColor: 'rgba(34,197,94,0.20)' }}
        >
          <span className="badge" style={{ background: 'var(--status-ready)' }}>got it</span>
          <span className="title">{headTitle}</span>
        </div>
        <div className="hitl-body" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
          {resolvedAs === 'approve' && (
            <>
              ✓ From now on I&apos;ll lean on{' '}
              <code style={{ color: 'var(--status-ready)' }}>{pickedSrc?.name}</code>{' '}
              for this topic. The other file stays in your library, untouched.
            </>
          )}
          {resolvedAs === 'reject' && (
            <>✓ Skipped — both files stay in your library, untouched.</>
          )}
          {resolvedAs === 'modify' && (
            <>✓ Sent your note to the assistant. The conflict stays open until you pick a file.</>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="hitl-card">
      <div className="hitl-head">
        <span className="badge">needs your call</span>
        <span className="title">{msg.title}</span>
        <span className="req-id">paused</span>
      </div>
      <div className="hitl-body">
        {msg.explanation && (
          <div className="hitl-conflict-detail">
            <span className="hitl-section-label">What&apos;s conflicting</span>
            <Markdown md={msg.explanation} onCite={() => {}} />
          </div>
        )}
        <div className="hitl-sources">
          {msg.sources.map((s) => (
            <button
              type="button"
              key={s.id}
              aria-pressed={picked === s.id}
              disabled={submitting}
              className={`hitl-source${picked === s.id ? ' selected' : ''}`}
              onClick={() => setPicked(s.id)}
            >
              {s.id === msg.recommendedId && <span className="rec-tag">recommended</span>}
              <span className="name">{s.name}</span>
              {s.stance && <span className="stance">{s.stance}</span>}
              <span className="date">{s.date}</span>
              <span className="check" aria-hidden="true"><Check /></span>
            </button>
          ))}
        </div>
        <div className="hitl-recommend">
          <Markdown md={`**Recommendation —** ${msg.recommend}`} onCite={() => {}} />
        </div>
        {submitError && <div className="msg-error" role="alert">Review could not be sent. Try again.</div>}
        {showNoteInput ? (
          <div className="hitl-note-wrap">
            <textarea
              className="hitl-note-input"
              placeholder="Describe what you'd like changed…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              aria-label="Changes to the review recommendation"
              disabled={submitting}
              autoFocus
            />
            <div className="hitl-actions">
              <button
                className="hitl-btn primary"
                disabled={!note.trim() || submitting}
                onClick={() => void resolve('modify')}
              >
                Send note
              </button>
              <button className="hitl-btn" disabled={submitting} onClick={() => setShowNoteInput(false)}>
                Back
              </button>
            </div>
          </div>
        ) : (
          <div className="hitl-actions">
            <button
              className="hitl-btn primary"
              disabled={!picked || submitting}
              onClick={() => void resolve('approve')}
            >
              <Check /> Use this one
            </button>
            <button className="hitl-btn" disabled={submitting} onClick={() => setShowNoteInput(true)}>
              Change something
            </button>
            <button className="hitl-btn danger" disabled={submitting} onClick={() => void resolve('reject')}>
              Skip
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
