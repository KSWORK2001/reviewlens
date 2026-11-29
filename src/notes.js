// Your loose ends: things someone said would be done later ("Tristin said we'd add retries later"), kept per
// repository until they're done, then deleted. Each one is its own file, loose-ends/<id>.json, so notes added or
// finished at the same moment, even by separate processes, can't overwrite each other, and there's no lock to go stale.
// An ID is taken by creating an empty <id>.taken, which only one caller can create and nobody deletes, before its note
// is published. So an ID is never given out twice: a "done 3" from an old list, or one racing another, can only ever
// delete the note that was #3.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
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
  const taken = (await names(dir)).map((name) => /^(\d+)\.taken$/.exec(name)?.[1]).filter(Boolean).map(Number);
  let id = Math.max(0, ...taken) + 1;
  // wx fails when the marker exists, so an ID someone else just took is skipped.
  for (; ; id++) {
    try {
      await writeFile(join(folder(dir), `${id}.taken`), "", { flag: "wx" });
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  const note = { repo, text: text.trim(), createdAt: new Date().toISOString() };
  // Written in full, then renamed into place, so nobody reads a half-written note.
  const draft = join(folder(dir), `.${randomUUID()}`);
  await writeFile(draft, JSON.stringify(note, null, 1));
  await rename(draft, file(dir, id));
  return { id, ...note };
}

// Deletes the notes with these IDs and returns them; IDs that don't exist are an error, so a typo can't pass as done.
export async function removeNotes(dir, ids) {
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) throw new Error("Give the loose ends' IDs, like: note done 3 5");
  const notes = await loadNotes(dir);
  const missing = ids.filter((id) => !notes.some((n) => n.id === id));
  if (missing.length) throw new Error(`No loose end with ID ${missing.join(", ")}.`);
  // Deleted elsewhere at the same moment is done all the same.
  await Promise.all(ids.map((id) => unlink(file(dir, id)).catch(gone)));
  return notes.filter((n) => ids.includes(n.id));
}
