import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useNavigate } from "react-router-dom";
import { ArrowDown, ArrowUp, Check, Columns3, Download, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useKept } from "@/lib/listMemory";
import { can, vehiclesApi, type SheetViewSettings, type ViewColumn, type ViewRow } from "@/lib/api";

// The Sheet view: every car in the STOCK DATA sheet's own columns and order, so accounting can work here the way
// they work in the sheet. Worked-out columns (RECON, TOTAL COST, GROSS ...) come from the book's own lines and rules.

// where the columns were kept before they were saved with the login; read once, then removed
const HIDDEN_KEY = "stockDataView.hidden";
const PIN_KEY = "stockDataView.pin";
const PINNED = ["vin", "stock"];
const PIN_WIDTH: Record<string, number> = { vin: 170, stock: 96 };

function takeBrowserSettings(): SheetViewSettings | null {
  try {
    const hidden = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    const pin = localStorage.getItem(PIN_KEY) !== "off";
    return Array.isArray(hidden) && (hidden.length || !pin) ? { hidden, pin } : null;
  } catch {
    return null;
  }
}
function forgetBrowserSettings() {
  localStorage.removeItem(HIDDEN_KEY);
  localStorage.removeItem(PIN_KEY);
}

type Value = string | number | null | undefined;
type Sort = { key: string; dir: 1 | -1 } | null;

const isBlank = (v: Value) => v === null || v === undefined || v === "";

function show(col: ViewColumn, v: Value): string {
  if (isBlank(v)) return "";
  if (col.type === "money") {
    const n = Number(v);
    return Number.isNaN(n) ? String(v) : n.toLocaleString("en-US", { style: "currency", currency: "USD" });
  }
  if (col.type === "number") {
    const n = Number(v);
    return Number.isNaN(n) ? String(v) : n.toLocaleString("en-US");
  }
  if (col.type === "date") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
    return m ? `${Number(m[2])}/${Number(m[3])}/${m[1]}` : String(v);
  }
  return String(v);
}

// A column filter: text is "contains"; on a number, money or date column ">1000", "<=500", "=0" compare;
// "blank" finds empty cells and "!blank" filled ones.
function matches(col: ViewColumn, v: Value, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f) return true;
  if (f === "blank") return isBlank(v);
  if (f === "!blank") return !isBlank(v);
  const op = /^(>=|<=|>|<|=)\s*(.+)$/.exec(f);
  if (op && col.type !== "text" && col.type !== "flag") {
    if (isBlank(v)) return false;
    let a: number;
    let b: number;
    if (col.type === "date") {
      a = Date.parse(String(v).slice(0, 10));
      const want = op[2];
      const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(want);
      b = us ? Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2])) : Date.parse(want);
    } else {
      a = Number(v);
      b = Number(op[2].replace(/[$,]/g, ""));
    }
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    switch (op[1]) {
      case ">":
        return a > b;
      case "<":
        return a < b;
      case ">=":
        return a >= b;
      case "<=":
        return a <= b;
      default:
        return a === b;
    }
  }
  return (
    show(col, v).toLowerCase().includes(f) ||
    String(v ?? "")
      .toLowerCase()
      .includes(f)
  );
}

function compare(col: ViewColumn, a: Value, b: Value): number {
  if (isBlank(a) && isBlank(b)) return 0;
  if (isBlank(a)) return 1; // empty cells last, whichever way
  if (isBlank(b)) return -1;
  if (col.type === "money" || col.type === "number") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

// where the book's TOTAL COST / GROSS / NET differs from the sheet's own figure (more than $1)
function sheetDiff(row: ViewRow, key: string): number | null {
  if (key !== "total_cost" && key !== "gross" && key !== "net") return null;
  const sheet = row.sheet[key];
  const book = row.v[key];
  if (sheet === null || isBlank(book)) return null;
  return Math.abs(Number(book) - sheet) > 1 ? sheet : null;
}

// what a typed cell sends to the car (PUT /api/vehicles/:id): empty = cleared
function toField(col: ViewColumn, typed: string): string | number | boolean | null {
  const t = typed.trim();
  if (col.type === "flag") return /^(y|yes|true|1|x)$/i.test(t);
  if (!t) return null;
  if (col.type === "money" || col.type === "number") {
    const n = Number(t.replace(/[$,]/g, ""));
    if (!Number.isFinite(n)) throw new Error(`${col.heading} must be a number`);
    return col.field === "miles" ? Math.round(n) : n;
  }
  if (col.type === "date") {
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
    if (us) {
      const y = us[3].length === 2 ? `20${us[3]}` : us[3];
      return `${y}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    throw new Error(`${col.heading} must be a date, e.g. 12/22/2026`);
  }
  return t;
}
const editText = (col: ViewColumn, v: Value): string => (isBlank(v) ? "" : col.type === "money" || col.type === "number" ? String(v) : show(col, v));

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const StockDataView = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [columns, setColumns] = useState<ViewColumn[]>([]);
  const [rows, setRows] = useState<ViewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useKept("sheet.search", "");
  const [filters, setFilters] = useKept<Record<string, string>>("sheet.filters", {});
  const [sort, setSort] = useKept<Sort>("sheet.sort", null);
  const [page, setPage] = useKept("sheet.page", 1);
  const [pageSize, setPageSize] = useKept("sheet.pageSize", 100);
  const [onlyDiffs, setOnlyDiffs] = useKept("sheet.onlyDiffs", false);
  const [pickColumns, setPickColumns] = useState(false);
  const [{ hidden, pin }, setView] = useState<SheetViewSettings>({ hidden: [], pin: true });
  const canSaveView = useRef(false); // not until their saved columns have been read, so they are never written over
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve()); // one at a time, so the last click is the one kept
  const saveView = useCallback(
    (next: SheetViewSettings) => {
      saveQueue.current = saveQueue.current
        .then(() => vehiclesApi.saveSheetViewSettings(next))
        .catch(() => toast({ variant: "destructive", title: "Your columns were not saved", description: "They stay as they are until you leave this page." }));
      return saveQueue.current;
    },
    [toast],
  );
  function changeView(change: Partial<SheetViewSettings>) {
    const next = { hidden, pin, ...change };
    setView(next);
    if (canSaveView.current) saveView(next);
  }
  // typing in the view (like the sheet): "Edit cells" on, click a cell that is one field on the car
  const { user } = useAuth();
  const canEdit = can(user, "vehicles.edit");
  const [editMode, setEditMode] = useState(false);
  const [cell, setCell] = useState<{ id: string; key: string; text: string } | null>(null);
  const [asking, setAsking] = useState<{ id: string; col: ViewColumn; value: string | number | boolean | null; message: string } | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // Enter then blur (or the reason box taking focus) must save once

  // after a change: the whole view again (TOTAL COST, GROSS, NET ... are worked out on the server)
  const refresh = useCallback(() => {
    vehiclesApi
      .sheetView()
      .then((d) => setRows(d.rows))
      .catch(() => undefined);
  }, []);

  async function saveCell(id: string, col: ViewColumn, value: string | number | boolean | null, why?: string) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await vehiclesApi.update(id, { [col.field!]: value } as never, null, why);
      setRows((rs) => rs.map((r) => (r.id === id ? { ...r, v: { ...r.v, [col.key]: typeof value === "boolean" ? (value ? "YES" : null) : value } } : r)));
      setCell(null);
      setAsking(null);
      setReason("");
      toast({ title: `${col.heading} saved` });
      refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Not saved";
      // a value that came in from an app or the sheet: the server asks why (lib/vehicleEdit.ts autoValuesChanged)
      if (/^Say why/.test(message) && !why) {
        setAsking({ id, col, value, message });
        setCell(null);
      } else toast({ variant: "destructive", title: "Not saved", description: message });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  function commitCell(r: ViewRow, col: ViewColumn) {
    if (!cell || busy.current) return;
    if (cell.text === editText(col, r.v[col.key])) return setCell(null);
    let value: string | number | boolean | null;
    try {
      value = toField(col, cell.text);
    } catch (e) {
      toast({ variant: "destructive", title: "Check the value", description: e instanceof Error ? e.message : undefined });
      return;
    }
    saveCell(r.id, col, value);
  }

  useEffect(() => {
    let live = true;
    const settings = vehiclesApi
      .sheetViewSettings()
      .then((saved) => {
        if (!live) return;
        // the first time: carry over what this browser had
        const view = saved ?? takeBrowserSettings();
        if (view) setView(view);
        canSaveView.current = true;
        if (saved) forgetBrowserSettings();
        else if (view) saveQueue.current = vehiclesApi.saveSheetViewSettings(view).then(forgetBrowserSettings, () => undefined);
      })
      .catch(() => live && toast({ variant: "destructive", title: "Your columns could not be loaded", description: "Every column is shown. Changes to them won't be saved until you reload the page." }));
    Promise.all([vehiclesApi.sheetView(), settings])
      .then(([d]) => {
        if (!live) return;
        setColumns(d.columns);
        setRows(d.rows);
      })
      .catch((e) =>
        toast({
          variant: "destructive",
          title: "Failed to load the Sheet view",
          description: e instanceof Error ? e.message : undefined,
        }),
      )
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [toast]);

  // the columns on screen: the sheet's order, VIN and STOCK # first while pinned
  const shown = useMemo(() => {
    const visible = columns.filter((c) => !hidden.includes(c.key));
    if (!pin) return visible;
    return [
      ...PINNED.map((k) => visible.find((c) => c.key === k)).filter((c): c is ViewColumn => !!c),
      ...visible.filter((c) => !PINNED.includes(c.key)),
    ];
  }, [columns, hidden, pin]);
  const pinnedLeft = (key: string): number | null => {
    if (!pin || !PINNED.includes(key) || hidden.includes(key)) return null;
    let left = 0;
    for (const k of PINNED) {
      if (k === key) return left;
      if (!hidden.includes(k)) left += PIN_WIDTH[k];
    }
    return null;
  };

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    const active = columns.filter((c) => (filters[c.key] ?? "").trim());
    let out = rows.filter((r) => {
      if (onlyDiffs && sheetDiff(r, "total_cost") === null && sheetDiff(r, "gross") === null && sheetDiff(r, "net") === null) return false;
      for (const c of active) if (!matches(c, r.v[c.key], filters[c.key])) return false;
      if (!s) return true;
      return columns.some((c) => {
        const v = r.v[c.key];
        return !isBlank(v) && (String(v).toLowerCase().includes(s) || show(c, v).toLowerCase().includes(s));
      });
    });
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col)
        out = [...out].sort((a, b) => compare(col, a.v[col.key], b.v[col.key]) * (isBlank(a.v[col.key]) || isBlank(b.v[col.key]) ? 1 : sort.dir));
    }
    return out;
  }, [rows, columns, filters, search, sort, onlyDiffs]);

  const totals = useMemo(() => {
    const t: Record<string, number> = {};
    for (const c of columns) {
      if (c.type !== "money") continue;
      t[c.key] = filtered.reduce((sum, r) => sum + (isBlank(r.v[c.key]) ? 0 : Number(r.v[c.key]) || 0), 0);
    }
    return t;
  }, [filtered, columns]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const onPage = filtered.slice((current - 1) * pageSize, current * pageSize);
  const anyFilter = search.trim() || Object.values(filters).some((f) => f.trim()) || onlyDiffs;

  function setFilter(key: string, value: string) {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  }
  function clickHeader(key: string) {
    setSort((s) => (!s || s.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));
  }
  function download() {
    const head = shown.map((c) => csvCell(c.heading)).join(",");
    const body = filtered.map((r) =>
      shown
        .map((c) => {
          const v = r.v[c.key];
          if (isBlank(v)) return "";
          return csvCell(c.type === "money" || c.type === "number" ? String(v) : show(c, v));
        })
        .join(","),
    );
    const blob = new Blob([[head, ...body].join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `stock-data-view-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading every car…</p>;

  const stickyStyle = (key: string, z: number) => {
    const left = pinnedLeft(key);
    return left === null
      ? undefined
      : {
          position: "sticky" as const,
          left,
          zIndex: z,
          minWidth: PIN_WIDTH[key],
          maxWidth: PIN_WIDTH[key],
        };
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-72" placeholder="Search every column…" value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} />
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={onlyDiffs} onChange={(e) => (setOnlyDiffs(e.target.checked), setPage(1))} />
          Only cars where the book differs from the sheet
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={pin} onChange={(e) => changeView({ pin: e.target.checked })} />
          Keep VIN and STOCK # at the left
        </label>
        <div className="ml-auto flex gap-2">
          {canEdit && (
            <Button variant={editMode ? "default" : "outline"} size="sm" aria-pressed={editMode} onClick={() => (setEditMode(!editMode), setCell(null))}>
              {editMode ? <Check className="h-4 w-4" /> : <Pencil className="h-4 w-4" />} {editMode ? "Done editing" : "Edit cells"}
            </Button>
          )}
          {anyFilter && (
            <Button variant="outline" size="sm" onClick={() => (setSearch(""), setFilters({}), setOnlyDiffs(false), setPage(1))}>
              <X className="h-4 w-4" /> Clear filters
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setPickColumns((p) => !p)}>
            <Columns3 className="h-4 w-4" /> Columns ({shown.length} of {columns.length})
          </Button>
          {can(user, "vehicles.export_stock_data") && (
            <Button variant="outline" size="sm" onClick={download} title="The cars and columns on screen, as a CSV in the sheet's layout">
              <Download className="h-4 w-4" /> Download
            </Button>
          )}
        </div>
      </div>

      {pickColumns && (
        <div className="rounded-md border p-3">
          <div className="mb-2 flex gap-3 text-sm">
            <button className="underline" onClick={() => changeView({ hidden: [] })}>
              Show all
            </button>
            <button className="underline" onClick={() => changeView({ hidden: columns.map((c) => c.key).filter((k) => !PINNED.includes(k)) })}>
              Hide all but VIN and STOCK #
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4 lg:grid-cols-6">
            {columns.map((c) => (
              <label key={c.key} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={!hidden.includes(c.key)}
                  onChange={(e) => changeView({ hidden: e.target.checked ? hidden.filter((k) => k !== c.key) : [...hidden, c.key] })}
                />
                {c.heading}
              </label>
            ))}
          </div>
        </div>
      )}

      {editMode && (
        <p className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          <strong>Editing is on.</strong> Click a cell to type in it. Enter or clicking away saves, Esc cancels. Headings marked{" "}
          <span className="text-primary">•</span> and the commission columns can't be typed in.
        </p>
      )}

      <p className="text-xs text-muted-foreground">
        {filtered.length.toLocaleString()} of {rows.length.toLocaleString()} cars. Headings marked <span className="text-primary">•</span> are worked
        out from the car's lines and the Book Rules (point at a heading to see how). Filter boxes: type text, or on numbers and dates &gt;1000,
        &lt;=500, &gt;=12/1/2026; "blank" finds empty cells. A red corner means the sheet's own figure is different (point at it to see the sheet's).
      </p>

      <div className="max-h-[70vh] overflow-auto rounded-md border">
        <table className="w-max border-separate border-spacing-0 text-xs">
          <thead className="sticky top-0 z-20 bg-background">
            <tr>
              {shown.map((c) => (
                <th
                  key={c.key}
                  style={stickyStyle(c.key, 30)}
                  title={c.note}
                  onClick={() => clickHeader(c.key)}
                  className={`cursor-pointer select-none whitespace-nowrap border-b bg-muted px-2 py-1.5 font-semibold ${c.type === "money" || c.type === "number" ? "text-right" : "text-left"}`}
                >
                  {c.heading}
                  {c.worked && <span className="ml-0.5 text-primary">•</span>}
                  {sort?.key === c.key &&
                    (sort.dir === 1 ? <ArrowUp className="ml-0.5 inline h-3 w-3" /> : <ArrowDown className="ml-0.5 inline h-3 w-3" />)}
                </th>
              ))}
            </tr>
            <tr>
              {shown.map((c) => (
                <th key={c.key} style={stickyStyle(c.key, 30)} className="border-b bg-background px-1 py-1">
                  <input
                    className="w-full min-w-[4rem] rounded border px-1 py-0.5 text-xs font-normal"
                    value={filters[c.key] ?? ""}
                    onChange={(e) => setFilter(c.key, e.target.value)}
                    placeholder="filter"
                    aria-label={`Filter ${c.heading}`}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {onPage.map((r) => (
              <tr
                key={r.id}
                className={`group ${editMode ? "" : "cursor-pointer"}`}
                onClick={(e) => (editMode ? undefined : e.ctrlKey || e.metaKey ? window.open(`/vehicles/${r.id}`, "_blank") : navigate(`/vehicles/${r.id}`))}
              >
                {shown.map((c) => {
                  const diff = sheetDiff(r, c.key);
                  const editing = cell?.id === r.id && cell.key === c.key;
                  const typable = editMode && !!c.field;
                  if (editing) {
                    return (
                      <td key={c.key} style={stickyStyle(c.key, 10)} className="border-b bg-amber-50 p-0">
                        <input
                          autoFocus
                          disabled={saving}
                          className={`w-full min-w-[7rem] border-2 border-primary px-1.5 py-0.5 text-xs outline-none ${c.type === "money" || c.type === "number" ? "text-right" : ""}`}
                          value={cell.text}
                          placeholder={c.type === "date" ? "m/d/yyyy" : c.type === "flag" ? "YES or blank" : ""}
                          onChange={(e) => setCell({ ...cell, text: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitCell(r, c);
                            if (e.key === "Escape") setCell(null);
                          }}
                          onBlur={() => commitCell(r, c)}
                        />
                      </td>
                    );
                  }
                  return (
                    <td
                      key={c.key}
                      style={stickyStyle(c.key, 10)}
                      title={diff !== null ? `The sheet says ${show(c, diff)}` : typable ? "Click to change" : undefined}
                      onClick={
                        editMode
                          ? (e) => {
                              e.stopPropagation();
                              if (c.key === "vin") navigate(`/vehicles/${r.id}`);
                              else if (c.field) setCell({ id: r.id, key: c.key, text: editText(c, r.v[c.key]) });
                            }
                          : undefined
                      }
                      className={`relative whitespace-nowrap border-b bg-background px-2 py-1 group-hover:bg-muted ${typable ? "cursor-text hover:outline hover:outline-1 hover:outline-primary/50" : ""} ${editMode && c.key === "vin" ? "cursor-pointer underline" : ""} ${c.type === "money" || c.type === "number" ? "text-right tabular-nums" : ""} ${
                        PINNED.includes(c.key) ? "overflow-hidden text-ellipsis" : ""
                      }`}
                    >
                      {show(c, r.v[c.key])}
                      {diff !== null && (
                        <span className="absolute right-0 top-0 h-0 w-0 border-l-[6px] border-t-[6px] border-l-transparent border-t-red-500" />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!onPage.length && (
              <tr>
                <td colSpan={shown.length} className="px-2 py-6 text-center text-muted-foreground">
                  No cars match.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot className="sticky bottom-0 z-20">
            <tr>
              {shown.map((c, i) => (
                <td
                  key={c.key}
                  style={stickyStyle(c.key, 30)}
                  className={`whitespace-nowrap border-t bg-muted px-2 py-1.5 font-semibold ${c.type === "money" ? "text-right tabular-nums" : ""}`}
                >
                  {c.type === "money" ? show(c, totals[c.key]) : i === 0 ? `Total (${filtered.length.toLocaleString()} cars)` : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm">
        <div className="flex items-center gap-2">
          Rows per page
          <select className="rounded border px-1 py-0.5" value={pageSize} onChange={(e) => (setPageSize(Number(e.target.value)), setPage(1))}>
            {[50, 100, 250, 500].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={current <= 1} onClick={() => setPage(current - 1)}>
            Previous
          </Button>
          Page {current} of {pages}
          <Button variant="outline" size="sm" disabled={current >= pages} onClick={() => setPage(current + 1)}>
            Next
          </Button>
        </div>
      </div>

      <Dialog open={!!asking} onOpenChange={(o) => !o && !saving && (setAsking(null), setReason(""))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Why are you changing it?</DialogTitle>
            <DialogDescription>{asking?.message}. The reason is kept in the car's History.</DialogDescription>
          </DialogHeader>
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. the PO says 12,500" onKeyDown={(e) => e.key === "Enter" && reason.trim().length >= 3 && asking && saveCell(asking.id, asking.col, asking.value, reason.trim())} />
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => (setAsking(null), setReason(""))}>
              Cancel
            </Button>
            <Button disabled={saving || reason.trim().length < 3} onClick={() => asking && saveCell(asking.id, asking.col, asking.value, reason.trim())}>
              Save with this reason
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default StockDataView;
