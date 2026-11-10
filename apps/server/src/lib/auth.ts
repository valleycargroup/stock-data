import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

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
