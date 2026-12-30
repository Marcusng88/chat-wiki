// Public metadata and denial checks only. No session, document or model calls.
function origin(name) {
  const value = process.env[name]
  if (!value) throw new Error('Missing ' + name)
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.origin !== value) {
    throw new Error(name + ' must be a bare HTTPS origin or localhost')
  }
  return url.origin
}

const web = origin('CHAT_WIKI_ORIGIN')
const api = origin('NEXT_PUBLIC_BACKEND_URL')
const auth = origin('NEXT_PUBLIC_SUPABASE_URL')
const apikey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!apikey) throw new Error('Missing NEXT_PUBLIC_SUPABASE_ANON_KEY')

async function verify(label, url, test, options = {}) {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60000), ...options })
    if (!await test(response)) throw new Error('Unexpected HTTP ' + response.status)
    console.log('PASS', label)
  } catch (error) {
    process.exitCode = 1
    console.error('FAIL', label, error.cause?.code ?? error.message)
  }
}

await verify('Protected workspace', web, response => {
  const target = new URL(response.headers.get('location') ?? '/', web)
  return [302, 303, 307, 308].includes(response.status) && target.origin === web && target.pathname === '/sign-in'
})
await verify('Email sign-in', auth + '/auth/v1/settings', async response =>
  response.ok && (await response.json()).external?.email === true, { headers: { apikey } })
await verify('API health', api + '/health', async response =>
  response.ok && (await response.json()).status === 'ok')
await verify('Private library', api + '/documents', response => response.status === 401)
await verify('Upload preflight', api + '/documents/presign', response =>
  response.ok && response.headers.get('access-control-allow-origin') === web,
  { method: 'OPTIONS', headers: { Origin: web, 'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'authorization, content-type' } })
