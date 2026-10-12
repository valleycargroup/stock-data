import db from "./db";

// A BUYBACK IS THE SAME CAR. The book keys a bought-back vehicle as its VIN
// with "BB" appended (e.g. ...190439BB) - a second row, not an edit to the
// first - so the original purchase and sale stay on the original row. From
// Darren's 30 Sept face: paper that comes back in after a buyback belongs to
// the buyback, not the original sale ("21 Sep 2026, RF190439 and GH166722
// were both sold, title sent, then bought back, and the new certificates
// landed on the old sold rows"). Anything arriving with a real VIN from
// outside the book (a certificate, another system) therefore has to be
// matched on the base VIN and sent to the most current row, BB included.
export function baseVin(vin: string): string {
  return vin.trim().toUpperCase().replace(/(BB)+$/, "");
}

// The live row for a car: among every vehicle row sharing this base VIN, the
// one with the latest ENTER DATE (purchase_date). Darren's build breaks a tie
// on sheet row order, which isn't stored here - a buyback is always entered
// after the row it buys back, so the longer (more-BB) VIN stands in for it.
export async function currentVehicleForVin(vin: string): Promise<{ id: string; vin: string } | null> {
  const base = baseVin(vin);
  if (!base) return null;

  const rows: { id: string; vin: string; purchase_date: string | Date | null }[] = await db("vehicle")
    .whereRaw("regexp_replace(upper(trim(vin)), '(BB)+$', '') = ?", [base])
    .select("id", "vin", "purchase_date");
  if (!rows.length) return null;

  const enteredAt = (d: string | Date | null) => (d ? new Date(d).getTime() : -1);
  rows.sort((a, b) => enteredAt(b.purchase_date) - enteredAt(a.purchase_date) || b.vin.length - a.vin.length);
  return { id: rows[0].id, vin: rows[0].vin };
}
