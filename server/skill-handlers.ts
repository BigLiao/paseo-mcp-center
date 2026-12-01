import type { PaseoApi } from "@getpaseo/client";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import {
  nodeSkillApplyRpc,
  nodeSkillToggleRpc,
  type fleetSkillToggleRpc,
  nodeSkillExportRpc,
  nodeSkillInventoryRpc,
  type fleetSkillInventoryRpc,
  type fleetSkillSyncRpc,
} from "../shared/skills";
import { getSelfHostId, invokeRemoteNodeRpc } from "./relay";
import { applySkill, exportSkill, listSkills, setSkillEnabled, skillError } from "./skills";

export async function handleFleetSkillInventory(
  { hostId }: RpcInput<typeof fleetSkillInventoryRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof fleetSkillInventoryRpc>> {
  const self = await getSelfHostId(paseo);
  if (hostId === self.hostId) return listSkills();
  try {
    return await invokeRemoteNodeRpc(hostId, nodeSkillInventoryRpc, {});
  } catch (error) {
    const reason = skillError(error);
    if (/does not contribute RPC|unknown (?:plugin )?(?:rpc|method)|(?:rpc|method).+(?:not registered|not found)|no (?:rpc )?handler/i.test(reason)) {
      throw new Error("请在该主机上安装并启用支持 Skills 的 MCP Center 版本。");
    }
    throw error;
  }
}

export async function handleFleetSkillSync(
  { fromHostId, toHostId, items, targets, overwrite }: RpcInput<typeof fleetSkillSyncRpc>,
  paseo: PaseoApi,
): Promise<RpcOutput<typeof fleetSkillSyncRpc>> {
  const self = await getSelfHostId(paseo);
  const fromSelf = fromHostId === self.hostId;
  const toSelf = toHostId === self.hostId;
  const results: RpcOutput<typeof fleetSkillSyncRpc>["results"] = [];

  for (const item of items) {
    try {
      const bundle = fromSelf
        ? exportSkill(item)
        : await invokeRemoteNodeRpc(fromHostId, nodeSkillExportRpc, item);
      const linkTargets = new Set(targets);
      if (fromHostId === toHostId && item.source !== "shared") linkTargets.add(item.source);
      const input = { name: item.name, bundle, targets: [...linkTargets], overwrite };
      results.push(toSelf
        ? applySkill(input)
        : await invokeRemoteNodeRpc(toHostId, nodeSkillApplyRpc, input));
    } catch (error) {
      results.push({ name: item.name, status: "error", message: skillError(error), backups: [] });
    }
  }

  return { results };
}

export async function handleFleetSkillToggle(
  { hostId, ...input }: RpcInput<typeof fleetSkillToggleRpc>,
  paseo: PaseoApi,
) {
  if (hostId === (await getSelfHostId(paseo)).hostId) return setSkillEnabled(input);
  return invokeRemoteNodeRpc(hostId, nodeSkillToggleRpc, input);
}
