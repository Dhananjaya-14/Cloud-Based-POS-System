import { useTranslation } from "react-i18next";
import React, { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { User, Lock, Eye, EyeOff, Home, QrCode, ArrowRight } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { getStatsOverview } from "../services/api";
import { getRoleHome as getRoleRoute, isSafeRedirect } from "../utils/roleRoutes";

const formatCompactNumber = (num) => {
  const n = Number(num);
  if (!Number.isFinite(n)) return "--";
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return n.toLocaleString();
};

const Login = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { login, user, token } = useAuth();

  // Page the user was sent here from (e.g. their session expired on it)
  const fromLocation = location.state?.from;
  const returnTo = fromLocation
    ? `${fromLocation.pathname || ""}${fromLocation.search || ""}${fromLocation.hash || ""}`
    : null;
  const [showPassword, setShowPassword] = useState(false);
  const [u_email, setEmail] = useState(() => localStorage.getItem("remembered_email") || "");
  const [u_pw, setPw] = useState("");
  const [rememberMe, setRememberMe] = useState(() => localStorage.getItem("remember_me") === "true");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [systemStats, setSystemStats] = useState({
    branches: "--",
    orders: "--",
    uptime: "--",
  });

  useEffect(() => {
    let mounted = true;
    getStatsOverview()
      .then((data) => {
        if (!mounted || !data) return;
        setSystemStats({
          branches: data.totalBranches ?? 0,
          orders: formatCompactNumber(data.totalOrders ?? 0),
          uptime: "99.9%",
        });
      })
      .catch(() => {
        if (!mounted) return;
        setSystemStats({
          branches: "--",
          orders: "--",
          uptime: "Offline",
        });
      });
    return () => {
      mounted = false;
    };
  }, []);

  // If user is already authenticated and Remember Me is active, navigate to their dashboard
  useEffect(() => {
    if (token && user) {
      const isRemembered = localStorage.getItem("remember_me") === "true";
      if (isRemembered) {
        const targetRoute = isSafeRedirect(returnTo) ? returnTo : getRoleRoute(user.role_id);
        if (targetRoute) {
          navigate(targetRoute, { replace: true });
        }
      }
    }
  }, [token, user, navigate, returnTo]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const data = await login({ u_email, u_pw }, rememberMe); // { token, user }
      const roleId = Number(data.user?.role_id);
      sessionStorage.setItem("loginSuccessMessage", "Logged in successfully.");

      if (rememberMe) {
        localStorage.setItem("remember_me", "true");
        localStorage.setItem("remembered_email", u_email);
      } else {
        localStorage.removeItem("remember_me");
        localStorage.removeItem("remembered_email");
      }

      // Back to where the user was (ProtectedRoute re-checks the role),
      // otherwise to the role's home page.
      const targetRoute = isSafeRedirect(returnTo) ? returnTo : getRoleRoute(roleId);
      if (targetRoute) {
        navigate(targetRoute, { replace: true });
      } else {
        navigate("/");
      }
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full font-inter flex flex-col lg:flex-row bg-white">
      {/* Left Side: Gradient Branding & Terminal Info Panel */}
      <div
        className="relative w-full lg:w-[45%] flex flex-col justify-between p-8 sm:p-10 lg:p-12 text-white overflow-hidden"
        style={{
          background:
            "linear-gradient(150deg, #0046A8 0%, #0077D4 45%, #00A8D6 78%, #34C77B 100%)",
        }}
      >
        {/* Top Branding */}
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/25 backdrop-blur-sm flex items-center justify-center shadow-sm">
            <Home className="w-5 h-5 text-white" />
          </div>
          <div className="leading-tight">
            <div className="font-space text-sm font-bold tracking-wider uppercase text-white">
              SLT MOBITEL
            </div>
            <div className="text-[11px] font-medium tracking-[0.14em] uppercase text-white/75 mt-0.5">
              {t("auth.hotel_pos", "HOTEL POS")}
            </div>
          </div>
        </div>

        {/* Center Welcome Copy */}
        <div className="my-10 lg:my-0">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/15 border border-white/25 text-xs font-medium text-white mb-6 backdrop-blur-sm">
            <span className="w-2 h-2 rounded-full bg-[#4ADE80]" />
            <span>{t("auth.secure_branch_terminal", "Secure Branch Terminal")}</span>
          </div>

          <h1 className="font-space text-4xl sm:text-5xl font-bold text-white leading-[1.08] tracking-tight">
            Welcome
            <br />
            Back.
          </h1>

          <p className="mt-5 text-sm sm:text-[15px] text-white/85 leading-relaxed max-w-md font-normal">
            {t(
              "auth.terminal_subtitle",
              "Sign in to manage orders, inventory and billing across every branch — all from one connected terminal."
            )}
          </p>
        </div>

        {/* Bottom Stats Row */}
        <div className="border-t border-white/20 pt-6 flex items-center gap-8 sm:gap-12">
          <div>
            <div className="font-space text-2xl font-bold text-white leading-tight">
              {systemStats.branches}
            </div>
            <div className="text-xs text-white/75 mt-1">Active Branches</div>
          </div>
          <div>
            <div className="font-space text-2xl font-bold text-white leading-tight">
              {systemStats.orders}
            </div>
            <div className="text-xs text-white/75 mt-1">Total Orders</div>
          </div>
          <div>
            <div className="font-space text-2xl font-bold text-white leading-tight">
              {systemStats.uptime}
            </div>
            <div className="text-xs text-white/75 mt-1">Uptime</div>
          </div>
        </div>
      </div>

      {/* Right Side: Sign-In Form */}
      <div className="flex-1 bg-white flex flex-col items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-[400px]">
          <h2 className="font-space text-2xl sm:text-[26px] font-bold text-[#0D1522] tracking-tight">
            {t("auth.sign_in_title", "Sign in to your account")}
          </h2>
          <p className="text-[13.5px] text-slate-500 mt-1.5 mb-7">
            {t("auth.sign_in_subtitle", "Enter your branch credentials to continue")}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-[13px] font-semibold text-slate-800 mb-1.5">
                {t("auth.username_or_email", "Username or Email")}
              </label>
              <div className="relative">
                <User className="w-[17px] h-[17px] text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={u_email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t("auth.enter_your_email", "Enter your email")}
                  required
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 bg-[#F8FAFC] text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#0066CC] focus:ring-2 focus:ring-[#0066CC]/15 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-[13px] font-semibold text-slate-800 mb-1.5">
                {t("auth.password", "Password")}
              </label>
              <div className="relative">
                <Lock className="w-[17px] h-[17px] text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={u_pw}
                  onChange={(e) => setPw(e.target.value)}
                  placeholder={t("auth.enter_your_password", "Enter your password")}
                  required
                  className="w-full pl-10 pr-11 py-3 rounded-xl border border-slate-200 bg-[#F8FAFC] text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:bg-white focus:border-[#0066CC] focus:ring-2 focus:ring-[#0066CC]/15 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-[17px] h-[17px]" /> : <Eye className="w-[17px] h-[17px]" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-0.5">
              <label className="flex items-center gap-2 cursor-pointer text-[13px] text-slate-500 select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-[#0056D2] focus:ring-[#0056D2] cursor-pointer"
                />
                <span>{t("auth.stay_signed_in", "Stay signed in")}</span>
              </label>
              <button
                type="button"
                onClick={() => navigate("/forgot-password")}
                className="text-[13px] font-semibold text-[#0056D2] hover:underline cursor-pointer"
              >
                {t("auth.forgot_password", "Forgot Password?")}
              </button>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-600">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 py-3.5 rounded-xl bg-gradient-to-r from-[#0044A8] to-[#0B7CE5] hover:opacity-95 text-white font-space text-sm font-semibold shadow-[0_8px_20px_-4px_rgba(0,102,204,0.45)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <span>
                {loading
                  ? t("auth.logging_in", "Logging in...")
                  : t("auth.login_to_terminal", "Login to Terminal")}
              </span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <div className="flex items-center gap-3 my-6">
            <span className="text-xs text-slate-400 whitespace-nowrap">
              {t("auth.or_continue_with", "or continue with")}
            </span>
            <div className="h-px flex-1 bg-slate-100" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setError("QR Badge Scan is not enabled on this terminal yet.")}
              className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[13px] font-semibold text-slate-800 transition-colors cursor-pointer"
            >
              <QrCode className="w-4 h-4 text-slate-600" />
              <span>QR Badge Scan</span>
            </button>
            <button
              type="button"
              onClick={() => setError("Staff PIN login is not enabled on this terminal yet.")}
              className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[13px] font-semibold text-slate-800 transition-colors cursor-pointer"
            >
              <User className="w-4 h-4 text-slate-600" />
              <span>Staff PIN</span>
            </button>
          </div>

          <p className="mt-8 text-center text-[11.5px] text-slate-400">
            Protected by SLT Mobitel Secure Access · v4.2.0
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;

























// import React, { useState } from "react";
// import { useNavigate } from "react-router-dom";
// import { Mail, Lock, Eye, EyeOff } from "lucide-react";
// import LoginLayout from "../components/register/LoginLayout";
// import { login, setAuthToken } from "../services/api";

// const Login = () => {
//   const navigate = useNavigate();
//   const [showPassword, setShowPassword] = useState(false);
//   const [u_email, setEmail] = useState("");
//   const [u_pw, setPw] = useState("");
//   const [loading, setLoading] = useState(false);
//   const [error, setError] = useState(null);

//   const handleSubmit = async (e) => {
//     e.preventDefault();
//     setError(null);
//     setLoading(true);
//     try {
//       const data = await login({ u_email, u_pw });
//       // data: { token, user }
//       setAuthToken(data.token);
//       localStorage.setItem("user", JSON.stringify(data.user));
//       // navigate to appropriate route (adjust as needed)
//       navigate("/admin/dashboard");
//     } catch (err) {
//       setError(err.response?.data?.message || err.message || "Login failed");
//     } finally {
//       setLoading(false);
//     }
//   };

//   return (
//     <LoginLayout>
//       <div>
//         <div style={badgeStyle}>
//           <span style={dotStyle}></span>
//           Hotel POS
//         </div>

//         <h2 style={{ fontSize: "26px", color: "#1a1a1a", margin: "12px 0 4px" }}>
//           Login
//         </h2>
//         <p style={{ color: "#888", marginBottom: "28px", fontSize: "14px" }}>
//           Welcome back! Please login to your account.
//         </p>

//         <form onSubmit={handleSubmit}>
//           <div style={inputGroup}>
//             <label style={labelStyle}>Email</label>
//             <div style={{ position: "relative" }}>
//               <Mail size={18} style={iconStyle} />
//               <input
//                 type="text"
//                 value={u_email}
//                 onChange={(e) => setEmail(e.target.value)}
//                 style={inputWithIconStyle}
//                 placeholder="Enter your email"
//                 required
//               />
//             </div>
//           </div>

//           <div style={{ ...inputGroup, marginTop: "18px" }}>
//             <label style={labelStyle}>Password</label>
//             <div style={{ position: "relative" }}>
//               <Lock size={18} style={iconStyle} />
//               <input
//                 type={showPassword ? "text" : "password"}
//                 value={u_pw}
//                 onChange={(e) => setPw(e.target.value)}
//                 style={inputWithIconStyle}
//                 placeholder="Enter your password"
//                 required
//               />
//               <button
//                 type="button"
//                 onClick={() => setShowPassword(!showPassword)}
//                 style={eyeButtonStyle}
//               >
//                 {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
//               </button>
//             </div>
//           </div>

//           <div style={rowStyle}>
//             <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", fontSize: "13px", color: "#555" }}>
//               <input type="checkbox" /> Remember Me
//             </label>
//             <span style={{ color: "#0056A2", fontSize: "13px", cursor: "pointer", fontWeight: "600" }}>
//               Forgot Password?
//             </span>
//           </div>

//           {error && <div style={{ color: "red", marginTop: 12 }}>{error}</div>}

//           <button type="submit" style={primaryBtn} disabled={loading}>
//             {loading ? "Logging in..." : "Login"}
//           </button>
//         </form>

//         <p style={{ marginTop: "20px", fontSize: "14px", color: "#666", textAlign: "center" }}>
//           New Here?{" "}
//           <span onClick={() => navigate("/register/step-1")} style={{ color: "#0056A2", fontWeight: "bold", cursor: "pointer", textDecoration: "underline" }}>
//             Sign Up
//           </span>
//         </p>

//         <div style={socialRow}>
//           <div style={socialCircle}>📧</div>
//           <div style={socialCircle}>f</div>
//           <div style={socialCircle}>💬</div>
//         </div>
//       </div>
//     </LoginLayout>
//   );
// };

// const badgeStyle = { display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'linear-gradient(90deg, #0056A2 0%, #00B4EB 100%)', color: 'white', padding: '6px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: '600' };
// const dotStyle = { height: '8px', width: '8px', backgroundColor: '#4ade80', borderRadius: '50%' };
// const inputGroup = { display: 'flex', flexDirection: 'column', gap: '8px' };
// const labelStyle = { fontSize: '14px', fontWeight: '600', color: '#444' };
// const inputWithIconStyle = { width: '100%', padding: '12px 12px 12px 40px', borderRadius: '10px', border: '1px solid #ddd', boxSizing: 'border-box', fontSize: '14px' };
// const iconStyle = { position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#999' };
// const eyeButtonStyle = { position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: '#999' };
// const rowStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '14px' };
// const primaryBtn = { width: '100%', padding: '14px', background: 'linear-gradient(90deg, #0056A2 0%, #00B4EB 100%)', color: 'white', border: 'none', borderRadius: '15px', fontWeight: 'bold', fontSize: '16px', marginTop: '24px', cursor: 'pointer', letterSpacing: '0.3px' };
// const socialRow = { display: 'flex', justifyContent: 'center', gap: '12px', marginTop: '16px' };
// const socialCircle = { width: '38px', height: '38px', backgroundColor: 'white', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0072ff', fontSize: '18px', boxShadow: '0 2px 8px rgba(0,0,0,0.08)', border: '1px solid #eee', cursor: 'pointer' };

// export default Login;




















// // import React, { useState } from 'react';
// // import { useNavigate } from 'react-router-dom';
// // import { Mail, Lock, Eye, EyeOff } from 'lucide-react';
// // import LoginLayout from '../components/register/LoginLayout';

// // const Login = () => {
// //   const navigate = useNavigate();
// //   const [showPassword, setShowPassword] = useState(false);

// //   return (
// //     <LoginLayout>
// //       <div>
// //         {/* 1. Badge */}
// //         <div style={badgeStyle}>
// //           <span style={dotStyle}></span>
// //           Hotel POS
// //         </div>

// //         {/* 2. Heading */}
// //         <h2 style={{ fontSize: '26px', color: '#1a1a1a', margin: '12px 0 4px' }}>Login</h2>
// //         <p style={{ color: '#888', marginBottom: '28px', fontSize: '14px' }}>
// //           Welcome back! Please login to your account.
// //         </p>

// //         {/* 3. Form */}
// //         <form>
// //           {/* Username/Email */}
// //           <div style={inputGroup}>
// //             <label style={labelStyle}>Username or Email</label>
// //             <div style={{ position: 'relative' }}>
// //               <Mail size={18} style={iconStyle} />
// //               <input
// //                 type="text"
// //                 style={inputWithIconStyle}
// //                 placeholder="Enter your username or email"
// //               />
// //             </div>
// //           </div>

// //           {/* Password */}
// //           <div style={{ ...inputGroup, marginTop: '18px' }}>
// //             <label style={labelStyle}>Password</label>
// //             <div style={{ position: 'relative' }}>
// //               <Lock size={18} style={iconStyle} />
// //               <input
// //                 type={showPassword ? 'text' : 'password'}
// //                 style={inputWithIconStyle}
// //                 placeholder="Enter your password"
// //               />
// //               <button
// //                 type="button"
// //                 onClick={() => setShowPassword(!showPassword)}
// //                 style={eyeButtonStyle}
// //               >
// //                 {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
// //               </button>
// //             </div>
// //           </div>

// //           {/* Remember & Forgot */}
// //           <div style={rowStyle}>
// //             <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '13px', color: '#555' }}>
// //               <input type="checkbox" /> Remember Me
// //             </label>
// //             <span style={{ color: '#0056A2', fontSize: '13px', cursor: 'pointer', fontWeight: '600' }}>Forgot Password?</span>
// //           </div>

// //           {/* Login Button */}
// //           <button type="submit" style={primaryBtn}>
// //             Login
// //           </button>
// //         </form>

// //         {/* 4. Sign Up Link */}
// //         <p style={{ marginTop: '20px', fontSize: '14px', color: '#666', textAlign: 'center' }}>
// //           New Here?{' '}
// //           <span
// //             onClick={() => navigate('/register/step-1')}
// //             style={{ color: '#0056A2', fontWeight: 'bold', cursor: 'pointer', textDecoration: 'underline' }}
// //           >
// //             Sign Up
// //           </span>
// //         </p>

// //         {/* 5. Social Icons */}
// //         <div style={socialRow}>
// //           <div style={socialCircle}>📧</div>
// //           <div style={socialCircle}>f</div>
// //           <div style={socialCircle}>💬</div>
// //         </div>
// //       </div>
// //     </LoginLayout>
// //   );
// // };

// // // Styles
// // const badgeStyle = { display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'linear-gradient(90deg, #0056A2 0%, #00B4EB 100%)', color: 'white', padding: '6px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: '600' };
// // const dotStyle = { height: '8px', width: '8px', backgroundColor: '#4ade80', borderRadius: '50%' };
// // const inputGroup = { display: 'flex', flexDirection: 'column', gap: '8px' };
// // const labelStyle = { fontSize: '14px', fontWeight: '600', color: '#444' };
// // const inputWithIconStyle = { width: '100%', padding: '12px 12px 12px 40px', borderRadius: '10px', border: '1px solid #ddd', boxSizing: 'border-box', fontSize: '14px' };
// // const iconStyle = { position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#999' };
// // const eyeButtonStyle = { position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: '#999' };
// // const rowStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '14px' };
// // const primaryBtn = { width: '100%', padding: '14px', background: 'linear-gradient(90deg, #0056A2 0%, #00B4EB 100%)', color: 'white', border: 'none', borderRadius: '15px', fontWeight: 'bold', fontSize: '16px', marginTop: '24px', cursor: 'pointer', letterSpacing: '0.3px' };
// // const socialRow = { display: 'flex', justifyContent: 'center', gap: '12px', marginTop: '16px' };
// // const socialCircle = { width: '38px', height: '38px', backgroundColor: 'white', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#0072ff', fontSize: '18px', boxShadow: '0 2px 8px rgba(0,0,0,0.08)', border: '1px solid #eee', cursor: 'pointer' };

// // export default Login;









