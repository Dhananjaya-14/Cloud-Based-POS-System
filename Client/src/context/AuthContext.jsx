import { createContext, useContext } from "react";

// The provider lives in ./AuthProvider.jsx (wired up in main.jsx).
export const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);
