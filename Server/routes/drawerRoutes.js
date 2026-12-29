// Drawer agents on cashier PCs hold this connection open (Server-Sent Events)
// and are told when to open the drawer. They authenticate with their own key,
// not a user login, and can only listen.
import express from "express";
import { addAgentConnection, isAgentKey } from "../utils/cashDrawer.js";

const router = express.Router();
const PING_MS = 25000; // keeps proxies from closing an idle connection

router.get("/events", (req, res) => {
  const key = req.get("x-drawer-key") || "";
  if (!isAgentKey(key)) return res.status(401).json({ message: "Unknown drawer key." });

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // nginx: do not hold events back
  });
  res.write(": connected\n\n");

  const remove = addAgentConnection(key, res);
  const ping = setInterval(() => res.write(": ping\n\n"), PING_MS);
  req.on("close", () => {
    clearInterval(ping);
    remove();
  });
});

export default router;
