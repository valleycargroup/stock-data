import { Router } from "express";
import { z } from "zod";
import db from "../lib/db";
import { ensureUserTable } from "../lib/schema";
import { signToken } from "../lib/auth";
import { ensureAccessTables, sessionUser } from "../lib/access";
import { recordSignIn } from "../lib/activityLog";

// LOCAL DEVELOPMENT ONLY: sign in as any user without a password, so roles
// can be switched quickly while testing. This hands out a real session for
// any account, so it must never exist on a deployed server. Two things keep
// it off, and both have to be true for it to exist at all:
//
//   1. NODE_ENV is exactly "development". The production image and
//      docker-compose.prod.yml both set NODE_ENV=production, and anything
//      unset or misspelt also fails this check - it fails closed.
//   2. DEV_LOGIN_ENABLED=true is set by hand in the local .env. It is not in
//      .env.example's defaults and no deploy pipeline sets it.
//
// When either is missing, app.ts never mounts this router, so the routes
// 404 like any other unknown path - there is no handler to reach.
export function isDevLoginEnabled(): boolean {
  return process.env.NODE_ENV === "development" && process.env.DEV_LOGIN_ENABLED === "true";
}

// Called at startup (server.ts). The flag being on anywhere but development
// already leaves the routes unmounted, but a deploy carrying it is a mistake
// worth stopping loudly rather than one that happens to be harmless.
export function assertDevLoginConfigIsSafe(): void {
  if (process.env.DEV_LOGIN_ENABLED === "true" && process.env.NODE_ENV !== "development") {
    throw new Error(
      `DEV_LOGIN_ENABLED=true is only allowed when NODE_ENV=development (NODE_ENV is "${process.env.NODE_ENV ?? ""}"). Remove DEV_LOGIN_ENABLED from this environment.`,
    );
  }
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1"]);

function hostnameOf(value: string): string | null {
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
}

const router = Router();

// Even on a developer's machine the server is reachable by more than the
// developer. Three further checks on every request:
//
//   - the two enable conditions again, in case this router is ever mounted
//     by mistake;
//   - the Host header must be localhost. A tunnel (ngrok etc.) or a DNS
//     rebinding page reaches the server under some other hostname and is
//     refused;
//   - the Origin header, when the browser sends one, must be the local
//     client. app.ts allows CORS from anywhere, so without this any website
//     open in the developer's browser could call this endpoint in the
//     background and read back a full-admin token.
//
// Reaching the port from another device on the network is closed off
// separately, by docker-compose.yml publishing the server on 127.0.0.1 only.
router.use((req, res, next) => {
  if (!isDevLoginEnabled()) {
    return res.status(404).json({ error: "Not Found" });
  }

  const host = hostnameOf(req.headers.host ?? "");
  if (!host || !LOCAL_HOSTNAMES.has(host)) {
    return res.status(403).json({ success: false, message: "Dev login is only available on localhost" });
  }

  const origin = req.headers.origin;
  if (origin) {
    let allowed = false;
    try {
      const url = new URL(origin);
      const clientPort = process.env.CLIENT_PORT;
      allowed = url.protocol === "http:" && LOCAL_HOSTNAMES.has(url.hostname) && !!clientPort && url.port === clientPort;
    } catch {
      allowed = false;
    }
    if (!allowed) {
      return res.status(403).json({ success: false, message: "Dev login is only available from the local client" });
    }
  }

  next();
});

router.get("/users", async (_req, res) => {
  try {
    await ensureUserTable();
    await ensureAccessTables();
    // each person's group name (Settings > Access) for the picker
    const users = await db("app_user")
      .leftJoin("access_group", "access_group.key", "app_user.role")
      .where({ "app_user.active": true })
      .select("app_user.id", "app_user.email", "app_user.full_name", "app_user.role", "access_group.label as group_label")
      .orderBy([{ column: "app_user.role" }, { column: "app_user.full_name" }]);
    return res.json({ success: true, data: users });
  } catch (error) {
    console.error("Failed to list dev-login users", error);
    return res.status(500).json({ success: false, message: "Failed to list users" });
  }
});

const devLoginSchema = z.object({ userId: z.string().uuid() });

router.post("/login", async (req, res) => {
  const parsed = devLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, message: "userId is required" });
  }

  try {
    await ensureUserTable();
    const user = await db("app_user").where({ id: parsed.data.userId, active: true }).first();
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    await recordSignIn(req, { kind: "dev_sign_in", userId: user.id, email: user.email, reason: "Local \"sign in as\" picker" });
    const token = signToken({ sub: user.id, email: user.email, role: user.role, staffId: user.staff_id ?? null, tv: Number(user.token_version ?? 0) });
    return res.json({
      success: true,
      data: {
        token,
        user: await sessionUser(user),
      },
    });
  } catch (error) {
    console.error("Dev login failed", error);
    return res.status(500).json({ success: false, message: "Dev login failed" });
  }
});

export default router;
