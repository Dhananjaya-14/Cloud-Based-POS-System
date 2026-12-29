// Cash drawer agent: runs on the cashier PC. Copy this folder there and run
//   node --env-file=drawer.env agent.mjs
// (Node.js 20.6 or newer, nothing to install.)
import { openCashDrawer } from "./printer.mjs";

const { SERVER_URL, DRAWER_KEY, CASH_DRAWER_HOST, CASH_DRAWER_PRINTER } = process.env;
if (!SERVER_URL || !DRAWER_KEY || !(CASH_DRAWER_HOST || CASH_DRAWER_PRINTER)) {
  console.error("Set SERVER_URL, DRAWER_KEY and CASH_DRAWER_PRINTER (or CASH_DRAWER_HOST) in drawer.env");
  process.exit(1);
}

// `node --env-file=drawer.env agent.mjs --test` opens the drawer once
if (process.argv.includes("--test")) {
  console.log(await openCashDrawer());
  process.exit(0);
}

const url = `${SERVER_URL.replace(/\/+$/, "")}/api/drawer/events`;
const RETRY_MS = 3000;
const SILENCE_MS = 60000; // the server pings every 25s

async function listen() {
  const abort = new AbortController();
  let watchdog;
  const alive = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => abort.abort(), SILENCE_MS);
  };

  try {
    alive();
    const res = await fetch(url, { headers: { "x-drawer-key": DRAWER_KEY }, signal: abort.signal });
    if (!res.ok) throw new Error(`server answered ${res.status}`);
    console.log("✓ Connected. Waiting for cash payments...");

    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of res.body) {
      alive();
      buffer += decoder.decode(chunk, { stream: true });
      const messages = buffer.split("\n\n");
      buffer = messages.pop();
      for (const message of messages) {
        if (message.startsWith("event: open")) {
          console.log(`${new Date().toLocaleTimeString()} drawer: ${await openCashDrawer()}`);
        }
      }
    }
    throw new Error("connection closed");
  } finally {
    clearTimeout(watchdog);
  }
}

for (;;) {
  await listen().catch((err) => console.error(`✗ ${err.message}. Retrying...`));
  await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
}
