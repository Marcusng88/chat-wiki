import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { LOCAL_DEMO, LOCAL_DEMO_API, LOCAL_DEMO_HOST, LOCAL_DEMO_MAX_BYTES, LOCAL_DEMO_TOKEN } from '@/lib/localDemo'
import { answer } from '@/lib/local-demo/answer.mjs'

export const runtime = 'nodejs'

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function readText(request: Request, limit: number) {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      size += value.byteLength
      if (size > limit) throw new RequestError(413, 'Request exceeds the local demo size limit')
      text += decoder.decode(value, { stream: true })
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (error instanceof RequestError) throw error
    throw new RequestError(400, 'Expected UTF-8 text')
  } finally {
    reader.releaseLock()
  }
}

async function readJson<T>(request: Request, schema: z.ZodType<T>, limit = 4096): Promise<T> {
  const text = await readText(request, limit)
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new RequestError(400, 'Invalid JSON')
  }
  const input = schema.safeParse(value)
  if (!input.success) throw new RequestError(400, 'Invalid request data')
  return input.data
}

const presignInput = z.object({
  filename: z.string().min(1).max(255),
  title: z.string().trim().min(1).max(255),
  file_type: z.enum(['txt', 'md']),
})

const confirmInput = z.object({ document_id: z.uuid() })

const chatInput = z.object({
  runId: z.uuid(),
  threadId: z.string().min(1).max(150),
  messages: z.tuple([z.object({ role: z.literal('user'), content: z.string().trim().min(1) })]),
})

function eventStream(threadId: string, runId: string, content: string) {
  const messageId = randomUUID()
  const events = [
    { type: 'RUN_STARTED', threadId, runId },
    { type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' },
    { type: 'TEXT_MESSAGE_CONTENT', messageId, delta: content },
    { type: 'TEXT_MESSAGE_END', messageId },
    { type: 'RUN_FINISHED', threadId, runId },
  ]
  return new Response(events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const host = request.headers.get('host')
  const origin = request.headers.get('origin')
  if (!LOCAL_DEMO || host !== LOCAL_DEMO_HOST || (origin && origin !== 'http://' + LOCAL_DEMO_HOST)) {
    return new Response(null, { status: 404 })
  }
  const { path } = await context.params
  const [top, action, item] = path
  const isUpload = request.method === 'PUT' && top === 'documents' && action === 'upload' && path.length === 3
  if (!isUpload && request.headers.get('authorization') !== 'Bearer ' + LOCAL_DEMO_TOKEN) {
    return new Response(null, { status: 401 })
  }

  try {
    const { getLibrary } = await import('@/lib/local-demo/database.mjs')
    const library = getLibrary()
    if (isUpload) {
      if (!z.uuid().safeParse(item).success) return new Response(null, { status: 404 })
      const raw = await readText(request, LOCAL_DEMO_MAX_BYTES)
      if (!raw.trim() || raw.includes('\0')) throw new RequestError(400, 'Upload must contain UTF-8 text')
      if (!library.upload(item, raw)) return new Response(null, { status: 404 })
      return new Response(null, { status: 204 })
    }
    switch (request.method + ' ' + path.join('/')) {
      case 'GET documents':
        return Response.json(library.list())
      case 'POST documents/presign': {
        const { filename, title, file_type } = await readJson(request, presignInput)
        if (!filename.toLowerCase().endsWith('.' + file_type)) {
          throw new RequestError(415, 'The local demo accepts TXT and Markdown')
        }
        const id = library.reserve(title, file_type)
        return Response.json({ document_id: id, presigned_url: LOCAL_DEMO_API + '/documents/upload/' + id })
      }
      case 'POST documents/confirm': {
        const { document_id } = await readJson(request, confirmInput)
        if (typeof library.raw(document_id) !== 'string') {
          throw new RequestError(409, 'Source has no uploaded content')
        }
        return new Response(null, { status: 204 })
      }
      case 'POST agent/chat': {
        const { runId, threadId, messages } = await readJson(request, chatInput, LOCAL_DEMO_MAX_BYTES)
        return eventStream(threadId, runId, answer(messages[0].content, library))
      }
    }
    if (top === 'documents' && action && z.uuid().safeParse(action).success) {
      if (request.method === 'GET' && path.length === 3 && item === 'raw') {
        const raw = library.raw(action)
        if (typeof raw === 'string') return Response.json({ raw })
      }
      if (request.method === 'DELETE' && path.length === 2 && library.delete(action)) {
        return new Response(null, { status: 204 })
      }
    }
    return new Response(null, { status: 404 })
  } catch (error) {
    if (error instanceof RequestError) return Response.json({ detail: error.message }, { status: error.status })
    console.error('Local demo request failed', error)
    return Response.json({ detail: 'Local demo request failed' }, { status: 500 })
  }
}

export { handle as GET, handle as POST, handle as PUT, handle as DELETE }
