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
  const rows = await listDocuments(signal)
  if (signal?.aborted || refresh !== latestRefresh) return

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
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        await refreshDocuments(controller.signal)
        if (!controller.signal.aborted) setError(false)
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
      if (isProcessing && !controller.signal.aborted) timer = setTimeout(refresh, 3000)
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [attempt, isProcessing])

  return { error, retry: () => setAttempt((current) => current + 1) }
}
