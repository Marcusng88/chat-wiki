'use client'

import { useCallback } from 'react'
import { LOCAL_DEMO, LOCAL_DEMO_MAX_BYTES } from '@/lib/localDemo'
import { useDocumentStore } from '@/store/useDocumentStore'
import { presignDocument, uploadToStorage, confirmDocument, deleteDocument } from '@/lib/api'
import { fileTypeFromExtension, fileTypeToApi } from '@/lib/types'
import { refreshDocuments } from './useDocuments'
import type { Document } from '@/lib/types'

function updateUpload(id: string, fields: Partial<Document>) {
  useDocumentStore.getState().setDocuments((docs) =>
    docs.map((doc) => doc.id === id ? { ...doc, ...fields } : doc),
  )
}

function replaceUploadId(id: string, nextId: string) {
  useDocumentStore.setState((state) => ({
    // The server may return the durable row in a list request before presign responds.
    documents: state.documents
      .filter((doc) => doc.id !== nextId)
      .map((doc) => doc.id === id ? { ...doc, id: nextId } : doc),
    selectedDocId: state.selectedDocId === id ? nextId : state.selectedDocId,
  }))
}

async function finishUpload(id: string) {
  try {
    await confirmDocument(id)
    updateUpload(id, { status: 'uploaded', progress: undefined, confirmationPending: undefined, failReason: undefined })
    return true
  } catch {
    // Ingestion may already be queued when the confirmation response is lost.
    updateUpload(id, {
      status: 'failed',
      progress: undefined,
      confirmationPending: true,
      failReason: 'Could not confirm the upload. Retry confirmation to check or start ingestion.',
    })
    return false
  }
}

export function useDocumentUpload() {
  const setDocuments = useDocumentStore((s) => s.setDocuments)

  const upload = useCallback(async (files: File[]) => {
    for (const file of files) {
      const fileType = fileTypeFromExtension(file.name)
      const tempId = `tmp-${crypto.randomUUID()}`
      let id = tempId
      const optimistic: Document = {
        id, title: file.name, fileType, status: 'uploading', progress: 0,
        hasConflict: false, scanned: false, pages: 1, addedAt: 'just now',
        size: file.size ? `${(file.size / 1024).toFixed(0)} KB` : '— KB',
      }
      if (LOCAL_DEMO && (!/\.(md|txt)$/i.test(file.name) || file.size > LOCAL_DEMO_MAX_BYTES)) {
        setDocuments((prev) => [{ ...optimistic, status: 'failed', progress: undefined,
          failReason: 'Use a TXT or Markdown file up to 256 KiB in the local demo.',
        }, ...prev])
        continue
      }
      setDocuments((prev) => [optimistic, ...prev])

      try {
        const { document_id, presigned_url } = await presignDocument(file.name, fileTypeToApi(fileType), file.name)
        replaceUploadId(id, document_id)
        id = document_id
        await uploadToStorage(presigned_url, file, (progress) => updateUpload(id, { progress }))
      } catch {
        updateUpload(id, {
          status: 'failed',
          progress: undefined,
          failReason: 'The upload failed. Remove this entry and try uploading the file again.',
        })
        if (id !== tempId) {
          if (LOCAL_DEMO) {
            // PUT may have committed the source even if its response was lost.
            await refreshDocuments().catch(() => {})
            continue
          }
          try {
            await deleteDocument(id)
            replaceUploadId(id, tempId)
          } catch {
            updateUpload(id, { failReason: 'The upload failed. Delete the source before trying again.' })
          }
        }
        continue
      }

      await finishUpload(id)
    }
  }, [setDocuments])

  const retryConfirmation = useCallback(async (id: string) => {
    const doc = useDocumentStore.getState().documents.find((doc) => doc.id === id)
    if (!doc?.confirmationPending || doc.status === 'uploading') return
    updateUpload(id, { status: 'uploading', progress: 100 })
    if (!await finishUpload(id)) {
      // A retry can conflict with ingestion that already started after a lost response.
      try {
        await refreshDocuments()
      } catch {
        // The library shows its retry control when refreshDocuments fails.
      }
    }
  }, [])

  return { upload, retryConfirmation }
}
