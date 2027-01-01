import { getSetting, type SettingName } from "./appSettings";
import { ACCESS_PERMISSION } from "./permissions";

// What only Tech Support may have, whatever a group is ticked for or a person was given (2027-01-01):
//   Manage access (Access and Users)   always; fixed in code, no switch
//   Testing, Proposed Changes, QuickBooks   while their switch on Settings > Access is on (the starting choice)
// and the Testing tab, which nobody has (Tech Support included) while it is off on this server. It starts off on the
// live site. Applied wherever a person's permissions are worked out: lib/access.ts (each request) and
// lib/accessChanges.ts (Settings > Access and Users, which also refuse to give a locked permission).
export const TECH_ONLY_SWITCHES: Partial<Record<string, SettingName>> = {
  "testing.view": "testingTechOnly",
  "proposals.review": "proposalsTechOnly",
  "quickbooks.view": "quickbooksTechOnly",
};

export interface AccessLocks {
  techOnly: Set<string>;
  off: Set<string>;
}

export async function accessLocks(): Promise<AccessLocks> {
  const techOnly = new Set<string>([ACCESS_PERMISSION]);
  for (const [permission, setting] of Object.entries(TECH_ONLY_SWITCHES)) if (await getSetting(setting!)) techOnly.add(permission);
  return { techOnly, off: new Set((await getSetting("testingTab")) ? [] : ["testing.view"]) };
}
