import { Router, type Response } from "express";
import { z } from "zod";
import { requirePermission } from "../middleware/requireAuth";
import { refreshNameDirectory } from "../lib/nameDirectory";
import {
  PersonError,
  addPersonByHand,
  linkAppUser,
  newPersonFromAppUser,
  skipAppUser,
  unlinkAppUser,
  unskipAppUser,
  linkName,
  newPerson,
  peopleDirectory,
  renamePerson,
  setPersonBcCommission,
  setPersonStatus,
  skipName,
  unlinkName,
  unskipName,
} from "../lib/people";

// People (lib/people.ts): the directory of everyone who buys, sells, books or is paid a commission. Reading needs
// "people.view" (the mount in app.ts); every change needs "people.manage".
const router = Router();

// any change on People applies to every total at once on this server (lib/nameDirectory.ts)
router.use((req, res, next) => {
  if (req.method !== "GET") res.on("finish", () => void refreshNameDirectory(true));
  next();
});

const fail = (res: Response, error: unknown, what: string) => {
  if (error instanceof PersonError) return res.status(400).json({ success: false, message: error.message });
  console.error(`Failed to ${what}`, error);
  return res.status(500).json({ success: false, message: `Failed to ${what}` });
};
const who = (req: { user?: { email?: string } }) => req.user?.email ?? "unknown";

router.get("/", async (_req, res) => {
  try {
    return res.json({ success: true, data: await peopleDirectory() });
  } catch (error) {
    return fail(res, error, "load the people");
  }
});

const manage = requirePermission("people.manage");
const nameBody = z.object({ alias: z.string().trim().min(1) });

router.post("/names/link", manage, async (req, res) => {
  const b = nameBody.extend({ personId: z.string().uuid() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the name and the person" });
  try {
    await linkName(b.data.alias, b.data.personId, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "link the name");
  }
});

router.post("/names/new", manage, async (req, res) => {
  const b = nameBody.extend({ name: z.string().trim().max(120).nullish() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the name" });
  try {
    const id = await newPerson(b.data.alias, b.data.name ?? null, who(req));
    return res.json({ success: true, data: { id } });
  } catch (error) {
    return fail(res, error, "add the person");
  }
});

// Add a person by hand: { name, confirmed } -> { id }, or { close: [...] } when the name is close to someone (send again
// with confirmed: true to add anyway)
router.post("/add", manage, async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(120), confirmed: z.boolean().optional() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Type their name" });
  try {
    return res.json({ success: true, data: await addPersonByHand(b.data.name, !!b.data.confirmed, who(req)) });
  } catch (error) {
    return fail(res, error, "add the person");
  }
});

router.post("/names/skip", manage, async (req, res) => {
  const b = nameBody.extend({ reason: z.string().trim().max(300).nullish() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the name" });
  try {
    await skipName(b.data.alias, b.data.reason ?? null, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "skip the name");
  }
});

router.post("/names/unskip", manage, async (req, res) => {
  const b = nameBody.safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the name" });
  try {
    await unskipName(b.data.alias, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "bring the name back");
  }
});

// ---- the apps' users (step 2): by the app's own user id
const appBody = z.object({ system: z.enum(["crm", "auction", "fleet_command"]), externalId: z.string().trim().min(1) });

router.post("/apps/link", manage, async (req, res) => {
  const b = appBody.extend({ personId: z.string().uuid() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the user and the person" });
  try {
    await linkAppUser(b.data.system, b.data.externalId, b.data.personId, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "link the user");
  }
});

router.post("/apps/new", manage, async (req, res) => {
  const b = appBody.extend({ name: z.string().trim().max(120).nullish() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the user" });
  try {
    const id = await newPersonFromAppUser(b.data.system, b.data.externalId, b.data.name ?? null, who(req));
    return res.json({ success: true, data: { id } });
  } catch (error) {
    return fail(res, error, "add the person");
  }
});

router.post("/apps/skip", manage, async (req, res) => {
  const b = appBody.extend({ reason: z.string().trim().max(300).nullish() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the user" });
  try {
    await skipAppUser(b.data.system, b.data.externalId, b.data.reason ?? null, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "skip the user");
  }
});

router.post("/apps/unskip", manage, async (req, res) => {
  const b = appBody.safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick the user" });
  try {
    await unskipAppUser(b.data.system, b.data.externalId, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "bring the user back");
  }
});

router.post("/links/:id/unlink", manage, async (req, res) => {
  const b = z.object({ reason: z.string().trim() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Say why" });
  try {
    await unlinkAppUser(req.params.id, b.data.reason, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "unlink the user");
  }
});

router.post("/aliases/:id/unlink", manage, async (req, res) => {
  const b = z.object({ reason: z.string().trim() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Say why" });
  try {
    await unlinkName(req.params.id, b.data.reason, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "unlink the name");
  }
});

router.post("/:id/rename", manage, async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1).max(120) }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Type the name" });
  try {
    await renamePerson(req.params.id, b.data.name, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "rename the person");
  }
});

router.post("/:id/bc-commission", manage, async (req, res) => {
  const b = z.object({ paid: z.boolean() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Say paid or not paid" });
  try {
    await setPersonBcCommission([req.params.id], b.data.paid, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "change Buy Center commission");
  }
});

router.post("/:id/status", manage, async (req, res) => {
  const b = z.object({ status: z.enum(["current", "left"]), reason: z.string().trim().max(300).nullish() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ success: false, message: "Pick current or left" });
  try {
    await setPersonStatus(req.params.id, b.data.status, b.data.reason ?? null, who(req));
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, "change the person");
  }
});

export default router;
