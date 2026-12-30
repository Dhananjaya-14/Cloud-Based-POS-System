// Sends the ESC/POS "kick" pulse to the receipt printer that the cash drawer is
// plugged into (RJ11 port). Used by the drawer agent on the cashier PC, and by
// the server when the printer is attached to the server itself.
//
//   CASH_DRAWER_HOST=192.168.1.50     network printer (CASH_DRAWER_PORT, default 9100)
//   CASH_DRAWER_PRINTER=EPSON_TM_T82  printer installed on this machine
//                                     (macOS/Linux: name from `lpstat -p`,
//                                      Windows: the printer's share name)
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { writeFile, unlink } from "node:fs/promises";

// ESC p m t1 t2 — pulse on drawer pin 2 (50ms on, 500ms off)
const KICK = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);
const TIMEOUT_MS = 3000;

function sendToNetworkPrinter(host, port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error("Printer connection timed out")));
    socket.once("error", reject);
    socket.once("connect", () => socket.end(KICK, resolve));
  });
}

function run(command, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { timeout: TIMEOUT_MS }, (err) =>
      err ? reject(err) : resolve(),
    );
    child.stdin.on("error", () => {}); // the exit error above is the useful one
    child.stdin.end(input);
  });
}

async function sendToLocalPrinter(printer) {
  if (process.platform !== "win32") {
    return run("lp", ["-d", printer, "-o", "raw"], KICK);
  }
  const file = path.join(os.tmpdir(), `drawer-${process.pid}-${Date.now()}.bin`);
  await writeFile(file, KICK);
  try {
    await run("cmd", ["/c", "copy", "/b", file, `\\\\localhost\\${printer}`]);
  } finally {
    await unlink(file).catch(() => {});
  }
}

/**
 * Never throws: a drawer problem must not fail a payment that is already saved.
 * Returns "opened", "failed" or "disabled".
 */
export async function openCashDrawer() {
  const { CASH_DRAWER_HOST, CASH_DRAWER_PORT, CASH_DRAWER_PRINTER } = process.env;
  try {
    if (CASH_DRAWER_HOST) {
      await sendToNetworkPrinter(CASH_DRAWER_HOST, Number(CASH_DRAWER_PORT) || 9100);
    } else if (CASH_DRAWER_PRINTER) {
      await sendToLocalPrinter(CASH_DRAWER_PRINTER);
    } else {
      return "disabled";
    }
    return "opened";
  } catch (err) {
    console.error(`✗ Cash drawer did not open: ${err.message}`);
    return "failed";
  }
}
