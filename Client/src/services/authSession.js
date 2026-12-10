// Client/src/services/authSession.js
//
// Single source of truth for the client-side auth session.
//
// - Access token (short-lived JWT) lives in localStorage under "token" so the
//   existing code that reads it keeps working.
// - Refresh token lives ONLY in the httpOnly cookie set by the server
//   (path /api/auth). JavaScript never sees it; we just send credentials.
// - refreshAccessToken() is single-flight inside a tab and serialized across
//   tabs (Web Locks), because the server rotates refresh tokens and treats a
//   reused one as theft (it would revoke the whole session).
// - A timer refreshes the access token shortly before it expires.

import axios from "axios";

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5001/api";

const ACCESS_KEY = "token";
const USER_KEY = "user";
const LOCK_NAME = "pos-auth-refresh";
const REFRESH_BEFORE_EXPIRY_MS = 60 * 1000;
const EXPIRY_SKEW_MS = 10 * 1000;

// Bare client: no interceptors, so a failing refresh can never loop.
const refreshClient = axios.create({ baseURL: BASE_URL, withCredentials: true });

// ─────────────────────────────────────────────
// STORAGE
// ─────────────────────────────────────────────
export const getAccessToken = () => localStorage.getItem(ACCESS_KEY);

export const getStoredUser = () => {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    localStorage.removeItem(USER_KEY);
    return null;
  }
};

export const hasSession = () => Boolean(getAccessToken() && getStoredUser());

// ─────────────────────────────────────────────
// JWT HELPERS
// ─────────────────────────────────────────────
export function getTokenExpiry(token) {
  try {
    const part = token.split(".")[1];
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const { exp } = JSON.parse(json);
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export function isTokenExpiring(token, withinMs = EXPIRY_SKEW_MS) {
  if (!token) return true;
  const exp = getTokenExpiry(token);
  return exp != null && exp - Date.now() <= withinMs;
}

// ─────────────────────────────────────────────
// LISTENERS  (AuthProvider / socket subscribe here)
// event: { type: "updated", accessToken, user } | { type: "cleared", reason }
// ─────────────────────────────────────────────
const listeners = new Set();

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(event) {
  listeners.forEach((fn) => {
    try {
      fn(event);
    } catch (err) {
      console.error("[AUTH] session listener failed", err);
    }
  });
}

// ─────────────────────────────────────────────
// SESSION MUTATIONS
// ─────────────────────────────────────────────
export function setSession({ accessToken, user }) {
  if (!accessToken) throw new Error("setSession requires an access token");
  localStorage.setItem(ACCESS_KEY, accessToken);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  scheduleRefresh();
  emit({ type: "updated", accessToken, user: user ?? getStoredUser() });
}

export function clearSession(reason = "logout") {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(USER_KEY);
  clearTimeout(refreshTimer);
  refreshTimer = null;
  emit({ type: "cleared", reason });
}

// ─────────────────────────────────────────────
// REFRESH
// ─────────────────────────────────────────────
export class SessionExpiredError extends Error {
  constructor(message = "Your session has expired. Please log in again.") {
    super(message);
    this.name = "SessionExpiredError";
  }
}

let inflight = null;

/**
 * Get a fresh access token using the refresh cookie.
 * Resolves with the new access token.
 * Rejects with SessionExpiredError when the server refuses (session cleared),
 * or with the original error on network/server failures (session kept, so an
 * offline till is not logged out).
 */
export function refreshAccessToken() {
  if (!inflight) {
    inflight = runRefresh().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

async function runRefresh() {
  const tokenBefore = getAccessToken();

  const doRefresh = async () => {
    // Another tab may have refreshed while we waited for the lock.
    const current = getAccessToken();
    if (current && current !== tokenBefore && !isTokenExpiring(current)) {
      return current;
    }

    try {
      const { data } = await refreshClient.post("/auth/refresh");
      const accessToken = data?.accessToken || data?.token;
      if (!accessToken) throw new Error("Refresh response did not include an access token");
      setSession({ accessToken, user: data.user });
      return accessToken;
    } catch (err) {
      if (err.response?.status === 401) {
        const message = err.response.data?.message;
        clearSession("expired");
        throw new SessionExpiredError(message);
      }
      throw err;
    }
  };

  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(LOCK_NAME, doRefresh);
  }
  return doRefresh();
}

/** Return a usable access token, refreshing first if it is about to expire. */
export async function getValidAccessToken() {
  const token = getAccessToken();
  if (!token || !hasSession()) return token;
  if (!isTokenExpiring(token)) return token;
  try {
    return await refreshAccessToken();
  } catch (err) {
    if (err instanceof SessionExpiredError) throw err;
    return getAccessToken(); // network issue: try with what we have
  }
}

// ─────────────────────────────────────────────
// PROACTIVE REFRESH TIMER
// ─────────────────────────────────────────────
let refreshTimer = null;

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = null;

  const token = getAccessToken();
  if (!token || !hasSession()) return;
  const exp = getTokenExpiry(token);
  if (exp == null) return;

  // setTimeout overflows past ~24.8 days; long-lived tokens just re-check later.
  const delay = Math.min(Math.max(exp - Date.now() - REFRESH_BEFORE_EXPIRY_MS, 0), 2 ** 31 - 1);
  refreshTimer = setTimeout(() => {
    refreshAccessToken().catch((err) => {
      if (err instanceof SessionExpiredError) return;
      // Network error: retry in 30s rather than giving up.
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(scheduleRefresh, 30 * 1000);
    });
  }, delay);
}

/**
 * Send the user to the login page after the session ended.
 * When the React app is mounted, AuthProvider already navigates on the
 * "cleared" event (keeping the page to return to), so this is only a fallback.
 */
export function redirectToLogin() {
  if (typeof window === "undefined") return;
  if (listeners.size > 0) return;
  if (window.location.pathname !== "/login") {
    window.location.assign("/login");
  }
}

// ─────────────────────────────────────────────
// BOOTSTRAP (runs once on import)
// ─────────────────────────────────────────────
if (typeof window !== "undefined") {
  scheduleRefresh();

  // Timers are paused while a laptop sleeps; re-check when the tab comes back.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleRefresh();
  });

  // Keep tabs in sync: a login, refresh or logout in one tab applies to all.
  window.addEventListener("storage", (e) => {
    if (e.key !== ACCESS_KEY && e.key !== USER_KEY && e.key !== null) return;
    const token = getAccessToken();
    if (token) {
      scheduleRefresh();
      emit({ type: "updated", accessToken: token, user: getStoredUser() });
    } else {
      clearTimeout(refreshTimer);
      refreshTimer = null;
      emit({ type: "cleared", reason: "other-tab" });
    }
  });
}
