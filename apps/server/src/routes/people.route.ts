import { Router, type Response } from "express";
import { z } from "zod";
import { requirePermission } from "../middleware/requireAuth";
import {
  PersonError,
  linkName,
  newPerson,
  peopleDirectory,
  renamePerson,
  setPersonStatus,
  skipName,
  unlinkName,
  unskipName,
} from "../lib/people";

// People (lib/people.ts): the directory of everyone who buys, sells, books or is paid a commission. Reading needs
// "people.view" (the mount in app.ts); every change needs "people.manage".
const router = Router();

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
