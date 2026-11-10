import type { NextFunction, Request, Response } from "express";
import { verifyToken, type AuthTokenPayload } from "../lib/auth";
import { loadUserAccess, type UserAccess } from "../lib/access";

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
    // the group comes from the database, so a group change in Access applies to an existing session
    req.user = { ...user, role: access.group || user.role };
    req.access = access;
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
