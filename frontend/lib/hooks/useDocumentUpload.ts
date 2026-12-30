'use client'

import { useCallback } from 'react'
import { useDocumentStore } from '@/store/useDocumentStore'
import { presignDocument, uploadToStorage, confirmDocument, deleteDocument } from '@/lib/api'
import { fileTypeFromExtension, fileTypeToApi } from '@/lib/types'
import type { Document } from '@/lib/types'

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
      setDocuments((prev) => [optimistic, ...prev])

      function update(fields: Partial<Document>) {
        setDocuments((prev) => prev.map((doc) => doc.id === id ? { ...doc, ...fields } : doc))
      }

      let confirming = false
      try {
        const { document_id, presigned_url } = await presignDocument(file.name, fileTypeToApi(fileType), file.name)
        update({ id: document_id })
        id = document_id

        await uploadToStorage(presigned_url, file, (progress) => update({ progress }))

        confirming = true
        await confirmDocument(id)
        update({ status: 'uploaded', progress: undefined })
      } catch {
        const failReason = confirming
          ? 'The upload could not be confirmed. Refresh the library to check its status.'
          : 'The upload failed. Remove this entry and try uploading the file again.'
        update({ status: 'failed', progress: undefined, failReason })
        // A failed confirmation can still have queued ingestion on the server.
        if (!confirming && id !== tempId) {
          try {
            await deleteDocument(id)
            update({ id: tempId })
          } catch {
            update({ failReason: 'The upload failed. Delete the source before trying again.' })
          }
        }
      }
    }
  }, [setDocuments])

  return { upload }
}
