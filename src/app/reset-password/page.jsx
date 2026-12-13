"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import AuthFrame, { AuthButton, AuthError, AuthInput } from "@/components/AuthFrame";
import { friendlyError, useData } from "@/components/erp/ui";
import { authService } from "@/lib/auth";

// The link carries its key after the #. That part never leaves the browser by itself.
const subscribe = (onChange) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

function Choose({ token, account, onDone }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (e) => {
    e.preventDefault();
    if (password !== again) {
      setError("The two passwords are not the same.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await authService.resetPassword(token, password);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
      return;
    }
    onDone();
  };
  return (
    <form onSubmit={save} className="mt-3 space-y-4">
      <p className="break-words text-sm text-slate-300">For <strong className="text-white">{account.username}</strong> at {account.institutionName}.</p>
      <AuthError message={error} />
      <input type="text" name="username" value={account.username} readOnly autoComplete="username" hidden />
      <AuthInput label="New password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} maxLength={128} />
      <AuthInput label="The same password again" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" maxLength={128} />
      <p className="text-xs text-slate-300">At least 8 characters, with a letter and a number.</p>
      <AuthButton busy={busy}>Save the new password</AuthButton>
    </form>
  );
}

function ResetLink({ token }) {
  const look = useCallback(() => authService.lookAtResetLink(token), [token]);
  const { data, error } = useData(look);
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <div role="status" className="mt-3 space-y-4 text-sm text-slate-200">
        <p>Your new password is saved. Every device that was signed in must sign in again.</p>
        <Link href="/login" className="block w-full rounded-xl bg-blue-600 px-4 py-2.5 text-center font-semibold text-white hover:bg-blue-500">Sign in</Link>
      </div>
    );
  }
  if (error) return <div className="mt-3 space-y-4"><AuthError message={error} /><Link href="/forgot-password" className="block text-center text-sm text-blue-300 hover:underline">Ask for a new link</Link></div>;
  if (!data) return <p role="status" className="mt-3 text-sm text-slate-300">Loading...</p>;
  return <Choose token={token} account={data} onDone={() => setDone(true)} />;
}

export default function ResetPasswordPage() {
  const token = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => null);
  return (
    <AuthFrame>
      <h1 className="text-lg font-bold text-white">Choose a new password</h1>
      {token !== null && <ResetLink key={token} token={token} />}
    </AuthFrame>
  );
}
