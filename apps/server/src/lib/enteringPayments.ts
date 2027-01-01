import db from "./db";

// Which payment Sheet views each person left "Enter payments" on, kept with their login. Only how the page opens:
// whether they may type payments at all is the "<area>.payments" permission, checked on every save.
export const PAYMENT_AREAS = ["recon", "transport", "payroll", "dealers"] as const;
export type PaymentArea = (typeof PAYMENT_AREAS)[number];

let ensured: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await db.raw(`
        CREATE TABLE IF NOT EXISTS user_entering_payments (
          user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
          area text NOT NULL,
          is_on boolean NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (user_id, area)
        );
      `);
    })().catch((e) => {
      ensured = null;
      throw e;
    });
  }
  return ensured;
}

export async function enteringPayments(userId: string): Promise<PaymentArea[]> {
  await ensureTable();
  return db("user_entering_payments").where({ user_id: userId, is_on: true }).pluck("area");
}

export async function saveEnteringPayments(userId: string, area: PaymentArea, on: boolean): Promise<void> {
  await ensureTable();
  await db("user_entering_payments").insert({ user_id: userId, area, is_on: on, updated_at: db.fn.now() }).onConflict(["user_id", "area"]).merge();
}
