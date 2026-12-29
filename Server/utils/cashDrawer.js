// Decides how to open the drawer after a cash payment:
//   1. the drawer agent on that cashier's PC, if DRAWER_AGENTS lists the cashier
//   2. otherwise a printer attached to the server (see drawer-agent/printer.mjs)
//
// DRAWER_AGENTS="<key>:<u_id>|<u_id>,<key>:<u_id>"
// Connections are held in memory, so this needs a single server instance.
import { openCashDrawer } from "../drawer-agent/printer.mjs";

const connections = new Map(); // key -> Set of open SSE responses

function agents() {
  return String(process.env.DRAWER_AGENTS || "")
    .split(",")
    .map((entry) => {
      const [key = "", users = ""] = entry.trim().split(":");
      return { key, userIds: users.split("|").map(Number) };
    })
    .filter((agent) => agent.key.length >= 16);
}

export const isAgentKey = (key) => agents().some((agent) => agent.key === key);

export function addAgentConnection(key, res) {
  if (!connections.has(key)) connections.set(key, new Set());
  connections.get(key).add(res);
  return () => connections.get(key)?.delete(res);
}

/** Never throws. Returns "sent", "opened", "failed" or "disabled". */
export async function openDrawerFor(userId) {
  const mine = agents().filter((agent) => agent.userIds.includes(Number(userId)));
  if (mine.length === 0) return openCashDrawer();

  const targets = mine.flatMap((agent) => [...(connections.get(agent.key) ?? [])]);
  if (targets.length === 0) {
    console.error(`✗ Cash drawer: no drawer agent connected for user ${userId}`);
    return "failed";
  }
  for (const res of targets) res.write("event: open\ndata: {}\n\n");
  return "sent";
}
