import { clientBaseUrl } from "./quickbooks/config";

// The live site, or not (a developer's machine, the dev server). Both deployed servers run with NODE_ENV=production, so
// the site's own address (CLIENT_BASE_URL) tells them apart. A deployed server with no address counts as live.
export function isLiveSite(): boolean {
  if ((process.env.NODE_ENV || "").toLowerCase() !== "production") return false;
  try {
    return !new URL(clientBaseUrl()).hostname.toLowerCase().startsWith("dev.");
  } catch {
    return true;
  }
}
