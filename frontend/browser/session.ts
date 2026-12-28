import { clearHistory, reset } from "./runtime";

export const browserMode = true;
export { generateWiki } from "./runtime";
export async function account(): Promise<{
  id: string;
  email?: string;
} | null> {
  return null;
}
export const signOut = reset;
export async function newThread() {
  await clearHistory();
  return crypto.randomUUID();
}
