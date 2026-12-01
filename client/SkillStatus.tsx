import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import {
  fleetSkillToggleRpc, SKILL_CLIENTS, SkillClientSchema, type SkillClient, type SkillInventory,
} from "../shared/skills";
import { Badge, Card, Chip, ClientStatePill, FieldLabel, LinkButton, Notice } from "./kit";

import { SkillFiles, type SkillFileCopy } from "./SkillFiles";

function pathInRoot(root: string | undefined, name: string) {
  if (!root) return undefined;
  const separator = root.startsWith("/") ? "/" : "\\";
  return root.endsWith(separator) ? root + name : root + separator + name;
}

export function SkillStatus({ theme, compact, hostId, hostLabel, inventory }: {
  theme: PluginTheme;
  compact: boolean;
  hostId: string;
  hostLabel: string;
  inventory: SkillInventory;
}) {
  const [openFiles, setOpenFiles] = useState<{name: string; copies: SkillFileCopy[]} | null>(null);
  const [detail, setDetail] = useState<{ name: string; client: SkillClient } | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<SkillClient | "all">("all");
  const toggle = useRpc(fleetSkillToggleRpc);
  const cache = useQueryClient();
  const mutation = useMutation({
    mutationFn: toggle,
    onSettled: () => cache.invalidateQueries({ queryKey: ["mcp-center", "skills", hostId] }),
  });
  const disabled = inventory.disabled ?? [];
  // Older hosts can show their inventory but do not have the toggle RPC.
  const readOnly = inventory.disabled === undefined;
  const copiesByName = new Map<string, Map<string, SkillInventory["skills"][number]>>();
  const disabledByName = new Map<string, Map<SkillClient, (typeof disabled)[number]>>();
  for (const item of inventory.skills) {
    const copies = copiesByName.get(item.name) ?? new Map();
    copies.set(item.source, item);
    copiesByName.set(item.name, copies);
  }
  for (const item of disabled) {
    const clients = disabledByName.get(item.name) ?? new Map();
    clients.set(item.source, item);
    disabledByName.set(item.name, clients);
  }
  const names = [...new Set([...copiesByName.keys(), ...disabledByName.keys()])]
    .filter((name) => filter === "all" || copiesByName.get(name)?.has(filter) || disabledByName.get(name)?.has(filter))
    .filter((name) => name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  const clients = SkillClientSchema.options;
  const roots = new Map(inventory.roots.map((root) => [root.source, root]));
  function change(name: string, targets: SkillClient[], enabled: boolean) {
    mutation.mutate({ hostId, name, targets, enabled });
  }
  return (
    <>
      <TextInput value={search} onChangeText={setSearch} placeholder="搜索 Skill 名称" accessibilityLabel="搜索 Skill" />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Chip theme={theme} compact={compact} label="全部" selected={filter === "all"} onPress={() => setFilter("all")} />
        {clients.map((client) => (
          <Chip key={client} theme={theme} compact={compact} label={SKILL_CLIENTS[client].label}
            selected={filter === client} onPress={() => setFilter(client)} />
        ))}
      </View>
      <FieldLabel theme={theme} label="客户端目录状态"
        hint="按用户级 Skill 目录统计。悬停或长按客户端可查看路径。" />
      {readOnly ? <Notice theme={theme} tone="info" message="更新此主机的 MCP Center 后即可切换启用状态。" /> : null}
      {inventory.roots.filter((root) => root.error).map((root) =>
        <Notice key={root.source} theme={theme} tone="warning" title={root.path} message={root.error} />
      )}
      {mutation.error ? <Notice theme={theme} tone="danger" title="切换失败" message={mutation.error.message} /> : null}
      {names.map((name) => {
        const copies = copiesByName.get(name);
        const parked = disabledByName.get(name);
        const entries = clients.map((client) => {
          const copy = copies?.get(client);
          const root = roots.get(client);
          const active = copy?.installed ?? Boolean(copy?.fingerprint);
          const state = active ? "on" : copy || !root || root.error ? "unknown" : parked?.has(client) ? "off" : "missing";
          const status = { on: "已启用", off: "已停用", missing: "未配置", unknown: "状态未知" }[state];
          const label = `${SKILL_CLIENTS[client].label} · ${status}${copy?.linked && active ? "（共享链接）" : ""}`;
          const saved = parked?.get(client);
          const installPath = pathInRoot(root?.path, name);
          const pathLabel = state === "off" ? "重新启用位置" : state === "missing" ? "启用后的位置" : "安装路径";
          const linkTarget = copy?.linkTarget ?? (copy?.linked ? pathInRoot(roots.get("shared")?.path, name) : undefined)
            ?? (state === "off" ? saved?.linkTarget : undefined);
          const details = [
            `${hostLabel} · ${label}`,
            installPath && `${pathLabel}：${installPath}`,
            saved?.savedPath && `停用副本：${saved.savedPath}`,
            linkTarget && `软链接指向：${linkTarget}`,
          ].filter(Boolean).join("\n");
          return { client, state, label, details } as const;
        });
        const on = entries.filter((entry) => entry.state === "on");
        const enable = entries.filter((entry) => entry.state === "off" || entry.state === "missing");
        const toggleDisabled = readOnly || mutation.isPending;
        return (
          <Card key={name} theme={theme} compact={compact}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text selectable style={{ flex: 1, fontSize: 15, fontWeight: "700", color: theme.colors.foreground }}>{name}</Text>
              {inventory.fileEditor ? <LinkButton theme={theme} label="打开文件" onPress={() => {
                const locations: SkillFileCopy[] = [
                  ...inventory.skills.filter((item) => item.name === name).map(({ source }) => ({ source, disabled: false })),
                  ...disabled.filter((item) => item.name === name).map(({ source }) => ({ source, disabled: true })),
                ];
                if (filter !== "all") locations.sort((a, b) => Number(b.source === filter) - Number(a.source === filter));
                setOpenFiles({ name, copies: locations });
              }} /> : null}
              <Badge theme={theme} tone={on.length ? "success" : "muted"} label={`已启用 ${on.length}/${clients.length}`} />
            </View>
            <FieldLabel theme={theme} label="客户端" trailing={
              <View style={{ flexDirection: "row", gap: 12 }}>
                {enable.length > 0 ? <LinkButton theme={theme} label="全部启用" disabled={toggleDisabled}
                  onPress={() => change(name, enable.map((entry) => entry.client), true)} /> : null}
                {on.length > 0 ? <LinkButton theme={theme} label="全部停用" disabled={toggleDisabled}
                  onPress={() => change(name, on.map((entry) => entry.client), false)} /> : null}
              </View>
            } />
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: compact ? 8 : 6 }}>
              {entries.map(({ client, state, label, details }) => {
                return (
                  <ClientStatePill key={client} theme={theme} compact={compact} state={state} label={label} tip={label} hoverText={details}
                    hint={details} onLongPress={() => setDetail({ name, client })}
                    disabled={toggleDisabled || state === "unknown"}
                    busy={mutation.isPending && mutation.variables?.name === name && mutation.variables.targets.includes(client)}
                    onPress={() => change(name, [client], state !== "on")} />
                );
              })}
            </View>
            {detail?.name === name ? <Notice theme={theme} tone="info"
              message={entries.find((entry) => entry.client === detail.client)?.details}>
              <LinkButton theme={theme} label="收起详情" onPress={() => setDetail(null)} />
            </Notice> : null}
          </Card>
        );
      })}
      {openFiles ? <SkillFiles {...openFiles} theme={theme} compact={compact} hostId={hostId}
        hostLabel={hostLabel} onClose={() => setOpenFiles(null)} /> : null}
      {!inventory.fileEditor && !readOnly ? <Notice theme={theme} tone="info" message="更新此主机的 MCP Center 后可以浏览和编辑 Skill 文件。" /> : null}
      {!names.length ? <Notice theme={theme} tone="info" message={search || filter !== "all" ? "没有匹配的 Skill。" : "该机器暂无 Skills。"} /> : null}
    </>
  );
}
