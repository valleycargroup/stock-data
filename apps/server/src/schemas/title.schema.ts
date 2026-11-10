import { z } from "zod";

// Confirmed with Darren 2026-09-29 (Jira VB-831): exactly these three -
// "Sent" was in an earlier draft list and Darren cut it. Locked to a dropdown
// on the client too; enforced here as well since the client can't be trusted
// as the only gate.
export const TITLE_STATUSES = ["In Transit", "In House", "Clear"] as const;

// Exactly the fields the 8 Sept handoff lists for admin_title: "title
// notes, mark title in house, mark title sent, and the rest of the title
// fields." Scoping the schema to only these keys is the actual enforcement
// - zod strips unknown keys by default, so even a request that also sends
// purchase_price or sale_price silently drops it rather than applying it.
export const titleUpdateSchema = z.object({
  title_status: z.enum(TITLE_STATUSES).nullish(),
  title_shipped_at: z.string().trim().min(1).nullish(),
  // the day the title was sent to the buying dealer (Darren's DATE TITLE SENT; "mark title sent")
  title_sent_at: z.string().trim().min(1).nullish(),
  title_present_at: z.string().trim().min(1).nullish(),
  title_number: z.string().trim().min(1).nullish(),
  title_state: z.string().trim().length(2).nullish(),
  title_notes: z.string().trim().nullish(),
});

export type TitleUpdateInput = z.infer<typeof titleUpdateSchema>;
