import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const SKILL_CLIENTS = {
  agents: { label: "Codex / Agents", path: "~/.agents/skills" },
  codex: { label: "Codex（旧目录）", path: "~/.codex/skills" },
  claude: { label: "Claude Code", path: "~/.claude/skills" },
  "claude-internal": { label: "Claude Internal", path: "~/.claude-internal/skills" },
  cursor: { label: "Cursor", path: "~/.cursor/skills" },
  antigravity: { label: "Antigravity", path: "~/.gemini/config/skills" },
  "antigravity-legacy": { label: "Antigravity（旧目录）", path: "~/.gemini/antigravity/skills" },
} as const;

export const SkillClientSchema = z.enum(Object.keys(SKILL_CLIENTS) as (keyof typeof SKILL_CLIENTS)[]);
export type SkillClient = z.infer<typeof SkillClientSchema>;
export const SkillLocationSchema = z.enum(["shared", ...SkillClientSchema.options]);
export type SkillLocation = z.infer<typeof SkillLocationSchema>;

function portableSegment(segment: string) {
  return !!segment && segment !== "." && segment !== ".." &&
    !/[\\/:*?"<>|]/.test(segment) &&
    !/[. ]$/.test(segment) &&
    !Array.from(segment).some((char) => char.charCodeAt(0) < 32) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment);
}

export const SkillNameSchema = z.string().max(255).refine(
  (name) => portableSegment(name) && !name.startsWith("."),
  "无效的 Skill 目录名",
);
export const relativePath = z.string().max(1024).refine(
  (value) => value.split("/").every((segment) => portableSegment(segment) && segment.toLowerCase() !== ".git"),
  "无效的 Skill 文件路径",
);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const MAX_SKILL_BYTES = 2 * 1024 * 1024;
export const MAX_SKILL_ENTRIES = 2000;
const base64 = z.string().max(Math.ceil(MAX_SKILL_BYTES / 3) * 4)
  .regex(/^[A-Za-z0-9+/]*={0,2}$/);
const entry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("directory"), path: relativePath }),
  z.object({
    type: z.literal("file"),
    path: relativePath,
    data: base64,
    executable: z.boolean(),
  }),
]);
export const SkillBundleSchema = z.object({
  entries: z.array(entry).min(1).max(MAX_SKILL_ENTRIES),
});
export type SkillBundle = z.infer<typeof SkillBundleSchema>;

const selection = z.object({
  name: SkillNameSchema,
  source: SkillLocationSchema,
  fingerprint,
});
const targets = z.array(SkillClientSchema).min(1).max(SkillClientSchema.options.length);
const result = z.object({
  name: SkillNameSchema,
  status: z.enum(["synced", "unchanged", "skipped", "error"]),
  message: z.string().optional(),
  backups: z.array(z.string()),
});
export type SkillSyncResult = z.output<typeof result>;

const inventory = z.object({
  fileEditor: z.boolean().optional(),
  disabled: z.array(z.object({
    name: SkillNameSchema, source: SkillClientSchema, savedPath: z.string().optional(),
    linkTarget: z.string().optional(),
  })).optional(),
  roots: z.array(z.object({
    source: SkillLocationSchema,
    path: z.string(),
    error: z.string().optional(),
  })),
  skills: z.array(z.object({
    name: SkillNameSchema,
    source: SkillLocationSchema,
    linked: z.boolean(),
    linkTarget: z.string().optional(),
    installed: z.boolean().optional(),
    fingerprint: fingerprint.optional(),
    error: z.string().optional(),
  })),
});
export type SkillInventory = z.infer<typeof inventory>;

export const nodeSkillInventoryRpc = defineRpc({
  name: "skills.node.inventory",
  input: z.object({}),
  output: inventory,
});
export const nodeSkillExportRpc = defineRpc({
  name: "skills.node.export",
  input: selection,
  output: SkillBundleSchema,
});
export const nodeSkillApplyRpc = defineRpc({
  name: "skills.node.apply",
  input: z.object({
    name: SkillNameSchema,
    bundle: SkillBundleSchema,
    targets,
    overwrite: z.boolean(),
  }),
  output: result,
});
export const fleetSkillInventoryRpc = defineRpc({
  name: "skills.fleet.inventory",
  input: z.object({ hostId: z.string().min(1) }),
  output: inventory,
});
export const fleetSkillSyncRpc = defineRpc({
  name: "skills.fleet.sync",
  input: z.object({
    fromHostId: z.string().min(1),
    toHostId: z.string().min(1),
    items: z.array(selection).min(1).max(100),
    targets,
    overwrite: z.boolean(),
  }),
  output: z.object({ results: z.array(result) }),
});

const toggle = z.object({ name: SkillNameSchema, targets, enabled: z.boolean() });
export const nodeSkillToggleRpc = defineRpc({
  name: "skills.node.toggle",
  input: toggle,
  output: z.object({ ok: z.literal(true) }),
});
export const fleetSkillToggleRpc = defineRpc({
  name: "skills.fleet.toggle",
  input: toggle.extend({ hostId: z.string().min(1) }),
  output: nodeSkillToggleRpc.output,
});
