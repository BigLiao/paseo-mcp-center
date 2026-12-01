import type { PluginClientContext, PluginScreenProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { View } from "react-native";
import { Segmented } from "./client/kit";
import { McpCenterScreen } from "./client/McpCenterScreen";
import { SkillCenter } from "./client/SkillCenter";

function CenterScreen(props: PluginScreenProps) {
  const { theme, layout } = props;
  const [tab, setTab] = useState<"mcp" | "skills">("mcp");
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{
        width: "100%", maxWidth: 960, alignSelf: "center",
        paddingHorizontal: layout.compact ? 12 : 20, paddingTop: 10,
      }}>
        <Segmented
          theme={theme}
          compact={layout.compact}
          value={tab}
          onChange={setTab}
          grow={layout.compact}
          options={[
            { value: "mcp", label: "MCP", icon: "Cable" },
            { value: "skills", label: "Skills", icon: "BookOpen" },
          ]}
        />
      </View>
      {tab === "mcp" ? <McpCenterScreen {...props} /> : <SkillCenter {...props} />}
    </View>
  );
}

function McpCenterSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Cable"
      label="MCP Center"
      active={currentScreen?.screenId === "mcp-center"}
      onPress={() => openScreen({ screenId: "mcp-center" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "mcp-center",
    title: "MCP Center",
    Component: CenterScreen,
  });
  client.addSidebarHeaderItem({
    id: "mcp-center",
    title: "MCP Center",
    Component: McpCenterSidebarItem,
  });
  client.addCommandCenterItem({
    id: "open-mcp-center",
    title: "打开 MCP Center",
    icon: "Cable",
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: "mcp-center" });
    },
  });
  return () => {};
}
