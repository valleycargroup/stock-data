import { z } from "zod";

// Exactly the fields the 8 Sept handoff lists for admin_title: "title
// notes, mark title in house, mark title sent, and the rest of the title
// fields." Scoping the schema to only these keys is the actual enforcement
// - zod strips unknown keys by default, so even a request that also sends
// purchase_price or sale_price silently drops it rather than applying it.
export const titleUpdateSchema = z.object({
  title_status: z.string().trim().min(1).nullish(),
  title_shipped_at: z.string().trim().min(1).nullish(),
  title_present_at: z.string().trim().min(1).nullish(),
  title_number: z.string().trim().min(1).nullish(),
  title_state: z.string().trim().min(1).nullish(),
  title_notes: z.string().trim().nullish(),
});

export type TitleUpdateInput = z.infer<typeof titleUpdateSchema>;
