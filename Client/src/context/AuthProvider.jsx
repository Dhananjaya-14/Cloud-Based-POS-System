import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  login as apiLogin,
  logout as apiLogout,
  logoutAllDevices as apiLogoutAll,
  getCurrentUser,
} from "../services/api";
import { getAccessToken, subscribe } from "../services/authSession";
import { disconnectSocket } from "../services/socket";
import { AuthContext } from "./AuthContext";
import i18n from "../i18n";

export function AuthProvider({ children }) {
  const navigate = useNavigate();
  const [user, setUser] = useState(() => getCurrentUser());
  const [token, setToken] = useState(() => getAccessToken());

  // Follow the session: token refreshes, changes from other tabs, expiry.
  useEffect(
    () =>
      subscribe((event) => {
        if (event.type === "updated") {
          setToken(event.accessToken);
          // Refresh returns the latest user (role, branch, features, language).
          if (event.user) {
            setUser(event.user);
            if (event.user.language_code && event.user.language_code !== i18n.language) {
              i18n.changeLanguage(event.user.language_code);
            }
          }
        } else if (event.type === "cleared") {
          setToken(null);
          setUser(null);
          disconnectSocket();
          if (event.reason !== "logout" && window.location.pathname !== "/login") {
            const { pathname, search, hash } = window.location;
            // Session ended here or in another tab: remember the page so the
            // user returns to it after logging in again.
            navigate("/login", { replace: true, state: { from: { pathname, search, hash } } });
          }
        }
      }),
    [navigate],
  );

  const login = useCallback(async (credentials) => {
    const data = await apiLogin(credentials); // stores the session itself
    if (!data?.accessToken && !data?.token) throw new Error("No token returned");
    return data;
  }, []);

  const endSession = useCallback(
    async (request) => {
      try {
        await request();
      } catch (error) {
        console.warn("Logout request failed; clearing the local session anyway:", error);
      } finally {
        disconnectSocket();
        navigate("/login");
      }
    },
    [navigate],
  );

  const logout = useCallback(() => endSession(apiLogout), [endSession]);
  const logoutAll = useCallback(() => endSession(apiLogoutAll), [endSession]);

  return (
    <AuthContext.Provider
      value={{ user, token, login, logout, logoutAll, features: user?.features ?? null }}
    >
      {children}
    </AuthContext.Provider>
  );
}
