import { act, renderHook } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useDocumentStore } from '@/store/useDocumentStore'
import { useDocumentUpload } from '@/lib/hooks/useDocumentUpload'
import { presignDocument, uploadToStorage, confirmDocument, listDocuments } from '@/lib/api'
import { useDocuments } from '@/lib/hooks/useDocuments'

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
