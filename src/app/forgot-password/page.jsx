"use client";

import { useState } from "react";
import Link from "next/link";
import AuthFrame, { AuthButton, AuthError, AuthInput } from "@/components/AuthFrame";
import { friendlyError } from "@/components/erp/ui";
import { authService } from "@/lib/auth";

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState("");
  const [minutes, setMinutes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ask = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setMinutes((await authService.forgotPassword(identifier)).minutes);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame>
      <h1 className="text-lg font-bold text-white">Forgot your password?</h1>
      {minutes ? (
        <div role="status" className="mt-3 space-y-3 text-sm text-slate-200">
          <p>If that account exists and has an email address, a link to choose a new password is on its way. It works for {minutes} minutes.</p>
          <p className="text-slate-300">Nothing after a few minutes? Look in the spam folder. If your account has no email address, ask your institution&apos;s administrator to add one, then try again.</p>
        </div>
      ) : (
        <form onSubmit={ask} className="mt-3 space-y-4">
          <p className="text-sm text-slate-300">We will send a link to the email address of your account.</p>
          <AuthError message={error} />
          <AuthInput label="Username or email" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={255} autoFocus />
          <AuthButton busy={busy}>Send the link</AuthButton>
        </form>
      )}
      <Link href="/login" className="mt-5 block text-center text-sm text-blue-300 hover:underline">Back to sign-in</Link>
    </AuthFrame>
  );
}
