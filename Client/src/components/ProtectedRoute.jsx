import React from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getRoleHome } from "../utils/roleRoutes";

export default function ProtectedRoute({ children, allowedRoles = [], requiredFeature = null }) {
  const { user, token, features } = useAuth();
  const location = useLocation();

  // Not logged in → login, remembering where the user was going.
  // (An expired access token is fine here: the API layer refreshes it.)
  if (!user || !token) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  const roleId = Number(user.role_id);
  const home = getRoleHome(roleId) ?? "/";

  // Wrong role → the user's own home page (not the login form).
  if (allowedRoles.length && !allowedRoles.map(Number).includes(roleId)) {
    return <Navigate to={home} replace />;
  }

  // Feature locked by package → the user's own home page.
  if (requiredFeature && roleId !== 6) {
    if (!features || features[requiredFeature] !== true) {
      return <Navigate to={home} replace />;
    }
  }

  return children;
}
