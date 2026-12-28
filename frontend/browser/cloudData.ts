import { open, save } from "./storage";
export const description =
  "Sync extracted documents, review decisions and chat. Original attachments stay on this device. For sample searches, Neon also receives a query embedding for vector search.";
export async function capture() {
  const { docs, history, decisions } = await open();
  return { docs, history, decisions };
}
export async function apply(value: Awaited<ReturnType<typeof capture>>) {
  const before = await open();
  const originals = Object.fromEntries(
    Object.entries(before.originals).filter(([id]) =>
      value.docs.some((doc: { id: string }) => doc.id === id),
    ),
  );
  await save({ ...value, originals, rev: before.rev });
}
