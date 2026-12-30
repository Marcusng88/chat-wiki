import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useDocumentStore } from '@/store/useDocumentStore'
import { useDocumentUpload } from '@/lib/hooks/useDocumentUpload'
import { presignDocument, uploadToStorage, confirmDocument, listDocuments } from '@/lib/api'
import { refreshDocuments, rowToDocument, useDocuments } from '@/lib/hooks/useDocuments'

vi.mock('@/lib/api', () => ({
  presignDocument: vi.fn(),
  uploadToStorage: vi.fn(),
  confirmDocument: vi.fn(),
  deleteDocument: vi.fn().mockRejectedValue(new Error("cleanup unavailable")),
  listDocuments: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  useDocumentStore.setState(useDocumentStore.getInitialState())
  vi.mocked(presignDocument).mockResolvedValue({
    document_id: 'fixture-document',
    presigned_url: 'https://storage.invalid/fixture',
  })
})

it('marks the server-assigned document as failed when the PUT fails', async () => {
  vi.mocked(uploadToStorage).mockRejectedValueOnce(new Error('network failed'))
  const { result } = renderHook(useDocumentUpload)
  await act(() => result.current.upload([new File(['fixture'], 'sample.txt')]))

  expect(confirmDocument).not.toHaveBeenCalled()
  expect(useDocumentStore.getState().documents).toMatchObject([
    { id: 'fixture-document', status: 'failed', progress: undefined },
  ])
})

it('keeps an in-flight upload when the initial library fetch returns an older snapshot', async () => {
  const uploadStarted = Promise.withResolvers<void>()
  const put = Promise.withResolvers<void>()
  const rows = Promise.withResolvers<Awaited<ReturnType<typeof listDocuments>>>()
  vi.mocked(listDocuments).mockReturnValueOnce(rows.promise)
  vi.mocked(uploadToStorage).mockImplementationOnce(() => {
    uploadStarted.resolve()
    return put.promise
  })

  const { result } = renderHook(() => {
    useDocuments()
    return useDocumentUpload()
  })
  let upload!: Promise<void>
  await act(async () => {
    upload = result.current.upload([new File(['fixture'], 'sample.txt')])
    await uploadStarted.promise
  })
  await act(async () => {
    rows.resolve([])
  })
  expect(useDocumentStore.getState().documents).toMatchObject([
    { id: 'fixture-document', status: 'uploading' },
  ])
  await act(async () => {
    put.resolve()
    await upload
  })
  expect(useDocumentStore.getState().documents).toMatchObject([
    { id: 'fixture-document', status: 'uploaded' },
  ])
})

const serverRow: Awaited<ReturnType<typeof listDocuments>>[number] = {
  id: 'fixture-document', title: 'sample.txt', file_type: 'txt', status: 'uploaded',
  has_conflict: false, scanned: false, created_at: '2026-12-30',
  wiki_page: null, summary: null, topics: [],
}

it('deduplicates an uploaded row visible before the presign response resolves', async () => {
  const presign = Promise.withResolvers<Awaited<ReturnType<typeof presignDocument>>>()
  const uploadStarted = Promise.withResolvers<void>()
  const put = Promise.withResolvers<void>()
  vi.mocked(presignDocument).mockReturnValueOnce(presign.promise)
  vi.mocked(listDocuments).mockResolvedValue([serverRow])
  vi.mocked(uploadToStorage).mockImplementationOnce(() => {
    uploadStarted.resolve()
    return put.promise
  })
  const { result } = renderHook(useDocumentUpload)
  let upload!: Promise<void>
  await act(async () => {
    upload = result.current.upload([new File(['fixture'], 'sample.txt')])
    await refreshDocuments()
    expect(useDocumentStore.getState().documents).toHaveLength(2)
    presign.resolve({ document_id: serverRow.id, presigned_url: 'https://storage.invalid/fixture' })
    await uploadStarted.promise
  })
  expect(useDocumentStore.getState().documents).toMatchObject([{ id: serverRow.id, status: 'uploading' }])
  await act(async () => {
    put.resolve()
    await upload
  })
})

it('keeps checking an uncertain confirmation until authoritative ingestion state arrives', async () => {
  vi.useFakeTimers()
  try {
    vi.mocked(listDocuments).mockResolvedValue([])
    vi.mocked(confirmDocument).mockRejectedValueOnce(new Error('response lost'))
    const { result } = renderHook(() => {
      useDocuments()
      return useDocumentUpload()
    })
    await act(async () => {})
    vi.mocked(listDocuments).mockResolvedValue([serverRow])
    await act(() => result.current.upload([new File(['fixture'], 'sample.txt')]))
    expect(useDocumentStore.getState().documents[0]).toMatchObject({ confirmationPending: true })
    vi.mocked(listDocuments).mockResolvedValue([{ ...serverRow, status: 'ready' }])
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(useDocumentStore.getState().documents).toMatchObject([{ id: serverRow.id, status: 'ready' }])
    expect(useDocumentStore.getState().documents[0].confirmationPending).toBeUndefined()
  } finally {
    vi.useRealTimers()
  }
})

it('lets the user retry confirmation without uploading the file again', async () => {
  vi.mocked(confirmDocument).mockRejectedValueOnce(new Error('response lost'))
  const { result } = renderHook(useDocumentUpload)
  await act(() => result.current.upload([new File(['fixture'], 'sample.txt')]))
  await act(() => result.current.retryConfirmation(serverRow.id))

  expect(confirmDocument).toHaveBeenCalledTimes(2)
  expect(uploadToStorage).toHaveBeenCalledTimes(1)
  expect(useDocumentStore.getState().documents).toMatchObject([
    { id: serverRow.id, status: 'uploaded', confirmationPending: undefined },
  ])
})

it('exposes a failed review refresh through the library retry state', async () => {
  vi.mocked(listDocuments).mockResolvedValue([])
  const { result } = renderHook(useDocuments)
  await act(async () => {})
  expect(result.current.error).toBe(false)

  vi.mocked(listDocuments).mockRejectedValueOnce(new Error('review refresh failed'))
  await act(async () => {
    await expect(refreshDocuments()).rejects.toThrow('review refresh failed')
  })
  expect(result.current.error).toBe(true)
  await act(async () => result.current.retry())
  expect(result.current.error).toBe(false)
})

it('reconciles an already accepted confirmation when another upload is still pending', async () => {
  const pending = { ...rowToDocument(serverRow), status: 'failed' as const, confirmationPending: true, failReason: 'response lost' }
  useDocumentStore.setState({ documents: [pending, { ...pending, id: 'other' }] })
  vi.mocked(confirmDocument).mockRejectedValueOnce(new Error('already accepted'))
  vi.mocked(listDocuments).mockResolvedValueOnce([{ ...serverRow, status: 'ready' }, { ...serverRow, id: 'other' }])
  const { result } = renderHook(useDocumentUpload)

  await act(() => result.current.retryConfirmation(serverRow.id))

  expect(useDocumentStore.getState().documents).toMatchObject([
    { id: serverRow.id, status: 'ready' },
    { id: 'other', confirmationPending: true },
  ])
  expect(uploadToStorage).not.toHaveBeenCalled()
})
