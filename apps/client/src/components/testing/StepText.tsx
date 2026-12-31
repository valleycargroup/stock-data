import type { ReactNode } from "react";

// A walkthrough step's "Do this", made easy to scan: one line per sentence (each an action), the words in quotes
// (buttons, boxes, columns as the screen names them) in bold, and side notes in brackets in smaller grey text.
// The plan's own wording is untouched; this only lays it out.

const ABBREVIATIONS = /\b(e\.g|i\.e|vs|etc|No|St|Mr|Ms|Dr)\.$/i;

// split into sentences, never inside brackets or quotes
export function sentences(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      // a whole sentence in brackets "(… search.)" ends there too
      if (depth === 0 && !quoted && text[i - 1] === ".") {
        const m = /^\s+(?=["“(A-Z0-9])/.exec(text.slice(i + 1));
        if (m) {
          out.push(text.slice(start, i + 1).trim());
          start = i + 1 + m[0].length;
          i = start - 1;
        }
      }
    }
    else if (ch === '"') quoted = !quoted;
    else if (ch === "“") quoted = true;
    else if (ch === "”") quoted = false;
    else if ((ch === "." || ch === "?" || ch === "!") && depth === 0 && !quoted) {
      const next = text.slice(i + 1);
      const m = /^\s+(?=["“(A-Z0-9])/.exec(next);
      if (m && !ABBREVIATIONS.test(text.slice(start, i + 1))) {
        out.push(text.slice(start, i + 1).trim());
        start = i + 1 + m[0].length;
        i = start - 1;
      }
    }
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

// quotes in bold, brackets in grey (brackets may hold quotes)
function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(\([^()]*\))|("[^"]+"|“[^”]+”)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) {
      parts.push(
        <span key={k++} className="text-xs text-muted-foreground">
          ({inline(m[1].slice(1, -1))})
        </span>,
      );
    } else {
      parts.push(
        <strong key={k++} className="font-semibold">
          {m[2]}
        </strong>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function StepText({ text }: { text: string }) {
  // a step may already hold its own line breaks; each line is split into sentences
  const lines = text.split("\n").flatMap((l) => (l.trim() ? sentences(l) : []));
  if (lines.length <= 1) return <div>{inline(text)}</div>;
  return (
    <ol className="space-y-1">
      {lines.map((l, i) => (
        <li key={i} className="flex gap-1.5">
          <span className="select-none text-muted-foreground">›</span>
          <span>{inline(l)}</span>
        </li>
      ))}
    </ol>
  );
}

// A step's "You should see": the plan writes several things to check as "• " lines; each becomes a bullet, other
// lines are split into sentences, one per line. Same bold quotes and grey brackets as "Do this".
export function ExpectText({ text }: { text: string }) {
  const lines = text.split("\n").filter((l) => l.trim());
  const items = lines.flatMap((l) =>
    /^\s*•\s*/.test(l) ? [{ bullet: true, text: l.replace(/^\s*•\s*/, "") }] : sentences(l).map((t) => ({ bullet: false, text: t })),
  );
  if (items.length <= 1) return <div>{inline(text)}</div>;
  return (
    <ul className="space-y-1">
      {items.map((it, i) => (
        <li key={i} className={it.bullet ? "flex gap-1.5" : ""}>
          {it.bullet && <span className="select-none text-muted-foreground">•</span>}
          <span>{inline(it.text)}</span>
        </li>
      ))}
    </ul>
  );
}
