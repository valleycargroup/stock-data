// Name folding and the one BC exclusion, ported verbatim from the 17 Sept
// handoff package's source/part2_engine.js (NAME_FOLD, BC_EXCLUDE) - the
// authoritative build's own fix for the "1,191 name-string variants for a
// few hundred real people" problem the 8 Sept handoff doc describes.
//
// Found via VB-814's re-check: the earlier prototype-only review (VB-800)
// looked for a BC commission rate card. The real build has no rate-card
// validation anywhere - it's pure manual entry - but it DOES fold names and
// explicitly excludes one person from the BC leaderboard. That's the actual
// rule to port, not a rate card.

const NAME_FOLD: [RegExp, string][] = [
  [/^NICOLE$/, "NICOLE LOMBARDO"],
  [/^STACEY$/, "STACEY KUSHNIRUK"],
  [/^ROBB( BERGLUND)?$/, "ROB BERGLUND"],
  [/^TREVOR( OSTRANDER)?$/, "TREVER OSTRANDER"],
  [/^TREVER OSTRANDFER$/, "TREVER OSTRANDER"],
  [/^ANNA$/, "ANNA AZEVEDO"],
  [/^MARVIN$/, "MARVIN SAMAYOA"],
  [/^HALEY$/, "HALEY FRANCISCONI"],
  [/^MATTHEW TAHN$/, "MATTHEW TANH"],
];

// The spelling alone (capitals, spaces, Darren's NAME_FOLD). The People directory matches spellings with this.
export function foldSpelling(raw: string): string {
  // Collapse internal whitespace too, not just leading/trailing - found via
  // VB-814: "JAMES  ONKEN" (double space) slipped past an exact-match
  // exclusion check against "JAMES ONKEN" (single space) for exactly this
  // reason.
  const up = raw.trim().replace(/\s+/g, " ").toUpperCase();
  for (const [pattern, canonical] of NAME_FOLD) {
    if (pattern.test(up)) return canonical;
  }
  return up;
}

// People directory (Michael 2026-12-09): every spelling a person is known by counts as that one person, everywhere a
// name is grouped or compared (payroll, the rep board, Buy Center, a rep's own cars). lib/nameDirectory.ts loads the
// map (spelling -> the person's own name) from People and refreshes it; with Settings > Book Rules "Count people by the
// People directory" off, or before People has anyone, this is the spelling alone, as before.
let directory: Map<string, string> | null = null;
export function setNameDirectory(map: Map<string, string> | null): void {
  directory = map;
}

// Who a typed name is: the person's own name when People knows the spelling, else the spelling.
export function foldName(raw: string): string {
  const k = foldSpelling(raw);
  return directory?.get(k) ?? k;
}

// "Darren: leave him out - an override, not a buyer. Sits on 98% of BC
// cars." Excluded from the Buy Center leaderboard specifically, not from
// wholesale rep reporting - this is a BC-only override role.
export const BC_EXCLUDE = new Set(["JAMES ONKEN"]);
