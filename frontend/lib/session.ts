import { createClient } from './supabase'

export async function account() {
  return (await createClient().auth.getUser()).data.user
}

export async function signOut() {
  await createClient().auth.signOut()
}

export async function newThread() {
  const { data: { session } } = await createClient().auth.getSession()
  return `${session?.user?.id ?? 'anon'}-${Date.now()}`
}

export const browserMode = false
export const generateWiki: ((id: string) => Promise<void>) | undefined = undefined
