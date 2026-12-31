import type { NextFunction, Request, Response } from "express";
import db from "./db";
import { foldSpelling, setNameDirectory } from "./nameFold";
import { getSetting } from "./appSettings";

// People directory -> foldName() (lib/nameFold.ts). Every spelling in person_alias maps to its person's own name, so
// two spellings of one person are one person in every total, and a renamed person keeps their history (a rename keeps
// the old name as a spelling). Read again at most every 15 s (each server process on its own), and at once on this
// server after any People change (refreshNameDirectory(true)). Nothing is stored on the rows: the typed name stays as
// written, and who it is comes from People at the moment it is counted, so a link or unlink applies everywhere at once.

const TTL_MS = 15_000;
let loadedAt = 0;
let loading: Promise<void> | null = null;
let lastClash: string[] = [];

async function load(): Promise<void> {
  const on = await getSetting("peopleDirectoryCounts");
  const exists = (await db.raw("SELECT to_regclass('public.person_alias') AS t")).rows[0]?.t;
  if (!on || !exists) {
    setNameDirectory(null);
    lastClash = [];
    return;
  }
  const rows: { id: string; name: string; alias: string }[] = await db("person_alias as a").join("person as p", "p.id", "a.person_id").select("p.id", "p.name", "a.alias");
  // two people with the same own name would become one: those keep their spellings apart and are listed
  const owner = new Map<string, string>();
  const clash = new Set<string>();
  for (const r of rows) {
    const k = foldSpelling(r.name);
    if (owner.has(k) && owner.get(k) !== r.id) clash.add(k);
    else owner.set(k, r.id);
  }
  const map = new Map<string, string>();
  for (const r of rows) {
    const k = foldSpelling(r.name);
    if (clash.has(k)) continue;
    map.set(r.alias, k);
  }
  setNameDirectory(map.size ? map : null);
  lastClash = Array.from(clash).sort();
}

export async function refreshNameDirectory(force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < TTL_MS) return;
  if (!loading) {
    loading = load()
      .then(() => {
        loadedAt = Date.now();
      })
      .catch((e) => {
        console.error("People directory: could not load the names", e);
      })
      .finally(() => {
        loading = null;
      });
  }
  await loading;
}

// own names shared by two people (each keeps its spellings apart until one is renamed)
export const nameDirectoryClashes = () => lastClash;

export function nameDirectoryMiddleware(_req: Request, _res: Response, next: NextFunction) {
  refreshNameDirectory().then(() => next(), () => next());
}
