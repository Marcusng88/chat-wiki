'use client'

import { useEffect, useState } from 'react'
import { useDocumentStore } from '@/store/useDocumentStore'
import { listDocuments } from '@/lib/api'
import { fileTypeFromApi, PROCESSING_STATUSES } from '@/lib/types'
import type { Document, DocumentStatus } from '@/lib/types'

export function rowToDocument(r: Awaited<ReturnType<typeof listDocuments>>[number]): Document {
  return {
    id: r.id,
    title: r.title,
    fileType: fileTypeFromApi(r.file_type),
    status: r.status as DocumentStatus,
    hasConflict: r.has_conflict,
    scanned: r.scanned,
    pages: 1,
    addedAt: new Date(r.created_at).toLocaleDateString(),
    size: '—',
    wikiPage: r.wiki_page ?? undefined,
    summary: r.summary ?? undefined,
    topics: r.topics.length > 0 ? r.topics : undefined,
  }
}

let latestRefresh = 0

export async function refreshDocuments(signal?: AbortSignal) {
  const refresh = ++latestRefresh
  const { documents: snapshot, setDocuments } = useDocumentStore.getState()
  let rows: Awaited<ReturnType<typeof listDocuments>>
  try {
    rows = await listDocuments(signal)
  } catch (error) {
    if (!signal?.aborted && refresh === latestRefresh) {
      useDocumentStore.setState({ refreshError: true })
    }
    throw error
  }
  if (signal?.aborted || refresh !== latestRefresh) return
  useDocumentStore.setState({ refreshError: false })

  const original = new Map(snapshot.map((doc) => [doc.id, doc]))
  setDocuments((current) => {
    const merged = new Map(current.filter((doc) => !original.has(doc.id)).map((doc) => [doc.id, doc]))
    const currentById = new Map(current.map((doc) => [doc.id, doc]))
    for (const row of rows) {
      const local = currentById.get(row.id)
      // A source removed while the request was in flight stays removed.
      if (!local && original.has(row.id)) continue
      const preserve = local && (
        local.status === 'uploading' ||
        (local.failReason && row.status === 'uploaded') ||
        (original.has(row.id) && original.get(row.id) !== local)
      )
      merged.set(row.id, preserve ? local : rowToDocument(row))
    }
    for (const doc of current) {
      if (doc.status === 'uploading' || doc.failReason) {
        if (!merged.has(doc.id)) merged.set(doc.id, doc)
      }
    }
    return [...merged.values()]
  })
}

export function useDocuments() {
  const isProcessing = useDocumentStore((s) => s.documents.some((d) => PROCESSING_STATUSES.has(d.status)))
  const pendingConfirmation = useDocumentStore((s) => s.documents.some(
    (doc) => doc.confirmationPending && doc.status !== 'uploading',
  ))
  const error = useDocumentStore((s) => s.refreshError)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    // Give a lost confirmation response time to reconcile without an endless poll.
    let confirmationChecks = pendingConfirmation ? 10 : 0
    async function refresh() {
      try {
        await refreshDocuments(controller.signal)
      } catch {
        // refreshDocuments publishes the error to the library retry control.
      }
      if (controller.signal.aborted) return
      if (isProcessing || confirmationChecks > 0) {
        confirmationChecks -= 1
        timer = setTimeout(refresh, 3000)
      }
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [attempt, isProcessing, pendingConfirmation])

  return { error, retry: () => setAttempt((current) => current + 1) }
}
