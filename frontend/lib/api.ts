import { createClient } from './supabase'
import { LOCAL_DEMO, LOCAL_DEMO_API, LOCAL_DEMO_TOKEN } from './localDemo'

export const BACKEND = LOCAL_DEMO ? LOCAL_DEMO_API : (process.env.NEXT_PUBLIC_BACKEND_URL ?? 'http://localhost:8000').replace(/\/$/, '')

export async function requireSession() {
  if (LOCAL_DEMO) return { access_token: LOCAL_DEMO_TOKEN, user: { id: LOCAL_DEMO_TOKEN } }
  const { data: { session }, error } = await createClient().auth.getSession()
  if (error) throw error
  if (!session?.access_token) throw new Error('Not authenticated')
  return session
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const session = await requireSession()
  const headers = new Headers(init?.headers)
  headers.set('Authorization', 'Bearer ' + session.access_token)
  if (init?.body) headers.set('Content-Type', 'application/json')
  const timeout = AbortSignal.timeout(20_000)
  const signal = init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout
  const res = await fetch(BACKEND + path, { ...init, headers, signal })
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`)
  if (res.status === 204) return undefined as T
  return res.json()
}

export interface DocumentResponse {
  id: string
  title: string
  file_type: string
  status: string
  has_conflict: boolean
  scanned: boolean
  created_at: string
  wiki_page: string | null
  summary: string | null
  topics: string[]
}

export interface PresignResponse {
  document_id: string
  presigned_url: string
}

export function listDocuments(signal?: AbortSignal): Promise<DocumentResponse[]> {
  return apiFetch('/documents', { signal })
}

export function presignDocument(filename: string, file_type: string, title: string): Promise<PresignResponse> {
  return apiFetch('/documents/presign', {
    method: 'POST',
    body: JSON.stringify({ filename, file_type, title }),
  })
}

export function resolveConflicts(): Promise<void> {
  return apiFetch('/agent/resolve', { method: 'POST' })
}

export function confirmDocument(document_id: string): Promise<void> {
  return apiFetch('/documents/confirm', {
    method: 'POST',
    body: JSON.stringify({ document_id }),
  })
}

export async function getDocumentRaw(document_id: string): Promise<string> {
  const data = await apiFetch<{ raw: string }>(`/documents/${document_id}/raw`)
  return data.raw
}

export function deleteDocument(document_id: string): Promise<void> {
  return apiFetch(`/documents/${document_id}`, { method: 'DELETE' })
}

export function uploadToStorage(
  presignedUrl: string,
  file: File,
  onProgress: (pct: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', presignedUrl)
    xhr.timeout = 120_000
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new Error(`upload failed: ${xhr.status}`))
    }
    xhr.onerror = () => reject(new Error('upload network error'))
    xhr.ontimeout = () => reject(new Error('upload timed out'))
    xhr.onabort = () => reject(new Error('upload cancelled'))
    xhr.send(file)
  })
}
