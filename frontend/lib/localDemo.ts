export const LOCAL_DEMO_HOST = '127.0.0.1:7337'
export const LOCAL_DEMO_API = '/api/local-demo'
export const LOCAL_DEMO_MAX_BYTES = 256 * 1024
export const LOCAL_DEMO_TOKEN = 'chat-wiki-local-demo'
export const LOCAL_DEMO = process.env.NODE_ENV === 'development' &&
  process.env.NEXT_PUBLIC_CHAT_WIKI_LOCAL_DEMO === '1'
