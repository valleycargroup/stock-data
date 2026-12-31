import { LANE_LABEL, METHOD_LABEL, cents, fmtDate, type PastRun, type PayAccount, type PayRun, acctLabel } from "@/lib/payrollRunsApi";

// What a run hands Michelle: the run as text, as CSV, and a printable page of every sheet
// (Darren's runText / runCSV / "Print / save all sheets").

const vehicleText = (vin: string | null, stock: string | null) => `${stock || "—"}  ${vin || ""}`.trim();

export function runText(run: PayRun): string {
  const out = [`PAYROLL RUN — ${LANE_LABEL[run.lane]} — pay date ${run.pay_date}`, `Gate: ${run.gate_rule}`, ""];
  for (const p of run.sheets) {
    const d = p.detail;
    out.push(`== ${p.staff_id}  ${cents(p.total)}  ${d.method ? METHOD_LABEL[d.method].toUpperCase() : "NO METHOD"}${d.reference ? ` ${d.reference}` : ""}${d.paid_date ? ` ${d.paid_date}` : ""}`);
    for (const l of p.lines) out.push(`   ${vehicleText(l.vin, l.stock_number)}  ${l.role}  ${cents(l.amount)}`);
    for (const a of p.adjustments) out.push(`   ${a.kind.toUpperCase()}  ${cents(a.amount)}  ${a.stock_number ? `${a.stock_number}  ` : ""}${a.reason}`);
    out.push("");
  }
  out.push(`RUN TOTAL  ${cents(run.total)}  ·  ${run.sheets.length} people`);
  return out.join("\n");
}

export function runCsv(run: PayRun, accounts: PayAccount[]): string {
  const q = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const out = ["PERSON,STOCK,VIN,ROLE,SOLD TO / BOUGHT FROM,GATE DATE,DEALER PAID,AMOUNT,REASON,METHOD,REFERENCE,DATE SENT,ACCOUNT"];
  for (const p of run.sheets) {
    const d = p.detail;
    const acct = accounts.find((a) => a.id === d.account_id);
    const pay = [q(d.method ? METHOD_LABEL[d.method] : ""), q(d.reference), q(d.paid_date), q(acct ? acctLabel(acct) : "")];
    for (const l of p.lines) out.push([q(p.staff_id), q(l.stock_number), q(l.vin), q(l.role), q(l.other_party), q(l.gate_date_1), q(l.gate_date_2), l.amount.toFixed(2), "", ...pay].join(","));
    for (const a of p.adjustments) out.push([q(p.staff_id), q(a.stock_number), q(a.vin), q(a.kind), "", "", "", a.amount.toFixed(2), q(a.reason), ...pay].join(","));
  }
  return out.join("\n");
}

export function pastRunText(run: PastRun): string {
  const out = [`PAYROLL RUN ALREADY PAID — ${run.date}`, ""];
  for (const p of run.sheets) {
    out.push(`== ${p.staff_id}  ${cents(p.total)}${p.payment ? `  ${p.payment.method.toUpperCase()}${p.payment.reference ? ` ${p.payment.reference}` : ""}` : ""}`);
    for (const l of p.lines) out.push(`   ${l.kind === "commission" ? `${vehicleText(l.vin, l.stock_number)}  ${l.role}` : `${l.kind.toUpperCase()}  ${l.stock_number ? `${l.stock_number}  ` : ""}${l.reason ?? ""}`}  ${cents(l.amount)}`);
    out.push("");
  }
  out.push(`TOTAL  ${cents(run.total)}  ·  ${run.sheets.length} people · ${run.lines} lines`);
  return out.join("\n");
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

// A plain page with one sheet per person, opened in a new window for the browser's own print.
export function printRun(run: PayRun, accounts: PayAccount[]) {
  const bc = run.lane === "bc";
  const one = run.lane !== "wholesale"; // Buy Center and retail have one gate date
  const sheets = run.sheets
    .map((p) => {
      const d = p.detail;
      const acct = accounts.find((a) => a.id === d.account_id);
      const rows = p.lines
        .map((l) => `<tr><td>${esc(l.stock_number)}</td><td>${esc(l.vin)}</td><td>${esc(l.role)}</td><td>${esc(l.other_party)}</td><td>${fmtDate(l.gate_date_1)}</td>${one ? "" : `<td>${fmtDate(l.gate_date_2)}</td>`}<td class="r">${cents(l.amount)}</td></tr>`)
        .join("");
      const adj = p.adjustments
        .map((a) => `<tr class="${a.amount < 0 ? "neg" : ""}"><td>${esc(a.stock_number ?? "")}</td><td colspan="${one ? 3 : 4}">${esc(a.kind === "bonus" ? "Bonus" : a.kind === "buyback" ? "Buyback chargeback" : "Chargeback")}: ${esc(a.reason)}</td><td></td><td class="r">${cents(a.amount)}</td></tr>`)
        .join("");
      return `<section class="sheet"><h2>${esc(p.staff_id)}</h2>
        <p class="meta">${LANE_LABEL[run.lane]} · pay date ${fmtDate(run.pay_date)} · ${d.method ? METHOD_LABEL[d.method] : "no method"}${d.reference ? ` · ${d.method === "check" ? "check" : "ref"} ${esc(d.reference)}` : ""}${d.paid_date ? ` · ${d.method === "check" ? "written" : "sent"} ${fmtDate(d.paid_date)}` : ""}${acct ? ` · from ${esc(acctLabel(acct))}` : ""}</p>
        <table><thead><tr><th>Stock</th><th>VIN</th><th>Role</th><th>${bc ? "Bought from" : "Sold to"}</th><th>${bc ? "We paid" : run.lane === "retail" ? "Funded" : "Delivered"}</th>${one ? "" : "<th>Collected</th>"}<th class="r">Amount</th></tr></thead>
        <tbody>${rows}${adj}<tr class="tot"><td colspan="${one ? 5 : 6}">Pays this period</td><td class="r">${cents(p.total)}</td></tr></tbody></table></section>`;
    })
    .join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Payroll ${LANE_LABEL[run.lane]} ${run.pay_date}</title>
  <style>body{font:12px/1.4 system-ui,sans-serif;color:#111;margin:24px}h1{font-size:18px;margin:0 0 4px}h2{font-size:15px;margin:0 0 2px}
  .meta{color:#555;margin:0 0 8px}.sheet{page-break-after:always;margin-bottom:28px}.sheet:last-child{page-break-after:auto}
  table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:3px 6px;border-bottom:1px solid #ddd}th{font-size:11px;color:#555}
  .r{text-align:right;font-variant-numeric:tabular-nums}.neg td{color:#b91c1c}.tot td{font-weight:600;border-top:2px solid #111}</style></head>
  <body><h1>Payroll run — ${LANE_LABEL[run.lane]} — pay date ${fmtDate(run.pay_date)}</h1>
  <p class="meta">${run.sheets.length} pay sheets · ${cents(run.total)} · gate: ${esc(run.gate_rule)}</p>${sheets}
  <script>window.onload=function(){window.print()}</script></body></html>`;
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}
