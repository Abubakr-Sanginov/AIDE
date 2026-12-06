import { fs } from "@/api/fs";
import { joinPath } from "@/lib/fsUtils";
import { parseAgentFile, type AgentRole } from "@/lib/agentFiles";
import { useWorkspace } from "@/stores/workspace";

/** Roles of the open project: every `.aide/agents/<name>.md`. */
export async function loadAgents(): Promise<AgentRole[]> {
  const root = useWorkspace.getState().root;
  if (!root) return [];
  try {
    const dir = joinPath(joinPath(root, ".aide"), "agents");
    const out: AgentRole[] = [];
    for (const e of (await fs.listDir(dir)).slice(0, 30)) {
      if (e.is_dir || !/\.md$/i.test(e.name)) continue;
      const role = parseAgentFile(e.name.replace(/\.md$/i, ""), await fs.readFile(joinPath(dir, e.name)));
      if (role) out.push(role);
    }
    return out;
  } catch {
    return []; // no such folder
  }
}
