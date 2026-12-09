import { getSetting, setSetting, type SettingName } from "./appSettings";

// Settings > Decisions: the choices made where Darren's code or notes didn't settle a question (titles / dealers /
// reps package, 2026-12-04). Each is a setting in appSettings.ts, read at the moment it is used (cached 15 s), so
// changing one here takes effect without a release, and every change is kept in app_setting_change and the
// Activity change log. The default is the behaviour chosen; switching back undoes it.

export interface DecisionChoice {
  value: boolean | number;
  label: string;
}

export interface Decision {
  name: SettingName;
  label: string;
  help: string;
  choices: DecisionChoice[];
}

export const DECISIONS: Decision[] = [
  {
    name: "openCarDefinition",
    label: "Which cars count as open",
    help:
      "Used by the open-car count in Rules & Data check and by each rep's open cars. A car delivered with no date counts as delivered here.",
    choices: [
      { value: 1, label: "Not sold and delivered, and the dealer hasn't paid (chosen)" },
      { value: 2, label: "Not sold and delivered" },
      { value: 3, label: "The dealer hasn't paid" },
    ],
  },
  {
    name: "repAtCostWithPack",
    label: "A rep's own \"at cost\" includes pack",
    help:
      "Darren's rule (7 Sept) is that pack is a company charge and never appears on a rep's numbers, so a rep's own page shows what their open cars cost without pack. Admins always see cost with pack.",
    choices: [
      { value: false, label: "Without pack (chosen, Darren's rule)" },
      { value: true, label: "With pack" },
    ],
  },
  {
    name: "titleRoleSeesMoney",
    label: "Title staff see money on Titles",
    help:
      "Someone who can open Titles but not see money gets the cars, stages and dates without sale prices, amounts owed or money at stake. Gross per driveway seller stays admin only either way.",
    choices: [
      { value: false, label: "Hide money (chosen)" },
      { value: true, label: "Show money" },
    ],
  },
  {
    name: "dealerNameAutoMerge",
    label: "Merge dealer names that differ only by spaces, punctuation or capitals",
    help:
      "\"ABC MOTORS, LLC\" and \"abc motors llc\" count as one dealer. Names that differ in any other way (a city, a group name) stay apart until a person links them to the same dealer. A spelling can be kept apart on Dealers > names. Stored names are never changed.",
    choices: [
      { value: true, label: "Merge them (chosen)" },
      { value: false, label: "Keep every spelling apart" },
    ],
  },
  {
    name: "crmAutoChannel",
    label: "Work out the channel of cars the CRM adds",
    help:
      "A car added from the CRM gets BC driveway when the driveway register has its VIN. Every car the CRM adds is marked \"check channel\" until a person confirms it.",
    choices: [
      { value: true, label: "Work it out (chosen)" },
      { value: false, label: "Leave it to the CRM's buy center" },
    ],
  },
  {
    name: "auctionFeeInCost",
    label: "Count the auction fee paid in total cost",
    help: "The fee paid to a third-party auction when we bought the car, typed on the car (Edit, \"Auction fee paid\") by someone with \"Edit the auction fee paid\". Darren's STOCK_DATA sheet has no column for it. The check against the sheet's TOTAL COST leaves it out.",
    choices: [
      { value: true, label: "Count it (chosen)" },
      { value: false, label: "Leave it out" },
    ],
  },
  {
    name: "retailPdiNoPaidDateUnpaid",
    label: "RETAIL PDI lines with no paid date",
    help:
      "Darren's RETAIL PDI sheet often has no paid date. Those lines show \"paid date not on the sheet\" and are not counted as unpaid.",
    choices: [
      { value: false, label: "Paid date not on the sheet, not unpaid (chosen)" },
      { value: true, label: "Count them as unpaid" },
    ],
  },
  {
    name: "datelessDeliveryPays",
    label: "A car delivered with no date can be paid",
    help:
      "Darren's pay run waits for a delivered date. A car the DELIVERED upload marked delivered without a date waits with \"key the delivered date\". On: it passes the delivery gate once the dealer has paid.",
    choices: [
      { value: false, label: "Wait for a date (chosen, Darren's rule)" },
      { value: true, label: "Pay without a date" },
    ],
  },
  {
    name: "peopleDirectoryCounts",
    label: "Count people by the People directory",
    help:
      "On: every spelling linked to a person on People (\"JOHN SMITH\", \"JOHN SMITH (392671)\", \"JON SMITH\") counts as that one person on Payroll, Buyers & Sellers, Buy Center and a rep's own cars, and a renamed person keeps their history. Off: each spelling counts on its own (with Darren's few fixed spellings folded), as before.",
    choices: [
      { value: true, label: "By person (chosen)" },
      { value: false, label: "By spelling" },
    ],
  },
];

export async function decisionsNow() {
  return Promise.all(DECISIONS.map(async (d) => ({ ...d, value: await getSetting(d.name) })));
}

export function findDecision(name: string) {
  return DECISIONS.find((d) => d.name === name) ?? null;
}

export async function setDecision(name: string, value: boolean | number, by: string | null) {
  const d = findDecision(name);
  if (!d) throw new Error("Unknown decision");
  if (!d.choices.some((c) => c.value === value)) throw new Error("Not one of the choices");
  await setSetting(d.name, value, by);
}
