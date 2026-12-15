// Your loose ends: things someone said would be done later ("Tristin said we'd add retries later"), kept per
// repository until they're done, then deleted. The issues you dismissed (dismissed/) are kept the same way.
// Each one is its own file, <kind>/<id>.json, so notes added or
// finished at the same moment, even by separate processes, can't overwrite each other, and there's no lock to go stale.
// An ID is taken by creating an empty <id>.taken, which only one caller can create and nobody deletes, before its note
// is published. So an ID is never given out twice: a "done 3" from an old list, or one racing another, can only ever
// delete the note that was #3.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const folder = (dir, kind) => join(dir, kind);
const file = (dir, kind, id) => join(folder(dir, kind), `${id}.json`);
const gone = (err) => (err.code === "ENOENT" ? null : Promise.reject(err));
const names = async (dir, kind) => (await readdir(folder(dir, kind)).catch(gone)) ?? [];

export async function loadRecords(dir, kind) {
  const notes = await Promise.all(
    (await names(dir, kind))
      .filter((name) => /^\d+\.json$/.test(name))
      // One finished between the listing and the read is simply gone.
      .map((name) => readFile(join(folder(dir, kind), name), "utf8").then((json) => ({ id: Number.parseInt(name, 10), ...JSON.parse(json) }), gone))
  );
  return notes.filter(Boolean).sort((a, b) => a.id - b.id);
}

export const loadNotes = (dir) => loadRecords(dir, "loose-ends");

export async function addNote(dir, repo, text) {
  if (!text.trim()) throw new Error("Say what the loose end is, like: note add Tristin said we'd add retries later");
  return addRecord(dir, "loose-ends", { repo, text: text.trim(), createdAt: new Date().toISOString() });
}

// Saves a record under the next free ID and returns it with its ID.
export async function addRecord(dir, kind, record) {
  await mkdir(folder(dir, kind), { recursive: true, mode: 0o700 });
  const taken = (await names(dir, kind)).map((name) => /^(\d+)\.taken$/.exec(name)?.[1]).filter(Boolean).map(Number);
  let id = Math.max(0, ...taken) + 1;
  // wx fails when the marker exists, so an ID someone else just took is skipped.
  for (; ; id++) {
    try {
      await writeFile(join(folder(dir, kind), `${id}.taken`), "", { flag: "wx" });
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
  }
  // Written in full, then renamed into place, so nobody reads a half-written note.
  const draft = join(folder(dir, kind), `.${randomUUID()}`);
  await writeFile(draft, JSON.stringify(record, null, 1));
  await rename(draft, file(dir, kind, id));
  return { id, ...record };
}

// Deletes the records with these IDs and returns them; IDs that don't exist are an error, so a typo can't pass as done.
// what: how to name them in errors ({ usage, one }).
export async function removeRecords(dir, kind, ids, what) {
  if (!ids.length || ids.some((id) => !Number.isInteger(id))) throw new Error(what.usage);
  const notes = await loadRecords(dir, kind);
  const missing = ids.filter((id) => !notes.some((n) => n.id === id));
  if (missing.length) throw new Error(`No ${what.one} with ID ${missing.join(", ")}.`);
  // Deleted elsewhere at the same moment is done all the same.
  await Promise.all(ids.map((id) => unlink(file(dir, kind, id)).catch(gone)));
  return notes.filter((n) => ids.includes(n.id));
}

export const removeNotes = (dir, ids) => removeRecords(dir, "loose-ends", ids, { usage: "Give the loose ends' IDs, like: note done 3 5", one: "loose end" });
