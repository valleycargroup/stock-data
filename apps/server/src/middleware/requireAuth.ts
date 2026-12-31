import type { NextFunction, Request, Response } from "express";
import { verifyToken, type AuthTokenPayload } from "../lib/auth";
import { loadUserAccess, type UserAccess } from "../lib/access";
import { recordUserActivity } from "../lib/activityLog";
import { foldName } from "../lib/nameFold";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
      // what this person may do (Settings > Access): their group's permissions + grants − removals
      access?: UserAccess;
    }
  }
}

const MAY_BEFORE_CHANGE = ["/api/auth/", "/api/help-tips", "/api/book-config"];

// A valid session, then the person's permissions (by the user id in the token, so a token issued before
// Settings > Access existed still works; a change in Access applies within 30 seconds, at once on this server).
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;
  if (!token) {
    return res.status(401).json({ success: false, message: "Not authenticated" });
  }
  let user: AuthTokenPayload;
  try {
    user = verifyToken(token);
  } catch {
    return res.status(401).json({ success: false, message: "Invalid or expired session" });
  }
  try {
    const access = await loadUserAccess(user.sub);
    // Settings > Users: a person turned off, or a session from before a password reset / change or a turn off,
    // ends at once (the access cache is cleared by every such change on this server)
    if (!access.exists) return res.status(401).json({ success: false, message: "Invalid or expired session" });
    if (!access.active) return res.status(401).json({ success: false, message: "This account is turned off" });
    if (Number(user.tv ?? 0) !== access.tokenVersion) {
      return res.status(401).json({ success: false, message: "Your session has ended (your password was changed or reset). Sign in again." });
    }
    // a temporary password: nothing but the person themselves and the two settings every page reads, until a
    // new password is chosen (POST /api/auth/password)
    if (access.mustChangePassword && !MAY_BEFORE_CHANGE.some((p) => req.originalUrl.split("?")[0].startsWith(p))) {
      return res.status(403).json({ success: false, code: "must_change_password", message: "Choose a new password first" });
    }
    // the group comes from the database, so a group change in Access applies to an existing session
    // a rep's name is who they are in People (any of their spellings), so their own cars follow a corrected spelling
    req.user = { ...user, role: access.group || user.role, staffId: user.staffId ? foldName(user.staffId) : null };
    req.access = access;
    // Activity: who is using Stock Data now (throttled, never awaited; lib/activityLog.ts)
    recordUserActivity(req, user.sub);
    return next();
  } catch (error) {
    console.error("Failed to load the person's access", error);
    return res.status(500).json({ success: false, message: "Failed to check access" });
  }
}

export const can = (req: Request, key: string): boolean => !!req.access?.permissions.has(key);

// Every gate in the app is one permission from lib/permissions.ts (Tech Support always has every one).
export function requirePermission(key: string, message = "Not permitted") {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!can(req, key)) return res.status(403).json({ success: false, message });
    return next();
  };
}
