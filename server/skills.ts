import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import {
  MAX_SKILL_BYTES,
  MAX_SKILL_ENTRIES,
  SKILL_CLIENTS,
  SkillBundleSchema,
  SkillLocationSchema,
  SkillClientSchema,
  type SkillClient,
  type nodeSkillToggleRpc,
  SkillNameSchema,
  type SkillBundle,
  type SkillInventory,
  type SkillLocation,
  type SkillSyncResult,
  type nodeSkillApplyRpc,
  type nodeSkillExportRpc,
} from "../shared/skills";
import { getPluginDataDir } from "./adapters";

export function skillError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function stat(file: string) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

function root(location: SkillLocation): string {
  const home = os.homedir();
  if (location === "shared") return path.resolve(getPluginDataDir(), "skills");
  if (location === "codex" && process.env.CODEX_HOME) {
    return path.resolve(process.env.CODEX_HOME, "skills");
  }
  return path.join(home, SKILL_CLIENTS[location].path.slice(2));
}

// Resolve existing ancestors so aliases of a provider's entire skills directory
// are treated as one directory, even if the final directory has yet to be created.
function resolvedRoot(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch (error) {
    if (!missing(error)) throw error;
    if (stat(directory)) throw new Error(`Skill 目录的软链接已失效：${directory}`);
    return path.join(resolvedRoot(path.dirname(directory)), path.basename(directory));
  }
}

function skillPath(location: SkillLocation, name: string) {
  return path.join(resolvedRoot(root(location)), name);
}

function disabledRoot(target: SkillClient): string {
  const directory = resolvedRoot(root(target));
  return path.join(path.dirname(directory), `.${path.basename(directory)}-mcp-center-disabled`);
}

function savedSource(saved: string, original: string): string {
  if (!stat(saved)?.isSymbolicLink()) return saved;
  const resolved = fs.realpathSync(path.resolve(path.dirname(original), fs.readlinkSync(saved)));
  if (!SkillLocationSchema.options.some((location) => resolvedRoot(root(location)) === path.dirname(resolved))) {
    throw new Error("软链接指向受管理的 Skill 目录之外");
  }
  return resolved;
}

function managedLink(file: string, shared: string) {
  return Boolean(stat(file)?.isSymbolicLink() &&
    path.resolve(path.dirname(file), fs.readlinkSync(file)) === shared);
}

function resolveSource(source: SkillLocation, name: string): string {
  const file = skillPath(source, name);
  const info = stat(file);
  if (info?.isDirectory()) return file;
  if (source === "shared" || !info?.isSymbolicLink()) {
    throw new Error(`Skill 目录不存在：${file}`);
  }

  const resolved = fs.realpathSync(file);
  // Support existing links between known skill directories without importing an
  // arbitrary tree reached through a user-level symlink.
  const allowed = SkillLocationSchema.options.some((location) => {
    try {
      return path.dirname(resolved) === resolvedRoot(root(location));
    } catch {
      return false;
    }
  });
  if (!allowed || !stat(resolved)?.isDirectory()) {
    throw new Error(`软链接指向受管理的 Skill 目录之外：${file}`);
  }
  return resolved;
}

export function skillDirectory(source: SkillLocation, name: string, disabled: boolean): string {
  if (disabled && source === "shared") throw new Error("共享库没有停用副本");
  const folder = disabled && source !== "shared"
    ? savedSource(path.join(disabledRoot(source), name), skillPath(source, name))
    : resolveSource(source, name);
  if (!fs.statSync(path.join(folder, "SKILL.md")).isFile()) throw new Error("Skill 缺少 SKILL.md");
  return fs.realpathSync(folder);
}

function validateBundle(bundle: SkillBundle): string {
  const entries = [...bundle.entries].sort((a, b) => (a.path > b.path ? 1 : a.path < b.path ? -1 : 0));
  const paths = new Map<string, string>();
  const hash = createHash("sha256");
  let totalBytes = 0;
  for (const entry of entries) {
    const key = entry.path.normalize("NFC").toLowerCase();
    const parent = path.posix.dirname(entry.path);
    if (paths.has(key) || (parent !== "." && paths.get(parent.normalize("NFC").toLowerCase()) !== parent)) {
      throw new Error(`Skill 中有重名路径或缺少父目录：${entry.path}`);
    }
    if (entry.type === "file") {
      const data = Buffer.from(entry.data, "base64");
      if (data.toString("base64") !== entry.data) throw new Error(`Skill 文件编码有误：${entry.path}`);
      totalBytes += data.length;
      if (totalBytes > MAX_SKILL_BYTES) throw new Error("Skill 文件合计超过 2 MiB");
    }
    paths.set(key, entry.type === "directory" ? entry.path : "");
    hash.update(JSON.stringify(entry));
  }
  if (paths.get("skill.md") !== "" || !entries.some((entry) => entry.path === "SKILL.md")) {
    throw new Error("Skill 缺少 SKILL.md 文件");
  }
  return hash.digest("hex");
}

function snapshot(directory: string): { bundle: SkillBundle; fingerprint: string } {
  const entries: SkillBundle["entries"] = [];
  let totalBytes = 0;

  function walk(parent: string) {
    const dir = path.join(directory, parent);
    for (const name of fs.readdirSync(dir)) {
      if (name === ".git") continue;
      if (entries.length >= MAX_SKILL_ENTRIES) throw new Error("Skill 文件和目录超过 2,000 项");
      const relative = parent ? `${parent}/${name}` : name;
      const absolute = path.join(dir, name);
      const info = fs.lstatSync(absolute);
      if (info.isDirectory()) {
        entries.push({ type: "directory", path: relative });
        walk(relative);
      } else if (info.isFile()) {
        const file = fs.openSync(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
        try {
          const info = fs.fstatSync(file);
          const remaining = MAX_SKILL_BYTES - totalBytes;
          if (!info.isFile() || info.size > remaining) throw new Error("Skill 文件合计超过 2 MiB");
          const data = Buffer.alloc(info.size + 1);
          const size = fs.readSync(file, data, 0, data.length, 0);
          if (size !== info.size) throw new Error(`Skill 文件正在变动，请重试：${relative}`);
          totalBytes += size;
          entries.push({
            type: "file",
            path: relative,
            data: data.subarray(0, size).toString("base64"),
            executable: Boolean(info.mode & 0o111),
          });
        } finally {
          fs.closeSync(file);
        }
      } else {
        throw new Error(`Skill 包含软链接或特殊文件：${relative}`);
      }
    }
  }

  walk("");
  const bundle = SkillBundleSchema.parse({ entries });
  return { bundle, fingerprint: validateBundle(bundle) };
}

export function listSkills(): SkillInventory {
  const roots: SkillInventory["roots"] = [];
  const skills: SkillInventory["skills"] = [];
  const disabled: NonNullable<SkillInventory["disabled"]> = [];
  for (const source of SkillLocationSchema.options) {
    const directory = root(source);
    const rootStatus: SkillInventory["roots"][number] = { source, path: directory };
    roots.push(rootStatus);
    try {
      if (source !== "shared") {
        const saved = disabledRoot(source);
        if (stat(saved)) {
          for (const entry of fs.readdirSync(saved, { withFileTypes: true })) {
            if ((entry.isDirectory() || entry.isSymbolicLink()) && SkillNameSchema.safeParse(entry.name).success) {
              const savedPath = path.join(saved, entry.name);
              // A parked relative link is restored under the original skills directory.
              const linkTarget = entry.isSymbolicLink()
                ? path.resolve(resolvedRoot(directory), fs.readlinkSync(savedPath)) : undefined;
              disabled.push({ name: entry.name, source, savedPath, linkTarget });
            }
          }
        }
      }
      for (const entry of fs.readdirSync(resolvedRoot(directory), { withFileTypes: true })) {
        if (!SkillNameSchema.safeParse(entry.name).success || (!entry.isDirectory() && !entry.isSymbolicLink())) {
          continue;
        }
        const item: SkillInventory["skills"][number] = { name: entry.name, source, linked: false };
        try {
          if (entry.isSymbolicLink()) {
            const file = skillPath(source, entry.name);
            item.linkTarget = path.resolve(path.dirname(file), fs.readlinkSync(file));
            item.linked = source !== "shared" && item.linkTarget === skillPath("shared", entry.name);
          }
          const manifest = path.join(directory, entry.name, "SKILL.md");
          item.installed = fs.statSync(manifest, { throwIfNoEntry: false })?.isFile() ?? false;
          if (!item.installed && !entry.isSymbolicLink()) continue;
          const directoryPath = resolveSource(source, entry.name);
          if (!item.installed) throw new Error("Skill 缺少 SKILL.md 文件");
          item.fingerprint = snapshot(directoryPath).fingerprint;
        } catch (error) {
          item.error = skillError(error);
        }
        skills.push(item);
      }
    } catch (error) {
      if (!missing(error)) rootStatus.error = skillError(error);
    }
  }
  return { roots, disabled, fileEditor: true, skills: skills.sort((a, b) => a.name.localeCompare(b.name)) };
}

export function exportSkill(input: RpcInput<typeof nodeSkillExportRpc>): SkillBundle {
  const current = snapshot(resolveSource(input.source, input.name));
  if (current.fingerprint !== input.fingerprint) {
    throw new Error("源 Skill 已变更，请刷新后重新选择");
  }
  return current.bundle;
}

function hasSameContent(file: string, hash: string): boolean {
  try {
    if (!stat(file)?.isDirectory()) return false;
    return snapshot(file).fingerprint === hash;
  } catch {
    return false;
  }
}

function stageBundle(directory: string, bundle: SkillBundle): void {
  for (const root of bundle.entries.filter((entry) => entry.type === "directory")) {
    fs.mkdirSync(path.join(directory, root.path), { recursive: true });
  }
  for (const entry of bundle.entries) {
    if (entry.type === "file") {
      fs.writeFileSync(path.join(directory, entry.path), Buffer.from(entry.data, "base64"), {
        flag: "wx",
        mode: entry.executable ? 0o755 : 0o644,
      });
    }
  }
}

export function applySkill(input: RpcInput<typeof nodeSkillApplyRpc>): SkillSyncResult {
  const { targets, overwrite } = input;
  const name = SkillNameSchema.parse(input.name);
  const bundle = SkillBundleSchema.parse(input.bundle);
  const hash = validateBundle(bundle);
  const shared = skillPath("shared", name);
  const destinations = new Map(targets.map((target) => [skillPath(target, name), target]));
  destinations.delete(shared);
  const paths = [shared, ...destinations.keys()];
  for (const file of paths) {
    if (paths.some((other) => file.startsWith(other + path.sep))) {
      throw new Error("共享库和目标客户端的 Skill 路径存在嵌套关系");
    }
  }
  const writeShared = !hasSameContent(shared, hash);
  const links = [...destinations].filter(([file]) => !managedLink(file, shared));
  if (!writeShared && links.length === 0) return { name, status: "unchanged", backups: [] };

  if (!overwrite) {
    const conflicts: string[] = [];
    if (writeShared && stat(shared)) conflicts.push("本机共享库");
    for (const [file, target] of links) {
      const info = stat(file);
      const saved = path.join(disabledRoot(target), name);
      if (!info && !stat(saved)) continue;
      let matches = false;
      try {
        matches = (!info || hasSameContent(resolveSource(target, name), hash)) &&
          (!stat(saved) || hasSameContent(savedSource(saved, file), hash));
      } catch {
        // Broken and external links have no comparable content.
      }
      if (!matches) conflicts.push(SKILL_CLIENTS[target].label);
    }
    if (conflicts.length) {
      return { name, status: "skipped", message: `已有同名目录或链接：${conflicts.join("、")}`, backups: [] };
    }
  }

  const backups: string[] = [];
  const undo: (() => void)[] = [];
  let staging: string | undefined;

  function backupExisting(file: string) {
    const parent = path.dirname(file);
    fs.mkdirSync(parent, { recursive: true });
    if (stat(file)) {
      const backupDir = path.join(path.dirname(parent), `.${path.basename(parent)}-mcp-center-backups`);
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      const folder = fs.mkdtempSync(path.join(backupDir, "backup-"));
      const backup = path.join(folder, name);
      // Relative symlinks are retained as-is in the backup so they can be moved back.
      fs.renameSync(file, backup);
      backups.push(backup);
      undo.push(() => fs.renameSync(backup, file));
    }
  }

  function replace(file: string, publish: () => void) {
    backupExisting(file);
    publish();
    undo.push(() => fs.rmSync(file, { recursive: true, force: true }));
  }

  try {
    if (writeShared) {
      const parent = path.dirname(shared);
      fs.mkdirSync(parent, { recursive: true });
      staging = fs.mkdtempSync(path.join(parent, ".sync-"));
      stageBundle(staging, bundle);
      const ready = staging;
      replace(shared, () => fs.renameSync(ready, shared));
      staging = undefined;
    }
    for (const [file, target] of links) {
      const saved = path.join(disabledRoot(target), name);
      if (stat(saved)) backupExisting(saved);
      replace(file, () => fs.symlinkSync(shared, file, process.platform === "win32" ? "junction" : "dir"));
    }
    return { name, status: "synced", backups };
  } catch (error) {
    const rollbackErrors: string[] = [];
    for (const rollback of undo.reverse()) {
      try {
        rollback();
      } catch (rollbackError) {
        rollbackErrors.push(skillError(rollbackError));
      }
    }
    return {
      name,
      status: "error",
      message: [skillError(error), ...rollbackErrors].join("；"),
      backups: backups.filter((backup) => Boolean(stat(backup))),
    };
  } finally {
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
  }
}

// All mutations in one node RPC are synchronous. Move existing entries intact so
// restoring a disabled client also restores its original files or relative link.
export function setSkillEnabled({ name, targets, enabled }: RpcInput<typeof nodeSkillToggleRpc>) {
  const shared = skillPath("shared", name);
  const moved: [string, string][] = [];
  const missingTargets: SkillClient[] = [];
  try {
    for (const target of new Set(targets)) {
      const file = skillPath(target, name);
      const saved = path.join(disabledRoot(target), name);
      const active = stat(file);
      const parked = stat(saved);
      if (enabled && active) {
        if (!fs.statSync(path.join(file, "SKILL.md"), { throwIfNoEntry: false })?.isFile()) {
          throw new Error(`该位置已有其他文件或失效的链接：${file}`);
        }
        continue;
      }
      if (!enabled && !active) continue;
      if (file === shared) throw new Error("此客户端目录与共享库相同，无法独立切换");
      if (enabled && !parked) {
        missingTargets.push(target);
        continue;
      }
      if (!enabled) {
        if (parked) throw new Error(`已有停用副本：${saved}`);
        if (!fs.statSync(path.join(file, "SKILL.md")).isFile()) throw new Error("目录缺少 SKILL.md");
        // Moving a directory that another client links to would break that client.
        for (const other of SkillClientSchema.options) {
          const peer = skillPath(other, name);
          if (peer !== file && stat(peer)?.isSymbolicLink() &&
              path.resolve(path.dirname(peer), fs.readlinkSync(peer)) === file) {
            throw new Error(`${SKILL_CLIENTS[other].label} 使用该目录，请先通过同机同步链接到共享库`);
          }
        }
      }
      const [from, to] = enabled ? [saved, file] : [file, saved];
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      moved.push([to, from]);
    }

    if (enabled) {
      for (const [restored] of moved) {
        if (!fs.statSync(path.join(restored, "SKILL.md"), { throwIfNoEntry: false })?.isFile()) {
          throw new Error(`无法恢复 Skill，请检查原软链接指向的目录：${restored}`);
        }
      }
    }

    if (missingTargets.length) {
      const catalog = listSkills();
      const candidates = catalog.skills.filter((item) => item.name === name && item.fingerprint);
      const source = candidates.find((item) => item.source === "shared") ?? candidates[0];
      if (source?.source !== "shared" && new Set(candidates.map((item) => item.fingerprint)).size > 1) {
        throw new Error("已有客户端的 Skill 内容不同，请在同步页选择来源");
      }
      let bundle: SkillBundle;
      if (source?.fingerprint) {
        bundle = exportSkill({ name, source: source.source, fingerprint: source.fingerprint });
        if (source.source !== "shared") missingTargets.push(source.source);
      } else {
        let baseline: ReturnType<typeof snapshot> | undefined;
        for (const item of catalog.disabled ?? []) {
          if (item.name !== name) continue;
          const saved = path.join(disabledRoot(item.source), name);
          const copy = snapshot(savedSource(saved, skillPath(item.source, name)));
          if (baseline && baseline.fingerprint !== copy.fingerprint) {
            throw new Error("停用的副本内容不同，请先恢复要使用的客户端");
          }
          baseline = copy;
        }
        if (!baseline) throw new Error("没有可启用的 Skill 副本");
        bundle = baseline.bundle;
      }
      const result = applySkill({ name, bundle, targets: missingTargets, overwrite: false });
      if (result.status === "error" || result.status === "skipped") throw new Error(result.message);
    }
  } catch (error) {
    for (const [from, to] of moved.reverse()) fs.renameSync(from, to);
    throw error;
  }
  return { ok: true as const };
}
