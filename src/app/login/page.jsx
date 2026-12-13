"use client";
import React, { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthFrame from "@/components/AuthFrame";
import { authService } from "@/lib/auth";

// The demo accounts are made only on a developer's own computer, so a live site must not offer them.
const DEMO = process.env.NODE_ENV !== "production";

// The second step: a code from the person's authenticator app, or a recovery code.
function CodeForm({ loading, onSubmit, onBack }) {
  const [code, setCode] = useState("");
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); onSubmit(code, () => setCode("")); }}>
      <div>
        <label htmlFor="code" className="block text-sm font-medium text-slate-200 mb-1">Code from your authenticator app</label>
        <input
          id="code" autoFocus required maxLength={20} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false}
          value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456"
          className="w-full px-3.5 py-2.5 bg-slate-900/70 border border-slate-600 rounded-xl text-white text-lg tracking-widest placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <p className="mt-2 text-xs text-slate-300">Phone not with you? Type one of your recovery codes instead. If you have none, ask your institution&apos;s administrator.</p>
      </div>
      <button type="submit" disabled={loading} className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50">
        {loading ? "Checking..." : "Sign in"}
      </button>
      <button type="button" onClick={onBack} className="w-full text-xs text-blue-300 hover:underline">Back to the password</button>
    </form>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState(DEMO ? "admin@institution.edu" : "");
  const [password, setPassword] = useState(DEMO ? "password123" : "");
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Given after the right password when the account also asks for a code.
  const [ticket, setTicket] = useState("");

  // Mandatory First-Login Password Change state
  const [showPasswordChange, setShowPasswordChange] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [activeUsername, setActiveUsername] = useState("");

  // Sent here from a protected route (?from=...): read on the client only, so the server render matches.
  const cameFromProtected = useSyncExternalStore(
    () => () => {},
    () => Boolean(new URLSearchParams(window.location.search).get("from")),
    () => false,
  );
  const notice = cameFromProtected ? "This route is protected. Please sign in to access CERIMS." : null;

  // What is left of a session that ended when the browser was closed is cleared away here.
  useEffect(() => { authService.isAuthenticated(); }, []);

  // Signed in: on to the page they came for, or to a new password first.
  const enter = (res) => {
    if (res?.mustChangePassword) {
      setActiveUsername(res.user?.username || identifier);
      setShowPasswordChange(true);
      return;
    }
    const from = new URLSearchParams(window.location.search).get("from");
    // Students go to their portal; staff go back to the page they asked for.
    const home = res?.home || "/admin";
    router.push(from && from.startsWith(home) ? from : home);
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const isEmail = identifier.includes("@");
      const res = await authService.login({
        email: isEmail ? identifier : undefined,
        username: !isEmail ? identifier : undefined,
        password: password,
        remember,
      });

      if (res?.twoStepRequired) setTicket(res.ticket);
      else enter(res);
    } catch (err) {
      setError(err.message || "Invalid credentials. Please verify your login credentials.");
    } finally {
      setLoading(false);
    }
  };

  const handleCode = async (code, clear) => {
    setError(null);
    setLoading(true);
    try {
      enter(await authService.twoStep(ticket, code));
    } catch (err) {
      setError(err.message);
      clear();
      if (err.code === "TICKET_EXPIRED") setTicket("");
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordChangeSubmit = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setError("Use at least 8 characters with at least one letter and one number.");
      return;
    }

    try {
      setLoading(true);
      const changed = await authService.changePassword({
        username: activeUsername,
        currentPassword: password,
        newPassword: newPassword
      });
      setShowPasswordChange(false);
      router.push(changed?.home || "/admin");
    } catch (err) {
      setError(err.message || "Failed to update password.");
    } finally {
      setLoading(false);
    }
  };

  const fillQuickCredentials = (userIdent, pass) => {
    setIdentifier(userIdent);
    setPassword(pass);
    setError(null);
  };

  return (
    <AuthFrame>
          {notice && (
            <div className="mb-4 p-3 rounded-lg text-xs bg-amber-500/10 border border-amber-500/30 text-amber-300 font-medium flex items-start gap-2">
              <span>🔒</span>
              <div>{notice}</div>
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 rounded-lg text-xs bg-rose-500/10 border border-rose-500/30 text-rose-400 font-medium flex items-start gap-2">
              <span>⚠️</span>
              <div>{error}</div>
            </div>
          )}

          {ticket && !showPasswordChange ? (
            <CodeForm loading={loading} onSubmit={handleCode} onBack={() => { setTicket(""); setError(null); }} />
          ) : !showPasswordChange ? (
            <form className="space-y-4" onSubmit={handleLogin}>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Username or Institutional Email
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="e.g. admin@demo.edu or tchr.rafiqul"
                  className="w-full px-3.5 py-2.5 bg-slate-900/70 border border-slate-600 rounded-xl text-white text-xs placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-300">
                    Password
                  </label>
                  <Link href="/forgot-password" className="text-xs text-blue-300 hover:underline">
                    Forgot password?
                  </Link>
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-3.5 py-2.5 bg-slate-900/70 border border-slate-600 rounded-xl text-white text-xs placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-200">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-0.5 rounded border-slate-700 text-blue-600 focus:ring-blue-500" />
                <span>Keep me signed in for 30 days<span className="block text-slate-400">Only on your own device. Otherwise you are signed out when you close the browser.</span></span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 shadow-lg shadow-blue-500/25 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Signing in to CERIMS...
                  </>
                ) : (
                  "Sign In to CERIMS"
                )}
              </button>
            </form>
          ) : (
            <form className="space-y-4" onSubmit={handlePasswordChangeSubmit}>
              <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-300 text-xs">
                🔒 <strong>First-Login Security Policy:</strong> You must update your temporary password before accessing the system.
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  New Secure Password
                </label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="w-full px-3.5 py-2.5 bg-slate-900/70 border border-slate-600 rounded-xl text-white text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3.5 py-2.5 bg-slate-900/70 border border-slate-600 rounded-xl text-white text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 transition-all flex items-center justify-center gap-2"
              >
                {loading ? "Updating Password..." : "Update Password & Enter CERIMS"}
              </button>
            </form>
          )}

          {DEMO && !ticket && (
          <div className="mt-6 pt-5 border-t border-slate-700/80">
            <p className="text-[11px] font-semibold text-slate-400 mb-3 text-center uppercase tracking-wider">
              Select Demo Login Role:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => fillQuickCredentials("admin@institution.edu", "password123")}
                className="px-3 py-2 rounded-xl bg-slate-700/70 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-600/60 hover:border-blue-500/50 flex items-center justify-center gap-1.5 transition-all shadow-sm"
              >
                <span>👑</span> Super Admin
              </button>
              <button
                type="button"
                onClick={() => fillQuickCredentials("teacher@institution.edu", "password123")}
                className="px-3 py-2 rounded-xl bg-slate-700/70 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-600/60 hover:border-blue-500/50 flex items-center justify-center gap-1.5 transition-all shadow-sm"
              >
                <span>👨‍🏫</span> Teacher
              </button>
              <button
                type="button"
                onClick={() => fillQuickCredentials("staff@institution.edu", "password123")}
                className="px-3 py-2 rounded-xl bg-slate-700/70 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-600/60 hover:border-blue-500/50 flex items-center justify-center gap-1.5 transition-all shadow-sm"
              >
                <span>💼</span> Dynamic Staff Role
              </button>
            </div>
          </div>
          )}
    </AuthFrame>
  );
}
