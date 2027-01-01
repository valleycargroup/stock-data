import db from "./db";
import { baseVin } from "./vin";
import { channelName, expectedPack, loadBookConfig, marketContaining } from "./bookConfig";
import { decideDriveway, defaultBookFrom, drivewayRule, savedBookFrom } from "./crmAutoAdd";
import { getSetting } from "./appSettings";
import { ensureFleetCommandTables } from "./schema";

// Add Vehicle: what the apps already know about a VIN the book does not have yet, read from Stock Data's own copies
// of them (crm_vehicle, auction_sale, fleet_command_vehicle; never the apps themselves). Michael 2026-12-15: "in
// that order: purchase, sell, recon": the CRM first (the purchase), then the Auction (the sale), then Fleet Command
// (recon, and what it knows of a car bought elsewhere). Each field comes from the first app that has it.

export type AppName = "CRM" | "Auction" | "Fleet Command";
export interface AppSuggestion {
  value: string | number;
  from: AppName;
}
export interface AppLookup {
  inBook: { id: string; vin: string } | null;
  apps: AppName[]; // the apps that have the VIN, in order
  fields: Record<string, AppSuggestion>;
}

const day = (d: unknown): string | null => {
  if (!d) return null;
  const s = d instanceof Date ? d.toISOString() : String(d);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

export async function lookupInApps(vinIn: string): Promise<AppLookup> {
  const base = baseVin(vinIn);
  const inBook = await db("vehicle")
    .whereRaw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') = ?", [base])
    .first("id", "vin");
  await ensureFleetCommandTables();
  const [crm, sale, fc] = await Promise.all([
    db("crm_vehicle").where({ base_vin: base }).orderByRaw("purchase_date desc nulls last").first().catch(() => undefined),
    db("auction_sale").where({ base_vin: base, sale_stands: true }).orderByRaw("po_date desc nulls last").first().catch(() => undefined),
    db("fleet_command_vehicle").where({ base_vin: base }).orderByRaw("coalesce(purchase_date, enter_date) desc nulls last").first().catch(() => undefined),
  ]);

  const cfg = await loadBookConfig();
  const fields: Record<string, AppSuggestion> = {};
  const put = (field: string, value: string | number | null | undefined, from: AppName) => {
    if (value === null || value === undefined || value === "" || fields[field]) return;
    fields[field] = { value, from };
  };

  // 1. The CRM: the purchase
  if (crm) {
    put("purchase_price", num(crm.purchase_price), "CRM");
    put("purchase_date", day(crm.purchase_date), "CRM");
    put("stock_number", crm.stock_number?.trim() || null, "CRM");
    if (crm.buy_center) put("from_raw", (await savedBookFrom()).get(crm.buy_center) ?? defaultBookFrom(crm.buy_center), "CRM");
    put("origin", [crm.city, crm.state].filter(Boolean).join(", ").toUpperCase() || null, "CRM");
    put("location", marketContaining(cfg, crm.buy_center)?.name ?? null, "CRM");
    // the channel the CRM feed would give it: Book Rules' driveway rule (the buyer's answer and / or the Auction's
    // Driveway Vehicles location, then the DRIVEWAY register), else the apps' channel (Book setup)
    const driveway = cfg.channels.find((c) => c.active && c.counts_as === "buy_center" && c.bc_kind === "driveway")?.name;
    const worked = !!(await getSetting("crmAutoChannel"));
    const onRegister = await db("driveway_register").whereRaw("regexp_replace(upper(trim(vin)), '(BB[2-9]{0,1})+$', '') = ?", [base]).first().catch(() => undefined);
    const atAuction = await db("auction_sale").where({ base_vin: base }).whereNotNull("driveway").orderByRaw("po_date desc nulls last").first("driveway").catch(() => undefined);
    const isDriveway =
      worked &&
      !!driveway &&
      decideDriveway(
        { crm: typeof crm.driveway_purchase === "boolean" ? crm.driveway_purchase : null, auction: atAuction ? !!atAuction.driveway : null, fcInbound: false, register: !!onRegister },
        await drivewayRule(),
      ).driveway;
    put("channel", isDriveway && driveway ? driveway : channelName(cfg, cfg.crmChannelId, "BC regular"), "CRM");
  }
  // 2. The Auction: the sale
  if (sale) {
    put("sale_price", num(sale.final_price), "Auction");
    put("sale_date", day(sale.po_date), "Auction");
    put("stock_number", sale.stock_number?.trim() || null, "Auction");
  }
  // 3. Fleet Command: recon, and a car bought at auction or traded in
  if (fc) {
    put("stock_number", fc.stock_number?.trim() || null, "Fleet Command");
    put("purchase_date", day(fc.purchase_date) ?? day(fc.enter_date), "Fleet Command");
    put("from_raw", fc.source ? String(fc.source).toUpperCase() : null, "Fleet Command");
    put("origin", fc.origin || null, "Fleet Command");
    put("location", marketContaining(cfg, fc.location)?.name ?? null, "Fleet Command");
    put("channel", cfg.channels.find((c) => c.active && c.counts_as === "wholesale")?.name ?? null, "Fleet Command");
    put("sale_date", day(fc.sale_date), "Fleet Command");
  }
  // the pack Book setup gives the channel and market found
  if (fields.channel) {
    const pack = expectedPack(cfg, (fields.location?.value as string) ?? null, fields.channel.value as string);
    put("pack_amount", pack, fields.channel.from);
  }

  const apps: AppName[] = [];
  if (crm) apps.push("CRM");
  if (sale) apps.push("Auction");
  if (fc) apps.push("Fleet Command");
  return { inBook: inBook ?? null, apps, fields };
}
