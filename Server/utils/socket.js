// Server/utils/socket.js
import { verifyAccessToken } from "./tokenService.js";
import { Server } from "socket.io";
import { ROLES } from "../middleware/authMiddleware.js";
import { corsOrigin, corsOriginsLabel } from "./corsOrigins.js";
import pool from "../config/database.js";
import { assertBranchAccess, assertCompanyAccess, assertOrderAccess } from "./scope.js";

import { parseId } from "./ids.js";
let io;

const BRANCH_UPDATE_ROOM = "branch-updates";
const KITCHEN_UPDATE_ROOM = "kitchen-updates";
export const ADMIN_PAYMENT_ROOM = "admin-payments";
export const ADMIN_SUPPLIER_PAYMENT_ROOM = "admin-supplier-payments";
export const ADMIN_PURCHASE_ORDER_ROOM = "admin-purchase-orders";

// Only Super Admins join this room. Everyone else receives events through the
// rooms of their own company / branch (see emitSocketEvent).
const SUPER_ADMIN_ROOM = "super-admins";
const getBranchScopeRoom = (branchId) => `tenant_branch_${branchId}`;

// Rooms that used to be shared by every company. An event sent to one of them
// is now delivered to the company and branch named in the event itself.
const SHARED_ROOMS = new Set([
  BRANCH_UPDATE_ROOM,
  KITCHEN_UPDATE_ROOM,
  "admin-payments",
  "admin-supplier-payments",
  "admin-purchase-orders",
]);

export const getCashierSocketRoom = (userId) => `cashier-updates:${userId}`;

// Socket event names
export const SOCKET_EVENTS = {
  NEW_PRODUCT_ADDED: "new_product_added",
  PRODUCT_UPDATED: "product_updated",
  PRODUCT_DELETED: "product_deleted",
  JOIN_BRANCH_ROOM: "join_branch_room",
  LEAVE_BRANCH_ROOM: "leave_branch_room",
  // User management events
  USER_CREATED: "user_created",
  USER_UPDATED: "user_updated",
  USER_DELETED: "user_deleted",
  JOIN_BRANCH_USER_ROOM: "join_branch_user_room",
  LEAVE_BRANCH_USER_ROOM: "leave_branch_user_room",
  // Inventory events
  INVENTORY_CREATED: "inventory:created",
  INVENTORY_UPDATED: "inventory:updated",
  INVENTORY_DELETED: "inventory:deleted",
  // Recipe events
  RECIPE_CREATED: "recipe:created",
  RECIPE_BULK_CREATED: "recipe:bulk_created",
  RECIPE_UPDATED: "recipe:updated",
  RECIPE_DELETED: "recipe:deleted",
  RECIPE_PRODUCT_CLEARED: "recipe:product_cleared",
  // Supplier events
  SUPPLIER_CREATED: "supplier:created",
  SUPPLIER_UPDATED: "supplier:updated",
  SUPPLIER_DELETED: "supplier:deleted",
  // Branch product events
  BRANCH_PRODUCT_ADDED: "branch_product_added",
  BRANCH_PRODUCT_UPDATED: "branch_product_updated",
  BRANCH_PRODUCT_DELETED: "branch_product_deleted",
  // PayHere payment events
  PAYHERE_PAYMENT_CONFIRMED: "payhere:payment_confirmed",
  // Company management events
  COMPANY_CREATED: "company:created",
  COMPANY_UPDATED: "company:updated",
  COMPANY_DELETED: "company:deleted",
  JOIN_COMPANY_ROOM: "join_company_room",
  LEAVE_COMPANY_ROOM: "leave_company_room",
  // Branch events
  BRANCH_CREATED: "branch:created",
  BRANCH_UPDATED: "branch:updated",
  BRANCH_DELETED: "branch:deleted",
  ACTIVITY_LOG_CHANGED: "activity_log:changed",
  // Table events
  TABLE_UPDATED: "table:updated",
};

function extractSocketToken(socket) {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === "string" && authToken.length > 0) {
    return authToken;
  }

  const headerToken = socket.handshake.headers?.authorization;
  if (typeof headerToken === "string" && headerToken.length > 0) {
    return headerToken.startsWith("Bearer ") ? headerToken.slice(7) : headerToken;
  }

  return null;
}

// Helper function to get branch user room name
export const getBranchUserRoom = (branchId) => `branch_users_${branchId}`;

// Helper function to get branch inventory room name
export const getBranchInventoryRoom = (branchId) => `branch_${branchId}`;

// Helper function to get company room name
export const getCompanyRoom = (companyId) => `company_${companyId}`;

// Helper function to emit company events
export const emitCompanyEvent = (eventName, companyData, companyId = null) => {
  if (!io) return false;
  
  if (companyId) {
    const room = getCompanyRoom(companyId);
    io.to(room).emit(eventName, companyData);
    console.log(`Emitted ${eventName} to company room ${room}`);
  } else {
    // No company given: Super Admins only (never every connected user)
    io.to(SUPER_ADMIN_ROOM).emit(eventName, companyData);
    console.log(`Emitted ${eventName} to Super Admins`);
  }
  
  return true;
};

// Helper function to emit branch product events
export const emitBranchProductEvent = (branchId, eventName, data) => {
  if (!io) return false;
  const room = getBranchInventoryRoom(branchId);
  io.to(room).emit(eventName, data);
  console.log(`Emitted ${eventName} to room ${room}`);
  return true;
};

// Helper function to emit user events to branch
export const emitUserEventToBranch = (branchId, eventName, userData) => {
  if (!io) return false;
  const room = getBranchUserRoom(branchId);
  io.to(room).emit(eventName, userData);
  console.log(`Emitted ${eventName} to room ${room}`);
  return true;
};

// Helper function to emit branch events
export const emitBranchEvent = (eventName, branchData, branchId = null) => {
  if (!io) return false;
  
  // Always emit to the branch-updates room for super admins
  io.to(BRANCH_UPDATE_ROOM).emit(eventName, branchData);
  console.log(`Emitted ${eventName} to BRANCH_UPDATE_ROOM`);
  
  // Also emit to company-specific room if branch has company ID
  if (branchData?.com_id) {
    const companyRoom = getCompanyRoom(branchData.com_id);
    io.to(companyRoom).emit(eventName, branchData);
    console.log(`Emitted ${eventName} to company room ${companyRoom}`);
  }
  
  return true;
};

/** Close every open socket of a user (after logout-all, password change, deactivation). */
export const disconnectUserSockets = (userId) => {
  if (!io || userId == null) return 0;
  let count = 0;
  for (const socket of io.sockets.sockets.values()) {
    if (parseId(socket.user?.u_id) === parseId(userId)) {
      socket.disconnect(true);
      count++;
    }
  }
  return count;
};

export const initializeSocket = (httpServer) => {
  if (io) {
    return io;
  }

  io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
      methods: ["GET", "POST"],
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);

      if (!token) {
        return next(new Error("Unauthorized socket connection."));
      }

      if (!process.env.JWT_SECRET) {
        return next(new Error("JWT_SECRET is not configured."));
      }

      socket.user = verifyAccessToken(token);

      // Sockets live for hours, so check the account is still active here.
      const { rows } = await pool.query('SELECT u_status FROM "User" WHERE u_id = $1', [
        socket.user.u_id,
      ]);
      if (!rows[0] || rows[0].u_status === false) {
        return next(new Error("Unauthorized socket connection."));
      }

      return next();
    } catch (error) {
      console.error("Socket auth error:", error.message);
      return next(new Error("Unauthorized socket connection."));
    }
  });

  // A socket is only authenticated at connect time. Drop it when its access
  // token expires; the client reconnects with its refreshed token, or fails
  // if the session was revoked in the meantime.
  io.on("connection", (socket) => {
    const expMs = Number(socket.user?.exp) * 1000;
    if (!Number.isFinite(expMs)) return;
    const delay = Math.min(Math.max(expMs - Date.now(), 0), 2 ** 31 - 1);
    const timer = setTimeout(() => socket.disconnect(true), delay);
    socket.on("disconnect", () => clearTimeout(timer));
  });

  console.log("✓ Socket.IO initialized with CORS origin:", corsOriginsLabel);

  io.on("connection", (socket) => {
    const roleId = Number(socket.user?.role_id);
    const branchId = socket.user?.b_id;
    const companyId = socket.user?.com_id;

    console.log(`Socket connected: ${socket.id}, Role: ${roleId}, Branch: ${branchId}, Company: ${companyId}`);

    // Rooms come from the login token only
    if (roleId === ROLES.SUPER_ADMIN) {
      socket.join(SUPER_ADMIN_ROOM);
      socket.join(BRANCH_UPDATE_ROOM);
    }
    if (branchId) socket.join(getBranchScopeRoom(branchId));

    if ([ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.BRANCH_ADMIN].includes(roleId)) {
      
      // For branch admins, join their specific branch user room
      if (roleId === ROLES.BRANCH_ADMIN && branchId) {
        const branchUserRoom = getBranchUserRoom(branchId);
        socket.join(branchUserRoom);
        console.log(`Branch admin ${socket.user?.u_id} joined user room: ${branchUserRoom}`);

        // Also auto-join inventory room for branch admins
        const branchRoom = getBranchInventoryRoom(branchId);
        socket.join(branchRoom);
        console.log(`Branch admin ${socket.user?.u_id} auto-joined inventory room: ${branchRoom}`);
      }
    }

    if (roleId === ROLES.CASHIER && socket.user?.u_id) {
      socket.join(getCashierSocketRoom(socket.user.u_id));
    }

    // Join company-specific room
    if (socket.user?.com_id) {
      const companyRoom = getCompanyRoom(socket.user.com_id);
      socket.join(companyRoom);
      console.log(`Socket ${socket.id} joined company room: ${companyRoom}`);
    }

    // Join requests are checked against the login: a user can only join the
    // rooms of their own company and branch. A refused join is ignored.
    const guarded = (check, action) => async (...args) => {
      try {
        const id = args[0];
        if (!id) return;
        await check({ user: socket.user }, id);
        action(id);
      } catch (err) {
        if (!err?.status) console.error("Socket join error:", err.message);
        // otherwise: not allowed, ignore
      }
    };

    // Listen for explicit join company room requests
    socket.on(SOCKET_EVENTS.JOIN_COMPANY_ROOM, guarded(
      async (req, companyId) => assertCompanyAccess(req, companyId),
      (companyId) => {
        const companyRoom = getCompanyRoom(companyId);
        socket.join(companyRoom);
        socket.emit("company_room_joined", { companyId, room: companyRoom });
      },
    ));

    // Listen for leaving company room
    socket.on(SOCKET_EVENTS.LEAVE_COMPANY_ROOM, (companyId) => {
      if (companyId) {
        const companyRoom = getCompanyRoom(companyId);
        socket.leave(companyRoom);
        socket.emit("company_room_left", { companyId, room: companyRoom });
      }
    });

    // Listen for joining branch-specific rooms for inventory
    socket.on(SOCKET_EVENTS.JOIN_BRANCH_ROOM, guarded(
      (req, branchId) => assertBranchAccess(req, branchId),
      (branchId) => {
        const branchRoom = getBranchInventoryRoom(branchId);
        socket.join(branchRoom);
        socket.emit("branch_room_joined", { branchId, room: branchRoom });
      },
    ));

    // Join branch user room (for real-time user updates)
    socket.on(SOCKET_EVENTS.JOIN_BRANCH_USER_ROOM, guarded(
      (req, branchId) => assertBranchAccess(req, branchId),
      (branchId) => socket.join(getBranchUserRoom(branchId)),
    ));

    // Leave branch-specific room
    socket.on(SOCKET_EVENTS.LEAVE_BRANCH_ROOM, (branchId) => {
      if (branchId) {
        const branchRoom = getBranchInventoryRoom(branchId);
        socket.leave(branchRoom);
        socket.emit("branch_room_left", { branchId, room: branchRoom });
      }
    });

    // Leave branch user room
    socket.on(SOCKET_EVENTS.LEAVE_BRANCH_USER_ROOM, (branchId) => {
      if (branchId) socket.leave(getBranchUserRoom(branchId));
    });

    // Order room (PayHere payment confirmation): only for orders of the user's branch
    socket.on("join_order_room", guarded(
      (req, orderId) => assertOrderAccess(req, orderId),
      (orderId) => socket.join(`order_${orderId}`),
    ));

    // Listen for leaving order room
    socket.on("leave_order_room", (orderId) => {
      if (orderId) socket.leave(`order_${orderId}`);
    });

    // The shared update room is for Super Admins only (they are put in it at
    // connect); others receive their own company's / branch's events anyway.
    socket.on("join_branch_updates", () => {
      if (roleId === ROLES.SUPER_ADMIN) {
        socket.emit("branch_updates_joined", { room: BRANCH_UPDATE_ROOM });
      }
    });

    socket.emit("socket:ready", {
      message: "WebSocket connection established",
      socketId: socket.id,
    });

    socket.on("socket:ping", (payload, acknowledgement) => {
      const response = {
        ok: true,
        timestamp: new Date().toISOString(),
        payload: payload ?? null,
      };

      if (typeof acknowledgement === "function") {
        acknowledgement(response);
        return;
      }

      socket.emit("socket:pong", response);
    });

    socket.on("disconnect", () => {
      console.log(`User disconnected: ${socket.id}`);
    });
  });

  return io;
};

export const getSocketIO = () => {
  if (!io) {
    throw new Error("Socket.IO has not been initialized yet.");
  }

  return io;
};

export const getIO = () => {
  if (!io) {
    throw new Error("Socket.io not initialized");
  }
  return io;
};

// Which branch / company an event is about, read from its payload
function eventScope(payload) {
  const p = payload || {};
  const nested = p.order || p.data || p.product || p.branch_product || {};
  return {
    branchId: p.b_id ?? p.B_id ?? p.branch_id ?? p.branchId ?? nested.b_id ?? nested.B_id ?? nested.branch_id ?? null,
    companyId: p.com_id ?? p.company_id ?? nested.com_id ?? nested.company_id ?? null,
  };
}

const branchCompanyCache = new Map();
async function companyOfBranch(branchId) {
  if (branchCompanyCache.has(String(branchId))) return branchCompanyCache.get(String(branchId));
  try {
    const { rows } = await pool.query('SELECT com_id FROM "Branch" WHERE "B_id" = $1', [branchId]);
    const comId = rows[0]?.com_id ?? null;
    if (comId != null) branchCompanyCache.set(String(branchId), comId);
    return comId;
  } catch {
    return null;
  }
}

// Delivers an event that used to go to every company to the Super Admins and
// to the company / branch the event belongs to.
async function emitToTenant(eventName, payload) {
  const { branchId, companyId: payloadCompanyId } = eventScope(payload);
  const rooms = [SUPER_ADMIN_ROOM];
  if (branchId != null) rooms.push(getBranchScopeRoom(branchId));
  const companyId = payloadCompanyId ?? (branchId != null ? await companyOfBranch(branchId) : null);
  if (companyId != null) rooms.push(getCompanyRoom(companyId));
  if (branchId == null && companyId == null) {
    console.warn(`Socket event ${eventName} has no branch or company; sent to Super Admins only`);
  }
  io.to(rooms).emit(eventName, payload);
}

export const emitSocketEvent = (eventName, payload, options = {}) => {
  if (!io) {
    console.warn(`Socket.io not initialized, cannot emit ${eventName}`);
    return false;
  }

  // Debug logging when not in production: event and room only, never the data
  if (process.env.NODE_ENV !== "production") {
    console.log(`Socket emit -> ${eventName}${options.room ? ` to room=${options.room}` : " to tenant"}`);
  }

  // No room, or a room shared by all companies: deliver by company / branch
  if (!options.room || SHARED_ROOMS.has(options.room)) {
    emitToTenant(eventName, payload).catch((err) => console.error("Socket emit error:", err.message));
    return true;
  }

  io.to(options.room).emit(eventName, payload);
  return true;
};

// Helper function to emit PayHere payment confirmed event
export const emitPayHerePaymentConfirmed = (orderId, paymentData) => {
  if (!io) {
    return false;
  }

  const orderRoom = `order_${orderId}`;
  io.to(orderRoom).emit(SOCKET_EVENTS.PAYHERE_PAYMENT_CONFIRMED, {
    orderId,
    ...paymentData,
    confirmedAt: new Date().toISOString(),
  });

  // Also emit to the branch room for broader notification
  const branchRoom = getBranchInventoryRoom(paymentData.branchId);
  if (branchRoom) {
    io.to(branchRoom).emit(SOCKET_EVENTS.PAYHERE_PAYMENT_CONFIRMED, {
      orderId,
      ...paymentData,
      confirmedAt: new Date().toISOString(),
    });
  }

  console.log(`Emitted PAYHERE_PAYMENT_CONFIRMED for order ${orderId}`);
  return true;
};

export const BRANCH_SOCKET_ROOM = BRANCH_UPDATE_ROOM;
export const KITCHEN_SOCKET_ROOM = KITCHEN_UPDATE_ROOM;

export default {
  initializeSocket,
  getSocketIO,
  getIO,
  emitSocketEvent,
  emitPayHerePaymentConfirmed,
  getCashierSocketRoom,
  getBranchUserRoom,
  getBranchInventoryRoom,
  getCompanyRoom,
  emitCompanyEvent,
  emitBranchProductEvent,
  emitUserEventToBranch,
  emitBranchEvent,
  SOCKET_EVENTS,
  BRANCH_SOCKET_ROOM,
  KITCHEN_SOCKET_ROOM,
};
