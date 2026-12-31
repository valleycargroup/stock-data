// THE PAY RUN - Darren's Payroll tab (17 Sept face, source/part4c_payroll.js), rebuilt so it
// writes. His words (8 Sept): "when we hit that payroll point ... we can run a report and pay
// that broker on the cars that have been delivered and paid on that he has not been paid on ...
// And we can add bonuses and if we have to lay a chargeback on a vehicle that's already been
// paid on, then we can do it on that vehicle."
//
// The unit of work is a PAY SHEET per person: the cars that pay him this run, bonus lines,
// chargeback lines against cars he was already paid on, a total, and how the money goes out.
//
// The code lives in lib/payroll/, one file per part; this file only gathers it so importers keep
// one place to import from:
//   schema.ts      the pay run's tables, Lane / Sweep / PayMethod
//   calendar.ts    the pay calendar (paydays, the weekend rule, a payday's window)
//   bookLines.ts   the book's commission lines, which lane each pays in, and the gates
//   buybacks.ts    the $100 buyback chargeback suggestions
//   buildRun.ts    the summary tiles, building a run, finding a car to charge back
//   closeRun.ts    closing a run
//   pastRuns.ts    runs already paid (the lookback)

export * from "./payroll/schema";
export * from "./payroll/calendar";
export * from "./payroll/bookLines";
export * from "./payroll/buybacks";
export * from "./payroll/buildRun";
export * from "./payroll/closeRun";
export * from "./payroll/pastRuns";
