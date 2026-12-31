'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useDocumentStore, useActiveConflicts } from '@/store/useDocumentStore'
import { useUIStore } from '@/store/useUIStore'
import { useConfirm } from '@/lib/hooks/useConfirm'
import { useDocuments, refreshDocuments } from '@/lib/hooks/useDocuments'
import { useDocumentUpload } from '@/lib/hooks/useDocumentUpload'
import { LOCAL_DEMO } from '@/lib/localDemo'
import { deleteDocument, resolveConflicts } from '@/lib/api'
import MaterialRow from './MaterialRow'
import UploadZone from './UploadZone'
import DetailView from './DetailView'
import { ChevronLeft, ChevronRight, Sparkle } from './Icons'

export default function LeftPanel() {
  const {
    documents,
    setDocuments,
    leftPanelView,
    selectedDocId,
    openDocument,
    backToList,
  } = useDocumentStore()
  const { leftCollapsed, setLeftCollapsed } = useUIStore()
  const activeConflicts = useActiveConflicts()
  const requestConfirm = useConfirm()
  const selectedDoc = documents.find((d) => d.id === selectedDocId)
  const { upload: onUpload, retryConfirmation } = useDocumentUpload()
  const [scanning, setScanning] = useState(false)
  const [actionError, setActionError] = useState('')
  const scan = useRef<AbortController | null>(null)
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const library = useDocuments()

  useEffect(() => () => {
    scan.current?.abort()
    if (scanTimer.current) clearTimeout(scanTimer.current)
  }, [])

  const onDelete = useCallback(
    async (id: string) => {
      const doc = documents.find((d) => d.id === id)
      if (!doc) return
      const ok = await requestConfirm({
        title: `Delete "${doc.title}"?`,
        message: `The file is removed for good, along with everything the assistant learned from it. Your other files aren't touched.`,
        confirmText: 'Delete',
        cancelText: 'Keep it',
        danger: true,
      })
      if (!ok) return
      setActionError('')
      try {
        if (!id.startsWith('tmp-')) await deleteDocument(id)
        setDocuments((docs) => docs.filter((d) => d.id !== id))
        if (useDocumentStore.getState().selectedDocId === id) backToList()
      } catch {
        setActionError('Could not delete this source. Try again.')
      }
    },
    [documents, setDocuments, backToList, requestConfirm]
  )

  const onResolverClick = useCallback(async () => {
    if (scan.current) return
    const ok = await requestConfirm({
      title: 'Check for conflicts?',
      message: `I'll quietly scan files I haven't checked yet and mark anything that looks like a disagreement. Nothing actually changes — the next time one of those topics comes up in chat, the assistant will ask you which file to trust.`,
      confirmText: 'Start checking',
      cancelText: 'Not now',
    })
    if (!ok || scan.current) return
    const controller = new AbortController()
    scan.current = controller
    setScanning(true)
    setActionError('')
    const endScan = () => {
      scan.current = null
      setScanning(false)
    }
    try {
      await resolveConflicts()
    } catch {
      setActionError('Could not start the conflict check. Try again.')
      endScan()
      return
    }

    // The resolver updates conflict flags in the background without changing ingestion status.
    let ticks = 0
    async function check() {
      if (controller.signal.aborted) return
      try {
        await refreshDocuments(controller.signal)
        if (!controller.signal.aborted) setActionError('')
      } catch {
        if (!controller.signal.aborted) setActionError('Could not refresh the conflict check. Try again.')
      }
      if (controller.signal.aborted) return
      const remaining = useDocumentStore.getState().documents.some((doc) => doc.status === 'ready' && !doc.scanned)
      if (++ticks >= 10 || !remaining) endScan()
      else scanTimer.current = setTimeout(check, 3000)
    }
    if (!controller.signal.aborted) scanTimer.current = setTimeout(check, 3000)
  }, [requestConfirm])

  function onToggleCollapsed() {
    setLeftCollapsed((v) => {
      if (!v) backToList()
      return !v
    })
  }

  const readyCount = documents.filter((d) => d.status === 'ready').length
  const hasUnscanned = documents.some((d) => d.status === 'ready' && !d.scanned)
  const resolverDisabled = scanning || !hasUnscanned

  return (
    <>
      <div className="panel-header">
        {!leftCollapsed && <span className="label">Sources</span>}
        <div className="meta">
          {!leftCollapsed && (
            <>
              <span className="live-dot" />
              <span>{readyCount} / {documents.length}</span>
            </>
          )}
          <button
            className="icon-btn collapse-btn"
            onClick={onToggleCollapsed}
            aria-label={leftCollapsed ? 'Expand sources' : 'Collapse sources'}
            title={leftCollapsed ? 'Expand sources' : 'Collapse sources'}
          >
            {leftCollapsed ? <ChevronRight /> : <ChevronLeft />}
          </button>
        </div>
      </div>

      {leftPanelView === 'list' && (
        <>
          <UploadZone onFiles={onUpload} />
          {library.error && (
            <div className="msg-error" role="alert">
              Could not refresh the library. <button className="ghost-btn" onClick={library.retry}>Retry</button>
            </div>
          )}
          {actionError && <div className="msg-error" role="alert">{actionError}</div>}
          {documents.filter((doc) => doc.confirmationPending).map((doc) => (
            <div key={doc.id} className="msg-error" role="status">
              Upload confirmation incomplete for {doc.title}.{' '}
              <button
                className="ghost-btn"
                disabled={doc.status === 'uploading'}
                onClick={() => void retryConfirmation(doc.id)}
              >
                Retry confirmation
              </button>
            </div>
          ))}
          <div className="material-list-wrap">
            <div className="list-section-head">
              <span>library</span>
              <span className="count">{documents.length}</span>
              <span className="sort">↓ recent</span>
            </div>
            <div className="material-list">
              {documents.map((d) => (
                <MaterialRow
                  key={d.id}
                  doc={d}
                  active={selectedDocId === d.id}
                  onClick={(id) => {
                    if (leftCollapsed) onToggleCollapsed()
                    openDocument(id)
                  }}
                  onDelete={onDelete}
                  collapsed={leftCollapsed}
                />
              ))}
            </div>
          </div>
          {!LOCAL_DEMO && <div className="resolver-bar">
            <button
              className="resolver-btn"
              onClick={onResolverClick}
              disabled={resolverDisabled}
              aria-busy={scanning}
            >
              <span className="resolver-icon"><Sparkle /></span>
              <span className="resolver-text">
                <span className="resolver-title">
                  {scanning ? 'Checking…' : hasUnscanned ? 'Check for conflicts' : 'All files checked'}
                </span>
                <span className="resolver-sub">
                  {scanning
                    ? 'Scanning your files for disagreements — this runs in the background.'
                    : hasUnscanned
                      ? 'Spots disagreements between your files — the assistant asks before anything changes.'
                      : 'Nothing new to check. Upload more files to run another scan.'}
                </span>
              </span>
              {activeConflicts.length > 0 && (
                <span className="resolver-count">
                  <span className="n">{activeConflicts.length}</span>
                  <span className="lbl">flagged</span>
                </span>
              )}
            </button>
          </div>}
        </>
      )}

      {leftPanelView === 'detail' && selectedDoc && (
        <DetailView key={selectedDoc.id} doc={selectedDoc} onBack={backToList} />
      )}
    </>
  )
}
