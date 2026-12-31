import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

import { LOCAL_DEMO, LOCAL_DEMO_API, LOCAL_DEMO_HOST } from './lib/localDemo'

const PUBLIC_PATHS = ['/sign-in', '/sign-up', '/reset-password']

export async function proxy(request: NextRequest) {
  if (LOCAL_DEMO) {
    if (request.headers.get('host') !== LOCAL_DEMO_HOST) return new NextResponse(null, { status: 404 })
    const path = request.nextUrl.pathname
    if (path === '/' || path.startsWith(LOCAL_DEMO_API + '/')) return NextResponse.next({ request })
    return new NextResponse(null, { status: 404 })
  }

  // The callback exchanges the code and writes its own session cookies.
  if (request.nextUrl.pathname === '/auth/callback') return NextResponse.next({ request })

  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
          Object.entries(headers).forEach(([key, value]) => supabaseResponse.headers.set(key, value))
        },
      },
    }
  )

  // IMPORTANT: no code between createServerClient and getUser
  const { data: { user } } = await supabase.auth.getUser()

  const path = request.nextUrl.pathname
  const isPublic = PUBLIC_PATHS.some(p => path === p || path.startsWith(p + '/'))

  if (!user && !isPublic) {
    return redirectWithCookies(new URL('/sign-in', request.url), supabaseResponse)
  }

  if (user && ((path === '/sign-in' && !request.nextUrl.searchParams.has('error')) || path === '/sign-up')) {
    return redirectWithCookies(new URL('/', request.url), supabaseResponse)
  }

  return supabaseResponse
}

function redirectWithCookies(url: URL, source: NextResponse) {
  const response = NextResponse.redirect(url)
  source.cookies.getAll().forEach((cookie) => response.cookies.set(cookie))
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
