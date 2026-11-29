// Your loose ends: things someone said would be done later ("Tristin said we'd add retries later"), kept per
// repository in loose-ends.json until they're done, then deleted.
import { mkdir, readFile, rmdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const file = (dir) => join(dir, "loose-ends.json");

export const loadNotes = (dir) => readFile(file(dir), "utf8").then(JSON.parse, (err) => (err.code === "ENOENT" ? [] : Promise.reject(err)));
const saveNotes = (dir, notes) => writeFile(file(dir), JSON.stringify(notes, null, 1));

// One change at a time, even across processes, so two `note add`s run together can't drop each other's note.
// The lock is a folder, since making one is atomic. One older than 10 seconds was left by a crash and is taken over.
async function locked(dir, change) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, "loose-ends.lock");
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      const since = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (since > 10_000) await rmdir(lock).catch(() => {});
      else await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  try {
    return await change();
  } finally {
    await rmdir(lock);
  }
}

export async function addNote(dir, repo, text) {
  if (!text.trim()) throw new Error("Say what the loose end is, like: note add Tristin said we'd add retries later");
  return locked(dir, async () => {
    const notes = await loadNotes(dir);
    const note = { id: Math.max(0, ...notes.map((n) => n.id)) + 1, repo, text: text.trim(), createdAt: new Date().toISOString() };
    await saveNotes(dir, [...notes, note]);
    return note;
  });
}

// Deletes the notes with these IDs and returns them; IDs that don't exist are an error, so a typo can't pass as done.
export async function removeNotes(dir, ids) {
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) throw new Error("Give the loose ends' IDs, like: note done 3 5");
  return locked(dir, async () => {
    const notes = await loadNotes(dir);
    const missing = ids.filter((id) => !notes.some((n) => n.id === id));
    if (missing.length) throw new Error(`No loose end with ID ${missing.join(", ")}.`);
    await saveNotes(dir, notes.filter((n) => !ids.includes(n.id)));
    return notes.filter((n) => ids.includes(n.id));
  });
}
