import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { fleetSkillBrowse, fleetSkillSave } from "../shared/skill-files";
import { SKILL_CLIENTS, type SkillLocation } from "../shared/skills";
import { Button, Chip, FieldLabel, MONO_FONT, Notice } from "./kit";

export interface SkillFileCopy {
  source: SkillLocation;
  disabled: boolean;
}

export function SkillFiles({ theme, compact, hostId, hostLabel, name, copies, onClose }: {
  theme: PluginTheme;
  compact: boolean;
  hostId: string;
  hostLabel: string;
  name: string;
  copies: SkillFileCopy[];
  onClose(): void;
}) {
  const [copyIndex, setCopyIndex] = useState(0);
  const [path, setPath] = useState("");
  const [draft, setDraft] = useState<{ text: string; revision: string } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [saved, setSaved] = useState(false);
  const browse = useRpc(fleetSkillBrowse);
  const save = useRpc(fleetSkillSave);
  const cache = useQueryClient();
  const copy = copies[copyIndex];
  const input = { hostId, name, ...copy, path };
  const query = useQuery({
    queryKey: ["skill-files", input], queryFn: () => browse(input),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const mutation = useMutation({
    mutationFn: save,
    onSuccess: async () => {
      await query.refetch();
      setDraft(null);
      setSaved(true);
      setConfirmClose(false);
      void cache.invalidateQueries({ queryKey: ["mcp-center", "skills", hostId] });
    },
  });
  const locked = !!draft || mutation.isPending;
  function navigate(next: string) {
    setPath(next);
    setSaved(false);
    mutation.reset();
  }
  function close() {
    if (mutation.isPending) return;
    if (draft) setConfirmClose(true);
    else onClose();
  }
  const file = query.data;
  return (
    <Modal open title={`${name} · ${hostLabel}`} onOpenChange={(open) => { if (!open) close(); }}>
      <Modal.Content contentContainerStyle={{ padding: compact ? 12 : 20, gap: 12 }}>
        <FieldLabel theme={theme} label="Skill 副本" />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {copies.map((item, index) => {
            const label = item.source === "shared" ? "共享库" : SKILL_CLIENTS[item.source].label;
            return <Chip key={index} theme={theme} compact={compact}
              label={item.disabled ? `${label}（已停用）` : label} selected={index === copyIndex}
              disabled={locked} onPress={() => { setCopyIndex(index); navigate(""); }} />;
          })}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {path ? <Button theme={theme} compact={compact} label="上一级" icon="ArrowLeft" size="sm"
            disabled={locked} onPress={() => navigate(path.split("/").slice(0, -1).join("/"))} /> : null}
          <Text selectable style={{ flex: 1, color: theme.colors.foreground, fontFamily: MONO_FONT }}>
            {name}/{path}
          </Text>
        </View>
        {query.isLoading ? <Text style={{ color: theme.colors.foregroundMuted }}>读取中…</Text> : null}
        {query.error ? <Notice theme={theme} tone="danger" title="读取失败" message={query.error.message}>
          <Button theme={theme} compact={compact} label="重新读取" onPress={() => void query.refetch()} />
        </Notice> : null}
        {file?.kind === "directory" ? (
          <View style={{ gap: 4, alignItems: "flex-start" }}>
            {!file.entries.length ? <Text style={{ color: theme.colors.foregroundMuted }}>空目录</Text> : null}
            {file.entries.map((entry) => (
              <Button key={entry.name} theme={theme} compact={compact} variant="ghost"
                label={entry.name} icon={entry.kind === "directory" ? "Folder" : entry.kind === "other" ? "Link" : "FileText"}
                disabled={entry.kind === "other"} onPress={() => navigate(path ? path + "/" + entry.name : entry.name)} />
            ))}
          </View>
        ) : null}
        {file?.kind === "unavailable" ? <Notice theme={theme} tone="info" message={file.reason} /> : null}
        {file?.kind === "text" ? (
          <>
            <TextInput multiline value={draft?.text ?? file.text} editable={!mutation.isPending}
              accessibilityLabel={`编辑 ${path}`} autoCapitalize="none" autoCorrect={false}
              onChangeText={(text) => {
                setSaved(false);
                setDraft(text === file.text ? null : { text, revision: draft?.revision ?? file.revision });
              }}
              style={{ fontFamily: MONO_FONT, color: theme.colors.foreground, fontSize: 13, minHeight: 220,
                maxHeight: compact ? 320 : 480, padding: 10, borderWidth: 1, borderRadius: 8,
                borderColor: theme.colors.border, backgroundColor: theme.colors.surface0, textAlignVertical: "top" }} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Button theme={theme} compact={compact} variant="primary" label="保存" icon="Save"
                disabled={!draft} loading={mutation.isPending}
                onPress={() => { if (draft) mutation.mutate({ ...input, ...draft }); }} />
              {draft ? <Button theme={theme} compact={compact} label="放弃修改并重读" disabled={mutation.isPending}
                onPress={() => { setDraft(null); setConfirmClose(false); mutation.reset(); void query.refetch(); }} /> : null}
              {saved ? <Text style={{ color: theme.colors.statusSuccess }}>已保存</Text> : null}
            </View>
          </>
        ) : null}
        {mutation.error ? <Notice theme={theme} tone="danger" title="保存失败" message={mutation.error.message} /> : null}
        {confirmClose && draft ? <Notice theme={theme} tone="warning" title="有未保存的修改">
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button theme={theme} compact={compact} label="继续编辑" onPress={() => setConfirmClose(false)} />
            <Button theme={theme} compact={compact} label="放弃并关闭" disabled={mutation.isPending} onPress={onClose} />
          </View>
        </Notice> : null}
      </Modal.Content>
    </Modal>
  );
}
