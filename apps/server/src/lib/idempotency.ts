import crypto from "crypto";
import db from "./db";
import { ensureCsvImportSourceSystem } from "./schema";

// Claims a CSV-import idempotency key (source_system = 'csv_import',
// see schema.ts). Returns true the first time this exact key is seen for
// this event_type - the caller should insert the row. Returns false if it's
// already been claimed - the caller should skip it. Built for BC
// commissions and cost lines, which have no natural per-row unique key in
// their source feed (unlike wholesale commissions, upserted directly by
// vehicle+role - see ingestWholesaleComm.ts), so the key here is a hash of
// the row's own stable fields: re-uploading the identical CSV produces the
// identical hash and gets skipped, while a genuinely new line (even for the
// same vehicle) gets a different hash and still gets inserted.
export async function claimCsvImportKey(eventType: string, key: string): Promise<boolean> {
  await ensureCsvImportSourceSystem();
  const inserted = await db("idempotency_key")
    .insert({ source_system: "csv_import", event_type: eventType, idempotency_key: key })
    .onConflict(["source_system", "event_type", "idempotency_key"])
    .ignore()
    .returning("id");
  return inserted.length > 0;
}

// Stable hash of a row's identifying fields, used as the idempotency_key
// value. Not a business key - just needs to be the same for the same row
// content across re-uploads of the same export.
export function hashRow(parts: (string | number | null)[]): string {
  return crypto.createHash("sha256").update(parts.map((p) => String(p ?? "")).join("|")).digest("hex");
}
