// Your loose ends: things someone said would be done later ("Tristin said we'd add retries later"), kept per
// repository until they're done, then deleted. Each one is its own file, loose-ends/<id>.json, so notes added or
// finished at the same moment, even by separate processes, can't overwrite each other, and there's no lock to go stale.
// A finished note leaves an empty <id>.done, so its ID is never given out again: a "done 3" from an old list, or one
// racing another, can only ever delete the note that was #3.
import { randomUUID } from "node:crypto";
import { link, mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const folder = (dir) => join(dir, "loose-ends");
const file = (dir, id) => join(folder(dir), `${id}.json`);
const gone = (err) => (err.code === "ENOENT" ? null : Promise.reject(err));

const names = async (dir) => (await readdir(folder(dir)).catch(gone)) ?? [];

export async function loadNotes(dir) {
  const notes = await Promise.all(
    (await names(dir))
      .filter((name) => /^\d+\.json$/.test(name))
      // One finished between the listing and the read is simply gone.
      .map((name) => readFile(join(folder(dir), name), "utf8").then((json) => ({ id: Number.parseInt(name, 10), ...JSON.parse(json) }), gone))
  );
  return notes.filter(Boolean).sort((a, b) => a.id - b.id);
}

export async function addNote(dir, repo, text) {
  if (!text.trim()) throw new Error("Say what the loose end is, like: note add Tristin said we'd add retries later");
  await mkdir(folder(dir), { recursive: true, mode: 0o700 });
  const note = { repo, text: text.trim(), createdAt: new Date().toISOString() };
  // Written in full first, then linked to the next free ID. A link fails when its name exists, so an ID another note
  // just took is skipped, and nobody ever reads a half-written note.
  const draft = join(folder(dir), `.${randomUUID()}`);
  await writeFile(draft, JSON.stringify(note, null, 1));
  try {
    const used = (await names(dir)).map((name) => /^(\d+)\.(?:json|done)$/.exec(name)?.[1]).filter(Boolean).map(Number);
    for (let id = Math.max(0, ...used) + 1; ; id++) {
      try {
        await link(draft, file(dir, id));
        return { id, ...note };
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
      }
    }
  } finally {
    await unlink(draft);
  }
}

// Deletes the notes with these IDs and returns them; IDs that don't exist are an error, so a typo can't pass as done.
export async function removeNotes(dir, ids) {
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) throw new Error("Give the loose ends' IDs, like: note done 3 5");
  const notes = await loadNotes(dir);
  const missing = ids.filter((id) => !notes.some((n) => n.id === id));
  if (missing.length) throw new Error(`No loose end with ID ${missing.join(", ")}.`);
  // The .done goes first, so the ID is never free for a new note; deleted elsewhere at the same moment is done all the same.
  await Promise.all(ids.map(async (id) => (await writeFile(join(folder(dir), `${id}.done`), ""), await unlink(file(dir, id)).catch(gone))));
  return notes.filter((n) => ids.includes(n.id));
}
