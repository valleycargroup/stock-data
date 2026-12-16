import { api } from "@/lib/api";

// Darren's Titles tab and Driveway tab worked out from the book (server lib/titleBook.ts):
// GET /api/titles/book, POST /api/titles/cars, GET /api/driveway/register

interface Resp<T> {
  success: boolean;
  data: T;
  message?: string;
}

export interface TitleCar {
  id: string;
  vin: string;
  stock_number: string | null;
  bought_from: string | null;
  channel: string;
  paid_on: string | null;
  paid_by_cfas: boolean;
  sale_date: string | null;
  sold_to: string | null;
  status: "owed" | "settled" | "unsold";
  at_stake: number | null; // null when money is hidden (Settings > Book Rules "Title staff see money on Titles")
  cost: number | null;
  title_status: string | null;
  title_number: string | null;
  title_state: string | null;
  held: boolean;
  stage: "in house" | "in the post" | "at the auction" | "";
  stage_since: string | null;
  stage_days: number | null;
  shipped_at: string | null;
  ship_source: string | null;
  ship_tracking: string | null;
  ship_to: string | null;
  present_at: string | null;
  present_source: string | null;
  present_held_at: string | null;
  days_since_paid: number | null;
  cert_owner: string | null;
}

export interface StageRow {
  key: string;
  why: string;
  titles: number;
  onOwed: number;
  moneyWaiting: number | null;
  stale: number;
  oldest: number;
  ids: string[];
}

export interface ExposureRow {
  key: string;
  why: string;
  cars: number;
  money: number | null;
  over30: number;
  oldest: number;
  ids: string[];
}

export interface TitleBook {
  today: string;
  staleDays: number;
  showMoney: boolean; // false: every money figure is blank (title staff without "See a car's money")
  tiles: {
    paidNoTitle: { cars: number; atCost: number | null; ids: string[] };
    soldOwed: { cars: number; owed: number | null; ids: string[] };
    unsold: { cars: number; atCost: number | null; ids: string[] };
    inbound: { cars: number; atAuction: number; inPost: number; ids: string[] };
  };
  feedsLoaded: { shipped: number; present: number; shipDetails: number };
  inboundStages: StageRow[];
  inboundHolders: StageRow[];
  atAuction: TitleCar[];
  inPost: TitleCar[];
  exposure: ExposureRow[];
  longestSincePaid: TitleCar[];
  certificates: {
    onFile: number;
    confirm: number;
    sheetSaysNo: number;
    toQuery: number;
    ids: { onFile: string[]; confirm: string[]; sheetSaysNo: string[] };
    sheetSaysNoList: TitleCar[];
    toQueryList: { id: string; vin: string; stock_number: string | null; title_number: string; title_state: string | null; problem: string }[];
    owners: { owner: string; titles: number; unsold: number; owed: number; value: number | null; ids: string[] }[];
  };
}

export interface DrivewayLine {
  id: string;
  vin: string;
  vehicle: string | null;
  sold_date: string | null;
  state: string | null;
  seller: string | null;
  marked_delivered: boolean;
  pickup_date: string | null;
  pickup_text: string | null;
  note: string | null;
  before_this_book: boolean;
  car_id: string | null;
  stock_number: string | null;
  sold_to: string | null;
  sale_price: number | null;
  channel: string | null;
  gross: number | null;
  book_delivered_at: string | null;
  dealer_paid_at: string | null;
  days_standing: number | null;
  still_standing: boolean;
  closed_by_book: boolean;
  ticked_no_delivery: boolean;
}

export interface DrivewayRegister {
  today: string;
  showGross: boolean;
  showMoney: boolean;
  tiles: {
    onRegister: { lines: number; matched: number; ids: string[] };
    stillStanding: { lines: number; ids: string[] };
    goneNotTicked: { lines: number; ids: string[] };
    paidStillHere: { lines: number; collected: number | null; ids: string[] };
    taggedInBook: { cars: number; ids: string[] };
    tickedNoDelivery: { lines: number; amount: number | null; ids: string[] };
  };
  checks: {
    taggedNotOnRegister: { count: number; ids: string[] };
    notInBook: { vin: string; vehicle: string | null }[];
    beforeThisBook: number;
    notTagged: { count: number; ids: string[] };
    dateGap: { count: number; ids: string[] };
  };
  notPickedUp: DrivewayLine[];
  goneNotTicked: DrivewayLine[];
  tickedNoDelivery: DrivewayLine[];
  sellers: { name: string; deals: number; stillStanding: number; medianDaysToPickup: number | null; gross: number | null; ids: string[] }[];
  register: DrivewayLine[];
}

export const titleBookApi = {
  async book(): Promise<TitleBook> {
    const r = await api.get<Resp<TitleBook>>("/api/titles/book");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load titles");
    return r.data.data;
  },
  async cars(ids: string[], q = ""): Promise<{ total: number; showMoney: boolean; cars: TitleCar[] }> {
    const r = await api.post<Resp<{ total: number; showMoney: boolean; cars: TitleCar[] }>>("/api/titles/cars", { ids, q });
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to list the cars");
    return r.data.data;
  },
  async driveway(): Promise<DrivewayRegister> {
    const r = await api.get<Resp<DrivewayRegister>>("/api/driveway/register");
    if (!r.data.success) throw new Error(r.data.message ?? "Failed to load the driveway register");
    return r.data.data;
  },
};

export const money = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString()}`);
