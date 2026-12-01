import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { isUtf8 } from "node:buffer";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { nodeSkillBrowse, nodeSkillSave } from "../shared/skill-files";
import { MAX_SKILL_BYTES, relativePath } from "../shared/skills";
import { skillDirectory } from "./skills";

function locate(input: RpcInput<typeof nodeSkillBrowse>) {
  const root = skillDirectory(input.source, input.name, input.disabled);
  const file = path.join(root, input.path);
  // The outer skill directory may legitimately link to the shared library.
  // Nested links are shown in listings, but cannot redirect a read or write.
  let current = root;
  if (input.path) {
    relativePath.parse(input.path);
    for (const part of input.path.split("/")) {
      current = path.join(current, part);
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error("无法在编辑器中打开嵌套软链接");
    }
  }
  return file;
}

function readText(file: string): Exclude<RpcOutput<typeof nodeSkillBrowse>, { kind: "directory" }> {
  if (!fs.lstatSync(file).isFile()) throw new Error("请选择普通文件");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile()) throw new Error("请选择普通文件");
    if (info.size > MAX_SKILL_BYTES) return { kind: "unavailable", reason: "该文件超过 2 MiB，无法在线编辑。" };
    const bytes = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const count = fs.readSync(fd, bytes, size, bytes.length - size, size);
      if (!count) break;
      size += count;
    }
    if (size !== info.size) throw new Error("文件在读取期间发生变化，请重新打开");
    const data = bytes.subarray(0, size);
    if (!isUtf8(data) || data.some((b) => b < 32 && ![9, 10, 12, 13].includes(b))) {
      return { kind: "unavailable", reason: "此文件为二进制文件或非 UTF-8 文本。" };
    }
    return { kind: "text", text: data.toString("utf8"), revision: digest(file, data) };
  } finally {
    fs.closeSync(fd);
  }
}

function digest(file: string, data: Buffer) {
  return createHash("sha256").update(file).update("\0").update(data).digest("hex");
}

export function browseSkill(input: RpcInput<typeof nodeSkillBrowse>): RpcOutput<typeof nodeSkillBrowse> {
  const file = locate(input);
  if (!fs.lstatSync(file).isDirectory()) return readText(file);
  const entries = fs.readdirSync(file, { withFileTypes: true })
    .filter((entry) => entry.name.toLowerCase() !== ".git")
    .map((entry) => {
      const supported = relativePath.safeParse(entry.name).success;
      const kind = !supported ? "other" : entry.isDirectory() ? "directory" : entry.isFile() ? "file" : "other";
      return { name: entry.name, kind } as const;
    });
  entries.sort((a, b) => Number(b.kind === "directory") - Number(a.kind === "directory") ||
    a.name.localeCompare(b.name));
  return { kind: "directory", entries };
}

export function saveSkillFile(input: RpcInput<typeof nodeSkillSave>) {
  const file = locate(input);
  const before = readText(file);
  if (before.kind !== "text") throw new Error(before.reason);
  if (input.revision !== before.revision) throw new Error("文件已被其他编辑修改。请保留草稿后重新读取文件。");
  let text = input.text;
  if (before.text.includes("\r\n") && !before.text.replace(/\r\n/g, "").includes("\n")) {
    text = text.replace(/\r?\n/g, "\r\n");
  }
  const data = Buffer.from(text);
  if (data.length > MAX_SKILL_BYTES || data.some((b) => b < 32 && ![9, 10, 12, 13].includes(b))) {
    throw new Error("仅可保存 2 MiB 以内的 UTF-8 文本");
  }
  if (before.text === text) return { revision: before.revision };
  const temp = path.join(path.dirname(file), `.skill-edit-${randomUUID()}`);
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, data);
      fs.fchmodSync(fd, fs.statSync(file).mode & 0o777);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return { revision: digest(file, data) };
}
