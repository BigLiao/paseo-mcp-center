import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { fleetOverviewRpc } from "../shared/contracts";
import {
  fleetSkillInventoryRpc,
  fleetSkillSyncRpc,
  SKILL_CLIENTS,
  SkillClientSchema,
  type SkillClient,
  type SkillInventory,
  type SkillLocation,
} from "../shared/skills";
import { Badge, Button, Card, Checkbox, Chip, FieldLabel, HostChip, Notice, Segmented } from "./kit";

import { SkillStatus } from "./SkillStatus";

function locationLabel(location: SkillLocation) {
  return location === "shared" ? "本机共享库" : SKILL_CLIENTS[location].label;
}

const resultLabels = {
  synced: "已同步",
  unchanged: "已是最新",
  skipped: "已跳过",
  error: "失败",
} as const;

function potentialConflict(
  skill: Pick<SkillInventory["skills"][number], "name" | "fingerprint">,
  destination: SkillInventory | undefined,
  targets: Set<SkillLocation>,
) {
  return destination?.skills.some((existing) =>
    existing.name === skill.name &&
    targets.has(existing.source) &&
    (!existing.linked || existing.error) &&
    existing.fingerprint !== skill.fingerprint
  );
}

export function SkillCenter({ theme, layout }: PluginScreenProps) {
  const { compact } = layout;
  const { colors } = theme;
  const fetchOverview = useRpc(fleetOverviewRpc);
  const fetchInventory = useRpc(fleetSkillInventoryRpc);
  const syncSkills = useRpc(fleetSkillSyncRpc);
  const queryClient = useQueryClient();
  const overview = useQuery({
    queryKey: ["mcp-center", "fleet-overview"],
    queryFn: () => fetchOverview({}),
    staleTime: 15_000,
  });
  const self = overview.data?.selfHostId ?? "";
  const nodes = overview.data?.nodes ?? [];

  const [mode, setMode] = useState<"manage" | "sync">("manage");
  const syncing = mode === "sync";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sourceChoice, setSourceChoice] = useState<SkillLocation>();
  const [search, setSearch] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [targets, setTargets] = useState<SkillClient[]>([]);
  const [conflictMode, setConflictMode] = useState<"skip" | "overwrite">("skip");
  const fromHostId = from || self;
  const toHostId = to || self;
  const sameHost = fromHostId === toHostId;

  const inventoryOptions = (hostId: string) => ({
    queryKey: ["mcp-center", "skills", hostId],
    queryFn: () => fetchInventory({ hostId }),
    enabled: nodes.some((node) => node.hostId === hostId && node.status === "online"),
    staleTime: 15_000,
    retry: false,
  });
  const sourceQuery = useQuery(inventoryOptions(fromHostId));
  const targetOptions = inventoryOptions(toHostId);
  const targetQuery = useQuery({ ...targetOptions, enabled: syncing && !sameHost && targetOptions.enabled });
  const sourceInventory = sourceQuery.data;
  const targetInventory = sameHost ? sourceInventory : targetQuery.data;
  const sources = sourceInventory?.roots.filter((root) =>
    root.error || sourceInventory.skills.some((skill) => skill.source === root.source)
  ) ?? [];
  const source = sourceChoice ?? sources.find((root) => !root.error)?.source;
  const skills = sourceInventory?.skills.filter((skill) => skill.source === source) ?? [];
  const filtered = skills.filter((skill) => skill.name.toLowerCase().includes(search.trim().toLowerCase()));
  const selectedTargets = new Set<SkillLocation>(["shared", ...targets]);
  if (sameHost && source) selectedTargets.add(source);
  const selected = skills.flatMap(({ name, source, fingerprint }) =>
    fingerprint && names.includes(name) ? [{ name, source, fingerprint }] : []
  );
  const selectedConflicts = selected.filter((skill) => potentialConflict(skill, targetInventory, selectedTargets));
  const sourceError = sources.find((root) => root.source === source)?.error;
  const targetRoots = targetInventory?.roots.filter((root) => root.source !== "shared") ?? [];
  const synced = useMutation({
    mutationFn: syncSkills,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["mcp-center", "skills"] }),
  });
  const busy = synced.isPending;
  const sourceHost = nodes.find((node) => node.hostId === fromHostId);
  const targetHost = nodes.find((node) => node.hostId === toHostId);
  const syncReady = sourceHost?.status === "online" && targetHost?.status === "online" &&
    !sourceQuery.error && (sameHost || !targetQuery.error) && Boolean(targetInventory);

  function changeSource(hostId: string) {
    setFrom(hostId);
    setSourceChoice(undefined);
    setNames([]);
    setSearch("");
    setConflictMode("skip");
    synced.reset();
  }

  function changeTarget(hostId: string) {
    setTo(hostId);
    setTargets([]);
    setConflictMode("skip");
    synced.reset();
  }

  function refresh() {
    void overview.refetch();
    void queryClient.invalidateQueries({ queryKey: ["mcp-center", "skills"] });
  }

  function hostPicker(label: string, active: string, select: (hostId: string) => void) {
    return (
      <View style={{ gap: 6 }}>
        <FieldLabel theme={theme} label={label} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {nodes.map((node) => (
            <HostChip
              key={node.hostId}
              theme={theme}
              compact={compact}
              node={node}
              selected={node.hostId === active}
              disabled={busy}
              onPress={() => select(node.hostId)}
            />
          ))}
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{
        width: "100%", maxWidth: 960, alignSelf: "center", padding: compact ? 12 : 20, gap: 12,
      }}
      keyboardShouldPersistTaps="handled"
    >
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, maxWidth: 360 }}>
          <Segmented theme={theme} compact={compact} value={mode} onChange={setMode} options={[
            { value: "manage", label: "单机管理", icon: "Server" },
            { value: "sync", label: "跨机同步", icon: "ArrowRightLeft" },
          ]} />
        </View>
        <Button
          theme={theme}
          compact={compact}
          size="sm"
          icon="RefreshCw"
          label="刷新"
          disabled={busy}
          loading={overview.isFetching || sourceQuery.isFetching || targetQuery.isFetching}
          onPress={refresh}
        />
      </View>
      {overview.isLoading || sourceQuery.isLoading || targetQuery.isLoading ? <Loading /> : null}
      {overview.error ? (
        <Notice theme={theme} tone="danger" title="无法加载主机" message={overview.error.message} />
      ) : null}
      {nodes.length ? (
        <Card theme={theme} compact={compact}>
          {hostPicker(syncing ? "源机器" : "当前机器", fromHostId, changeSource)}
          {syncing ? hostPicker("目标机器", toHostId, changeTarget) : null}
          {syncing ? <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
            {sameHost
              ? "源客户端和所选客户端都会通过软链接使用本机共享库中的同一份 Skill。"
              : "经 Paseo Relay 复制到目标机器的共享库，再为选中的客户端建立软链接。"}
          </Text> : null}
        </Card>
      ) : null}
      {[sourceHost, !syncing || sameHost ? undefined : targetHost].map((host) =>
        host && host.status !== "online" ? (
          <Notice key={host.hostId} theme={theme} tone="warning" title={host.label} message={host.error} />
        ) : null
      )}
      {sourceQuery.error ? (
        <Notice theme={theme} tone="danger" title="无法读取源机器的 Skills" message={sourceQuery.error.message} />
      ) : null}
      {syncing && targetQuery.error && !sameHost ? (
        <Notice theme={theme} tone="danger" title="无法读取目标机器的 Skills" message={targetQuery.error.message} />
      ) : null}

      {!syncing && sourceInventory && !sourceQuery.error && sourceHost?.status === "online" ? (
        <SkillStatus key={fromHostId} theme={theme} compact={compact} hostId={fromHostId} hostLabel={sourceHost.label} inventory={sourceInventory} />
      ) : null}
      {syncing && sourceInventory ? (
        <Card theme={theme} compact={compact}>
          <FieldLabel theme={theme} label="Skill 来源" />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {sources.map((root) => (
              <Chip
                key={root.source}
                theme={theme}
                compact={compact}
                label={locationLabel(root.source)}
                selected={source === root.source}
                tone={root.error ? "danger" : undefined}
                disabled={busy}
                onPress={() => {
                  setSourceChoice(root.source);
                  setNames([]);
                  synced.reset();
                }}
              />
            ))}
          </View>
          {sourceError ? <Notice theme={theme} tone="danger" message={sourceError} /> : null}
          {skills.length ? (
            <TextInput value={search} onChangeText={setSearch} placeholder="搜索 Skill" />
          ) : null}
          <FieldLabel theme={theme} label={`选择 Skills（已选 ${selected.length}）`} />
          {filtered.map((skill) => {
            const picked = names.includes(skill.name);
            const conflict = potentialConflict(skill, targetInventory, selectedTargets);
            const disabled = busy || !skill.fingerprint || (!picked && selected.length >= 100);
            return (
              <Pressable
                key={skill.name}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: picked, disabled }}
                disabled={disabled}
                onPress={() => {
                  setSourceChoice(skill.source);
                  setNames((current) => picked
                    ? current.filter((name) => name !== skill.name)
                    : [...current, skill.name]);
                }}
                style={{
                  flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 7,
                  borderTopWidth: 1, borderColor: colors.border,
                }}
              >
                <Checkbox theme={theme} checked={picked} />
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ color: colors.foreground, fontWeight: "600" }}>{skill.name}</Text>
                  {skill.error ? (
                    <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{skill.error}</Text>
                  ) : null}
                </View>
                {skill.linked ? <Badge theme={theme} label="已链接" /> : null}
                {conflict ? <Badge theme={theme} label="目标有差异" tone="warning" /> : null}
              </Pressable>
            );
          })}
          {filtered.length === 0 ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              {skills.length ? "没有符合搜索条件的 Skill。" : "此目录没有可列出的 Skill。"}
            </Text>
          ) : null}
        </Card>
      ) : null}

      {syncing && targetInventory ? (
        <Card theme={theme} compact={compact}>
          <FieldLabel theme={theme} label="链接到目标客户端" />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {targetRoots.map((root) => {
              const target = SkillClientSchema.parse(root.source);
              const isSource = sameHost && target === source;
              const selected = isSource || targets.includes(target);
              return (
                <Chip
                  key={target}
                  theme={theme}
                  compact={compact}
                  label={locationLabel(target)}
                  icon={selected ? "Check" : "Plus"}
                  selected={selected}
                  disabled={busy || isSource || !!root.error}
                  onPress={() => setTargets((current) => selected
                    ? current.filter((item) => item !== target)
                    : [...current, target])}
                />
              );
            })}
          </View>
          <FieldLabel theme={theme} label="同名冲突" />
          <Segmented
            theme={theme}
            compact={compact}
            value={conflictMode}
            onChange={(mode) => { if (!busy) setConflictMode(mode); }}
            options={[
              { value: "skip", label: "跳过" },
              { value: "overwrite", label: "覆盖并备份" },
            ]}
          />
          {selectedConflicts.length > 0 ? (
            <Notice
              theme={theme}
              tone="warning"
              message={conflictMode === "overwrite"
                ? `已选 ${selectedConflicts.length} 个 Skill 的目标内容有差异。覆盖共享库时，目标机器上已有的软链接也会读到新内容。`
                : `已选 ${selectedConflicts.length} 个 Skill 的目标内容有差异，默认跳过。`}
            />
          ) : null}
          <Button
            theme={theme}
            compact={compact}
            variant="primary"
            icon={sameHost ? "Link" : "ArrowRightLeft"}
            label={sameHost ? "建立本机软链接" : "同步到目标机器"}
            loading={busy}
            disabled={!syncReady || selected.length === 0 || targets.length === 0}
            onPress={() => synced.mutate({
              fromHostId, toHostId, items: selected, targets, overwrite: conflictMode === "overwrite",
            })}
          />
        </Card>
      ) : null}

      {syncing && synced.error ? (
        <Notice theme={theme} tone="danger" title="同步失败" message={synced.error.message} />
      ) : null}
      {syncing && synced.data ? (
        <Card theme={theme} compact={compact}>
          <FieldLabel theme={theme} label="同步结果" />
          {synced.data.results.map((result) => (
            <View key={result.name} style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ color: colors.foreground, flexShrink: 1 }}>{result.name}</Text>
                <Badge
                  theme={theme}
                  label={resultLabels[result.status]}
                  tone={result.status === "error" ? "danger" : result.status === "skipped" ? "warning" : "success"}
                />
              </View>
              {result.message ? (
                <Text selectable style={{ color: colors.foregroundMuted, fontSize: 12 }}>{result.message}</Text>
              ) : null}
              {result.backups.map((backup) => (
                <Text key={backup} selectable style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  备份 · {backup}
                </Text>
              ))}
            </View>
          ))}
        </Card>
      ) : null}
    </ScrollView>
  );
}
