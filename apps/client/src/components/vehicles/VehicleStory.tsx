import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ExternalLink } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { vehicleStoryApi, type VehicleStory as Story } from "@/lib/api";
import { HelpTerm } from "@/components/HelpTerm";

// The whole car across the apps (VB-811): bought in the CRM, worked on in Fleet Command, sold on the
// Auction, and the money in the book, each with where it came from and a link back into that app.

const money = (v: unknown): string => {
  const n = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(n) ? "—" : `$${Math.round(n).toLocaleString()}`;
};
const day = (v: unknown): string => (v ? String(v).slice(0, 10) : "—");
// a split's people from the CRM (crm_vehicle.buyers / bookers: [{ crmUserId, name, email }])
const names = (list: unknown): string[] =>
  (Array.isArray(list) ? list : []).map((p) => (p && typeof p === "object" ? String((p as { name?: string }).name || "") : "")).filter(Boolean);
const SOURCE: Record<string, string> = { crm: "CRM", fleet_command: "Fleet Command", auction: "Auction", quickbooks: "QuickBooks", hand: "edited here", sheet: "sheet", csv_import: "sheet" };

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground"><HelpTerm text={label} /></span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  );
}

function Step({ title, from, link, empty, children }: { title: string; from: string; link: string | null; empty?: string | false; children?: ReactNode }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 py-3">
        <CardTitle className="text-sm font-semibold">
          {title} <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">from {from}</span>
        </CardTitle>
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
            Open in {from} <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </CardHeader>
      <CardContent>{empty ? <p className="text-sm text-muted-foreground">{empty}</p> : children}</CardContent>
    </Card>
  );
}

// part: "story" = across the apps without the history, "history" = only the car's History (each is its own tab on the
// car's page); left out, both
const VehicleStory = ({
  id,
  purchasePrice,
  salePrice,
  pack,
  buyFee,
  part,
}: {
  id: string;
  purchasePrice: string | null;
  salePrice: string | null;
  pack: string | null;
  buyFee?: string | null;
  part?: "story" | "history";
}) => {
  const [story, setStory] = useState<Story | null>(null);
  useEffect(() => {
    vehicleStoryApi.get(id).then(setStory).catch(() => setStory(null));
  }, [id]);
  if (!story) return null;
  const historyCard = <History changes={story.changes} />;
  if (part === "history") return historyCard;
  const { crm, fleetCommand: fc, auction, cfasFunded, cfasSettled, links } = story;
  const costLines = story.costLines.filter((c) => c.cost_type !== "retail_pdi"); // retail PDI comes off retail gross, not the car's cost
  const retailPdi = story.costLines.reduce((t, c) => t + (c.cost_type === "retail_pdi" ? Number(c.amount) || 0 : 0), 0);
  const costs = costLines.reduce((t, c) => t + (Number(c.amount) || 0), 0);
  const fcLines = story.costLines.filter((c) => (c.source_event_id || "").startsWith("fc:"));
  const sheetTotal = costLines.filter((c) => !(c.source_event_id || "").startsWith("fc:")).reduce((t, c) => t + (Number(c.amount) || 0), 0);
  const fcTotal = costs - sheetTotal;
  const byType = costLines.reduce<Record<string, number>>((m, c) => {
    m[c.cost_type] = (m[c.cost_type] || 0) + (Number(c.amount) || 0);
    return m;
  }, {});
  const gross = salePrice && purchasePrice ? Number(salePrice) - Number(purchasePrice) - costs - (Number(pack) || 0) - (Number(buyFee) || 0) : null;
  const kicks: { type?: string; dealer: string | null; kickedDate: string | null; reason: string | null; backOnGroundDate?: string | null }[] = Array.isArray(fc?.kicks) ? fc!.kicks : [];
  const owner = new Map(story.sources.map((s) => [s.field, s]));
  const ownerOf = (field: string) => {
    const o = owner.get(field);
    return o ? ` (${SOURCE[o.source] || o.source})` : "";
  };

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">Across the apps</h2>
      {story.rows.length > 1 && (
        <p className="text-sm text-muted-foreground">
          This car has {story.rows.length} rows in the book (bought back):{" "}
          {story.rows.map((r, i) => (
            <span key={r.id}>
              {i > 0 && " · "}
              <Link to={`/vehicles/${r.id}`} className="underline">
                {r.vin}
              </Link>{" "}
              ({day(r.purchase_date)} → {r.sale_date ? `sold ${day(r.sale_date)}` : "not sold"})
            </span>
          ))}
        </p>
      )}

      <Step title="1. Bought" from="CRM" link={links.crm} empty={!crm && "Not in the CRM: bought at auction or traded in (entered here or from the sheet)."}>
        {crm && (
          <div className="grid grid-cols-4 gap-4">
            <Item label="Car" value={[crm.year, crm.make, crm.model, crm.trim].filter(Boolean).join(" ") || "—"} />
            <Item label="Purchase price (CRM)" value={money(crm.purchase_price)} />
            <Item label="Purchased (CRM)" value={day(crm.purchase_date)} />
            <Item label="Buy center" value={crm.buy_center || "—"} />
            <Item label="Lead source" value={crm.source || "—"} />
            <Item label="Buyer / agent" value={[crm.buyer, crm.agent].filter(Boolean).join(" / ") || "—"} />
            <Item label="Seller location" value={[crm.city, crm.state].filter(Boolean).join(", ") || "—"} />
            <Item label="CRM status" value={crm.status || "—"} />
            {names(crm.buyers).length > 1 && <Item label="Buyers (split)" value={names(crm.buyers).join(", ")} />}
            {(names(crm.bookers).length > 1 || crm.booker) && (
              <Item label={names(crm.bookers).length > 1 ? "Bookers (split)" : "Booker"} value={(names(crm.bookers).length > 1 ? names(crm.bookers) : [crm.booker]).join(", ")} />
            )}
            {(crm.seller_first_name || crm.seller_last_name) && <Item label="Seller" value={[crm.seller_first_name, crm.seller_last_name].filter(Boolean).join(" ")} />}
            {(crm.seller_email || crm.seller_phone) && <Item label="Seller email / phone" value={[crm.seller_email, crm.seller_phone].filter(Boolean).join(" · ")} />}
            {crm.seller_street && <Item label="Seller address" value={[crm.seller_street, crm.city, crm.state, crm.zip].filter(Boolean).join(", ")} />}
          </div>
        )}
        {crm && (crm.payoff_amount != null || crm.paid_to_customer != null || crm.customer_paid_in != null) && (() => {
          const inCar = (Number(crm.payoff_amount) || 0) + (Number(crm.paid_to_customer) || 0) - (Number(crm.customer_paid_in) || 0);
          const differs = crm.purchase_price != null && Math.abs(inCar - Number(crm.purchase_price)) >= 1;
          return (
            <div className="mt-4 flex flex-col gap-2 border-t pt-3">
              <span className="text-sm font-semibold">Loan payoff (CRM)</span>
              <div className="grid grid-cols-4 gap-4">
                <Item label="Lien holder" value={crm.payoff_lender || "—"} />
                <Item label="Payoff to the lien holder" value={money(crm.payoff_amount)} />
                <Item label="Paid to the seller" value={money(crm.paid_to_customer)} />
                <Item label="Money the seller brought" value={money(crm.customer_paid_in)} />
                <Item label="We're in the car for" value={money(inCar)} />
              </div>
              {differs && (
                <p className="text-xs text-amber-700">
                  Payoff + paid to the seller − money the seller brought is {money(inCar)}, but the CRM's purchase price is {money(crm.purchase_price)}.
                </p>
              )}
            </div>
          );
        })()}
      </Step>

      <Step title="2. Recon and transport" from="Fleet Command" link={links.fleetCommand} empty={!fc && "Not in Fleet Command (no recon or transport through it)."}>
        {fc && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-4 gap-4">
              <Item label="Status" value={fc.status || "—"} />
              <Item label="On the ground" value={fc.on_ground ? `yes, ${day(fc.on_ground_date)}` : "no"} />
              <Item label="Ready for delivery" value={fc.ready_for_delivery ? "yes" : "no"} />
              <Item label="Delivered to dealer" value={fc.outbound_delivered ? `yes, ${day(fc.outbound_delivered_date)}` : "no"} />
              <Item label="Sold to (Fleet Command)" value={fc.sold_to || "—"} />
              <Item label="Coming back from a kick" value={fc.returning_from_kick ? `yes, from ${fc.returning_from || "?"}` : "no"} />
            </div>
            {fcLines.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cost</TableHead>
                    <TableHead>Vendor</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Paid (in Fleet Command)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fcLines.map((l) => (
                    <TableRow key={l.source_event_id}>
                      <TableCell>{(l.description || l.cost_type).replace(" · from Fleet Command", "")}</TableCell>
                      <TableCell>{l.vendor || "—"}</TableCell>
                      <TableCell>{day(l.line_date)}</TableCell>
                      <TableCell>{money(l.amount)}</TableCell>
                      <TableCell>
                        {l.paid_date ? `paid ${day(l.paid_date)}${l.check_number ? `, check #${l.check_number}` : ""}` : l.approved ? "approved, not paid yet" : l.approved === false ? "not approved yet" : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {kicks.length > 0 && (
              <p className="text-sm">
                Came back {kicks.length} {kicks.length === 1 ? "time" : "times"}:{" "}
                {kicks
                  .map(
                    (k, i) =>
                      `${i ? "; " : ""}${k.type === "buyback" ? "bought back from" : "kicked by"} ${k.dealer || "dealer"} ${day(k.kickedDate)}${k.reason ? ` (${k.reason})` : ""}${k.backOnGroundDate ? `, back on the ground ${day(k.backOnGroundDate)}` : ""}`,
                  )
                  .join("")}
              </p>
            )}
          </div>
        )}
      </Step>

      <Step title="3. Sold" from="Auction" link={links.auction} empty={!auction.length && "No sale on the Auction for this car."}>
        {auction.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>PO date</TableHead>
                <TableHead>Buyer</TableHead>
                <TableHead>Final price</TableHead>
                <TableHead>Buy fee</TableHead>
                <TableHead>Transport</TableHead>
                <TableHead>PO status</TableHead>
                <TableHead>Stands</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {auction.map((s, i) => (
                <TableRow key={s.purchase_order_id || i}>
                  <TableCell>{day(s.po_date || s.po_created_at)}</TableCell>
                  <TableCell>{s.buyer_dealership || s.buyer_name || "—"}</TableCell>
                  <TableCell>{money(s.final_price)}</TableCell>
                  <TableCell>{money(s.buy_fee)}</TableCell>
                  <TableCell>{s.buyer_responsible_transport ? "buyer's" : money(s.transport_cost)}</TableCell>
                  <TableCell>{s.po_status || "—"}</TableCell>
                  <TableCell>{s.sale_stands ? "yes" : "no (undone)"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Step>

      <Card>
        <CardHeader className="py-3">
          <CardTitle className="text-sm font-semibold">4. Money in the book</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-4 gap-4">
          <Item label={`Purchase price${ownerOf("purchase_price")}`} value={money(purchasePrice)} />
          <Item
            label="Recon and transport"
            value={`${money(costs)}${Object.keys(byType).length ? ` (${Object.entries(byType).map(([t, v]) => `${t} ${money(v)}`).join(", ")})` : ""}`}
          />
          <Item
            label="Costs came from"
            value={costLines.length ? [fcTotal ? `Fleet Command ${money(fcTotal)}` : "", sheetTotal ? `sheet / typed ${money(sheetTotal)}` : ""].filter(Boolean).join(" · ") : "—"}
          />
          {retailPdi !== 0 && <Item label="Retail PDI (comes off retail gross)" value={money(retailPdi)} />}
          <Item label="Pack" value={money(pack)} />
          <Item label={`Sale price${ownerOf("sale_price")}`} value={money(salePrice)} />
          <Item label={`Buy fee${ownerOf("buy_fee")}`} value={money(buyFee)} />
          <Item label="Gross (sale − purchase − costs − pack − buy fee)" value={gross === null ? "—" : money(gross)} />
          <Item label="CFAS funded" value={cfasFunded.length ? cfasFunded.map((f) => `${money(f.amount)} ${day(f.funded_date)}`).join(", ") : "—"} />
          <Item label="CFAS paid off" value={cfasSettled.length ? cfasSettled.map((f) => `${money(f.amount)} ${day(f.paid_date)}`).join(", ") : "—"} />
        </CardContent>
      </Card>

      {part !== "story" && historyCard}
    </div>
  );
};

const FIELD_WORDS: Record<string, string> = {
  stock_number: "Stock #", from_raw: "Bought from", paid_for_at: "Date we paid for the car", dealer_paid_at: "Day the dealer paid us",
  delivered_at: "Delivered", grounded_at: "On the ground", back_on_ground_at: "Back on the ground", buyer_rep: "Buyer", seller_rep: "Seller",
  paid_for_how: "How the seller was paid", fleet_bc_raw: "Fleet / buy center", cfas_flag: "CFAS", cfas_funded_at: "Day CFAS paid", cfas_how: "How CFAS paid",
  title_sent_at: "Date title sent", retail_doc: "Doc fee", retail_recon_fee: "Recon fee", cost_line: "Cost line",
};
const fieldWords = (f: string) => FIELD_WORDS[f] ?? f.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function History({ changes }: { changes: Story["changes"] }) {
  const [q, setQ] = useState("");
  const [who, setWho] = useState("");
  const sources = Array.from(new Set(changes.map((c) => c.source)));
  const shown = changes.filter(
    (c) =>
      (!who || c.source === who) &&
      (!q.trim() || [fieldWords(c.field), c.old_value, c.new_value, c.changed_by, c.reason].some((x) => (x || "").toLowerCase().includes(q.trim().toLowerCase()))),
  );
  if (!changes.length) return <p className="text-sm text-muted-foreground">No changes recorded on this car yet.</p>;
  return (
    <div className="flex flex-col gap-4">
      {(
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 py-3">
            <CardTitle className="text-sm font-semibold">History</CardTitle>
            <div className="flex gap-2">
              <input className="h-8 w-56 rounded-md border px-2 text-sm" placeholder="Find a field, value, person…" value={q} onChange={(e) => setQ(e.target.value)} />
              <select className="h-8 rounded-md border px-2 text-sm" value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">Every source</option>
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE[s] || s}
                  </option>
                ))}
              </select>
            </div>
          </CardHeader>
          <CardContent>
            <p className="mb-2 text-xs text-muted-foreground">
              {shown.length} of {changes.length} changes, newest first (the last 200).
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>To</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Why</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((c, i) => (
                  <TableRow key={i}>
                    <TableCell className="whitespace-nowrap">{new Date(c.changed_at).toLocaleString()}</TableCell>
                    <TableCell>{fieldWords(c.field)}</TableCell>
                    <TableCell>{c.old_value ?? "—"}</TableCell>
                    <TableCell>{c.new_value ?? "—"}</TableCell>
                    <TableCell>
                      {SOURCE[c.source] || c.source}
                      {c.changed_by ? ` · ${c.changed_by}` : ""}
                    </TableCell>
                    <TableCell className="max-w-xs text-muted-foreground">{c.reason || ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default VehicleStory;
