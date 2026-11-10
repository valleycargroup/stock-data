import db from "./db";
import { dashboardPanels, loadBookCars } from "./dashboardPanels";
import { dealersSummary } from "./dealerStatements";
import { buildD2dBook } from "./d2dBook";

// The headline figures a tester compares before and after test data (Testing tab). They are taken when a
// scenario is created, so "Sales up by 4" can be checked without anyone writing numbers down first.

export interface Figure {
  group: string;
  label: string;
  value: number;
  money: boolean;
}

export async function bookFigures(year = new Date().getFullYear()): Promise<Figure[]> {
  const [cars, panels, dealers, d2d, packRow] = await Promise.all([
    loadBookCars(),
    dashboardPanels(year),
    dealersSummary(),
    buildD2dBook("all"),
    db("vehicle").whereNotNull("sale_date").whereNotNull("sale_price").whereRaw("extract(year from sale_date) = ?", [year]).sum({ pack: "pack_amount" }).first(),
  ]);
  const sold = cars.filter((c) => c.gross !== null && !!c.sale_date && c.sale_date.startsWith(String(year)));
  const gross = sold.reduce((s, c) => s + (c.gross || 0), 0);
  const pack = Number(packRow?.pack || 0);
  const t = d2d.totals;
  const dash = `Dashboard ${year}`;
  const f = (group: string, label: string, value: number, money = true): Figure => ({ group, label, value: Math.round(value * 100) / 100, money });
  return [
    f(dash, "Sales", sold.length, false),
    f(dash, "Revenue", sold.reduce((s, c) => s + (c.sale_price || 0), 0)),
    f(dash, "Gross", gross),
    f(dash, "Gross with pack", gross + pack),
    f(dash, "Buy fees charged", panels.buyFees.charged),
    f(dash, "Buy fees collected", panels.buyFees.collected),
    f(dash, "Buy fees owed", panels.buyFees.owed),
    f(dash, "Kicks", panels.kicks, false),
    f(dash, "Buybacks", panels.buybacks, false),
    f("Money on the street", "Unsold cars", panels.street.unsold.units, false),
    f("Money on the street", "Unsold at cost", panels.street.unsold.amount),
    f("Money on the street", "Owed cars", panels.street.owed.units, false),
    f("Money on the street", "Owed amount", panels.street.owed.amount),
    f("Money on the street", "Fully exposed cars", panels.street.exposed.units, false),
    f("Dealers", "Dealers owing amount", dealers.owing.amount),
    f("Dealers", "Dealers owing vehicles", dealers.owing.units, false),
    f("Dealers", "Fully exposed vehicles", dealers.exposed.units, false),
    f("Dealers", "Fully exposed amount", dealers.exposed.amount),
    f("Dealers", "Over 30 days vehicles", dealers.over30.units, false),
    f("Dealers", "Over 30 days amount", dealers.over30.amount),
    f("Dealers", "Dealers in the book", dealers.dealersInBook, false),
    f("Dealer to Dealer (all deals)", "Deals", t.deals, false),
    f("Dealer to Dealer (all deals)", "Unwound", d2d.unwindCount, false),
    f("Dealer to Dealer (all deals)", "Gross", t.gross),
    f("Dealer to Dealer (all deals)", "Net", t.net),
    f("Dealer to Dealer (all deals)", "Value moved", t.valueMoved),
    f("Dealer to Dealer (all deals)", "Sale fees", t.saleFees),
    f("Dealer to Dealer (all deals)", "Buy fees", t.buyFees),
    f("Dealer to Dealer (all deals)", "Losing deals", d2d.losing.deals, false),
  ];
}
