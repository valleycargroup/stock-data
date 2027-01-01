import db from "./db";

// How each person has set up Vehicles > Sheet view (columns hidden, VIN and STOCK # kept at the left), kept with
// their login so it follows them to any computer. Only how the page looks: never what they may see.
export interface SheetViewSettings {
  hidden: string[]; // column keys; a column added later shows until it is hidden
  pin: boolean;
}

let ensured: Promise<void> | null = null;
export function ensureSheetViewSettingsTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS user_sheet_view (
          user_id uuid PRIMARY KEY REFERENCES app_user(id) ON DELETE CASCADE,
          hidden jsonb NOT NULL DEFAULT '[]'::jsonb,
          pin boolean NOT NULL DEFAULT true,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

// null: this person has never saved any
export async function sheetViewSettings(userId: string): Promise<SheetViewSettings | null> {
  await ensureSheetViewSettingsTable();
  const row = await db("user_sheet_view").where({ user_id: userId }).first("hidden", "pin");
  return row ? { hidden: row.hidden, pin: row.pin } : null;
}

export async function saveSheetViewSettings(userId: string, s: SheetViewSettings): Promise<void> {
  await ensureSheetViewSettingsTable();
  await db("user_sheet_view")
    .insert({ user_id: userId, hidden: JSON.stringify([...new Set(s.hidden)]), pin: s.pin, updated_at: db.fn.now() })
    .onConflict("user_id")
    .merge();
}
