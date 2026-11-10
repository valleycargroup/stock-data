import type { NextFunction, Request, Response } from "express";
import { verifyToken, type AuthTokenPayload, type Role } from "../lib/auth";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;
  if (!token) {
    return res.status(401).json({ success: false, message: "Not authenticated" });
  }
  try {
    req.user = verifyToken(token);
    return next();
  } catch {
    return res.status(401).json({ success: false, message: "Invalid or expired session" });
  }
}

// Wired into the company-wide reporting routes (dashboard, buy-center,
// recon, transport, dealers, d2d, titles, driveway, accounts, rules) as
// requireRole("full_admin") - per the 8 Sept handoff, wholesale_rep "cannot
// see the company as a whole. No company totals, no other reps, no channel
// or market roll-ups." See VB-829. admin_title/transportation/d2d_admin
// scoping on their own relevant routes is still open.
// Tech Support always has every access a full admin has (and Settings, which is theirs alone).
export function requireRole(...roles: Role[]) {
  const allowed = roles.includes("full_admin") && !roles.includes("tech_support") ? [...roles, "tech_support" as Role] : roles;
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !allowed.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: "Not permitted" });
    }
    return next();
  };
}
