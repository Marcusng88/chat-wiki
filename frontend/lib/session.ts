import { createClient } from './supabase'

export async function account() {
  return (await createClient().auth.getUser()).data.user
}

export async function signOut() {
  const { error } = await createClient().auth.signOut()
  if (error) throw error
}

export const browserMode = false
export const generateWiki: ((id: string) => Promise<void>) | undefined = undefined
