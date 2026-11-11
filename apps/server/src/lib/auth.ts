import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomInt } from "node:crypto";

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is not set");
}

// The person's access group key (Settings > Access). The six built-in ones are full_admin, tech_support,
// wholesale_rep, admin_title, transportation and d2d_admin; Tech Support can add more. What a person may do is
// never read from this directly: it comes from their permissions (lib/access.ts, middleware/requireAuth.ts).
export type Role = string;

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: Role;
  // The person's own staff_id, folded (see lib/nameFold.ts), for
  // wholesale_rep row-level scoping (VB-829) - matched against
  // vehicle_commission.staff_id. null for roles that don't need it.
  staffId: string | null;
  // app_user.token_version when the session was issued; a reset, turning the person off or a password change
  // raises it, so this session stops working (middleware/requireAuth.ts). Missing on older tokens = 0.
  tv?: number;
}

// A temporary password (new person, reset): three groups of four lower-case letters and digits, no look-alikes
// (0/o, 1/l/i), e.g. "kfmr-7twp-q3hx" (14 characters, about 60 bits). Shown once to Tech Support, never stored.
const TEMP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export function temporaryPassword(): string {
  const group = () => Array.from({ length: 4 }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]).join("");
  return `${group()}-${group()}-${group()}`;
}

// The rules for a password a person chooses themselves (Change my password, and the forced change at sign-in)
export function passwordProblem(next: string, email: string, current?: string): string | null {
  if (next.length < 10) return "Use at least 10 characters";
  if (next.length > 200) return "Use at most 200 characters";
  if (current !== undefined && next === current) return "Choose a password different from the one you have now";
  if (next.trim().toLowerCase() === email.trim().toLowerCase()) return "Do not use your email as your password";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(payload: AuthTokenPayload): string {
  return jwt.sign(payload, JWT_SECRET as string, { expiresIn: "7d" });
}

export function verifyToken(token: string): AuthTokenPayload {
  return jwt.verify(token, JWT_SECRET as string) as AuthTokenPayload;
}
