import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { MAX_SKILL_BYTES, relativePath, SkillLocationSchema, SkillNameSchema } from "./skills";

const copy = z.object({
  name: SkillNameSchema, source: SkillLocationSchema, disabled: z.boolean(),
});
const hostId = z.string().min(1);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const browse = copy.extend({ path: z.union([z.literal(""), relativePath]) });
const save = copy.extend({ path: relativePath, revision, text: z.string().max(MAX_SKILL_BYTES) });
const contents = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("directory"), entries: z.array(z.object({
    name: z.string(), kind: z.enum(["directory", "file", "other"]),
  })) }),
  z.object({ kind: z.literal("text"), text: z.string(), revision }),
  z.object({ kind: z.literal("unavailable"), reason: z.string() }),
]);
const saved = z.object({ revision });
export const nodeSkillBrowse = defineRpc({ name: "skills.node.browse", input: browse, output: contents });
export const nodeSkillSave = defineRpc({ name: "skills.node.save", input: save, output: saved });
export const fleetSkillBrowse = defineRpc({ name: "skills.fleet.browse", input: browse.extend({ hostId }), output: contents });
export const fleetSkillSave = defineRpc({ name: "skills.fleet.save", input: save.extend({ hostId }), output: saved });
