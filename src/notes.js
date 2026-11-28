// Your loose ends: things someone said would be done later ("Tristin said we'd add retries later"), kept per
// repository in loose-ends.json until they're done, then deleted.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const file = (dir) => join(dir, "loose-ends.json");

export const loadNotes = (dir) => readFile(file(dir), "utf8").then(JSON.parse, (err) => (err.code === "ENOENT" ? [] : Promise.reject(err)));
const saveNotes = async (dir, notes) => {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(file(dir), JSON.stringify(notes, null, 1));
};

export async function addNote(dir, repo, text) {
  if (!text.trim()) throw new Error("Say what the loose end is, like: note add Tristin said we'd add retries later");
  const notes = await loadNotes(dir);
  const note = { id: Math.max(0, ...notes.map((n) => n.id)) + 1, repo, text: text.trim(), createdAt: new Date().toISOString() };
  await saveNotes(dir, [...notes, note]);
  return note;
}

// Deletes the notes with these IDs and returns them; IDs that don't exist are an error, so a typo can't pass as done.
export async function removeNotes(dir, ids) {
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) throw new Error("Give the loose ends' IDs, like: note done 3 5");
  const notes = await loadNotes(dir);
  const missing = ids.filter((id) => !notes.some((n) => n.id === id));
  if (missing.length) throw new Error(`No loose end with ID ${missing.join(", ")}.`);
  await saveNotes(dir, notes.filter((n) => !ids.includes(n.id)));
  return notes.filter((n) => ids.includes(n.id));
}
