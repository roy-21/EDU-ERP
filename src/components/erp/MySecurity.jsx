"use client";

import Image from "next/image";
import { useState } from "react";
import { authService } from "@/lib/auth";
import { mySecurityApi } from "@/lib/securityApi";
import SignInList from "./SignInList";
import { ErrorBanner, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "./ui";

// A person's own sign-in security, the same for staff, students and guardians.

function Card({ title, note, children }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-800">{title}</h2>
      {note && <p className="mt-1 text-sm text-slate-600">{note}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Input({ label, hint, ...props }) {
  return (
    <label className="block max-w-sm text-sm font-medium text-slate-700">
      {label}
      <input required className={`${inputClass} mt-1`} {...props} />
      {hint && <span className="mt-1 block text-xs font-normal text-slate-500">{hint}</span>}
    </label>
  );
}

const codeProps = { autoComplete: "one-time-code", autoCapitalize: "none", spellCheck: false, maxLength: 20 };

// One form that asks for what is needed, sends it, and shows why it was refused.
function Ask({ wants, action, work, onDone, onCancel, danger }) {
  const [values, setValues] = useState({ password: "", newPassword: "", code: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setValues((previous) => ({ ...previous, [key]: e.target.value }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    let result;
    try {
      result = await work(values);
    } catch (err) {
      setError(friendlyError(err));
      setValues((previous) => ({ ...previous, code: "" }));
      setBusy(false);
      return;
    }
    onDone(result);
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <ErrorBanner message={error} />
      {wants.includes("password") && <Input label="Your password" type="password" autoComplete="current-password" value={values.password} onChange={set("password")} />}
      {wants.includes("newPassword") && <Input label="New password" type="password" autoComplete="new-password" minLength={8} value={values.newPassword} onChange={set("newPassword")} hint="At least 8 characters, with a letter and a number." />}
      {wants.includes("code") && <Input label="Code" value={values.code} onChange={set("code")} {...codeProps} hint={wants.includes("password") ? "From your authenticator app, or one of your recovery codes." : "The six digits your app shows now."} />}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={danger ? "w-fit rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50" : primaryButton}>{busy ? "Please wait..." : action}</button>
        {onCancel && <button type="button" onClick={onCancel} className={secondaryButton}>Cancel</button>}
      </div>
    </form>
  );
}

function RecoveryCodes({ codes, onClose }) {
  const [copied, setCopied] = useState("");
  const copy = () => navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied("Copied."), () => setCopied("Could not copy. Write them down."));
  return (
    <div className="space-y-4 rounded-lg border border-amber-200 bg-amber-50 p-4">
      <p className="text-sm text-amber-900"><strong>Keep these recovery codes now. They are shown only once.</strong> If you lose your phone, one of them lets you in. Each works once. Keep them away from your phone, for example on paper.</p>
      <ul aria-label="Recovery codes" className="grid max-w-sm grid-cols-2 gap-2 font-mono text-sm text-slate-900">
        {codes.map((code) => <li key={code} className="rounded bg-white px-3 py-2">{code}</li>)}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={copy} className={secondaryButton}>Copy</button>
        <button onClick={onClose} className={primaryButton}>I have kept them</button>
        <span role="status" className="text-sm text-amber-900">{copied}</span>
      </div>
    </div>
  );
}

function SetUp({ onCodes }) {
  const [step, setStep] = useState("idle");
  const [given, setGiven] = useState(null);
  if (step === "idle") return <button onClick={() => setStep("password")} className={primaryButton}>Switch on two-step sign-in</button>;
  if (step === "password") {
    return <Ask key="password" wants={["password"]} action="Go on" work={({ password }) => mySecurityApi.start(password)} onDone={(result) => { setGiven(result); setStep("scan"); }} onCancel={() => setStep("idle")} />;
  }
  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700">
        <li>Install an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator.</li>
        <li>In the app, add an account and scan this picture.</li>
        <li>Type the six digits the app shows.</li>
      </ol>
      <Image src={given.picture} alt="Picture to scan with your authenticator app" width={220} height={220} unoptimized className="rounded border border-slate-200" />
      <p className="text-sm text-slate-600">Cannot scan? Type this key into the app: <code className="break-all font-mono text-slate-900">{given.secret}</code></p>
      <Ask key="code" wants={["code"]} action="Switch on" work={({ code }) => mySecurityApi.confirm(code)} onDone={({ codes }) => onCodes(codes)} onCancel={() => setStep("idle")} />
    </div>
  );
}

function Manage({ data, onCodes, onOff }) {
  const [open, setOpen] = useState("");
  if (open === "codes") return <Ask key="codes" wants={["password", "code"]} action="Make new recovery codes" work={({ password, code }) => mySecurityApi.newCodes(password, code)} onDone={({ codes }) => { setOpen(""); onCodes(codes); }} onCancel={() => setOpen("")} />;
  if (open === "off") return <Ask key="off" wants={["password", "code"]} action="Switch off" danger work={({ password, code }) => mySecurityApi.turnOff(password, code)} onDone={onOff} onCancel={() => setOpen("")} />;
  return (
    <>
      <p className="text-sm text-slate-700">On since {formatDateTime(data.twoStepSince)}. <span className={data.codesLeft < 3 ? "font-medium text-amber-800" : ""}>{data.codesLeft} of 8 recovery codes left.</span></p>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setOpen("codes")} className={secondaryButton}>New recovery codes</button>
        <button onClick={() => setOpen("off")} className={secondaryButton}>Switch off</button>
      </div>
    </>
  );
}

function TwoStep({ data, reload }) {
  const [codes, setCodes] = useState(null);
  const showCodes = (made) => { setCodes(made); reload(); };
  return (
    <Card title="Two-step sign-in" note="After your password, CERIMS asks for a code from your phone. Someone who learns your password still cannot get in.">
      {codes ? <RecoveryCodes codes={codes} onClose={() => setCodes(null)} />
        : data.twoStep ? <Manage data={data} onCodes={showCodes} onOff={reload} />
          : data.available ? <SetUp onCodes={showCodes} />
            : <p className="text-sm text-slate-600">Not available now: the server is not set up for it.</p>}
    </Card>
  );
}

function Password({ data, onDone }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <Card title="Password" note={data.passwordChangedAt ? `Last changed ${formatDateTime(data.passwordChangedAt)}.` : undefined}>
      {open ? (
        <Ask wants={["password", "newPassword"]} action="Change password" onCancel={() => setOpen(false)}
          work={({ password, newPassword }) => authService.changePassword({ username: data.username, currentPassword: password, newPassword })}
          onDone={() => { setOpen(false); setDone(true); onDone(); }} />
      ) : <button onClick={() => { setOpen(true); setDone(false); }} className={secondaryButton}>Change password</button>}
      <p role="status" className="text-sm text-green-700">{done ? "Your password is changed. Every other device must sign in again." : ""}</p>
    </Card>
  );
}

function OtherDevices({ onDone }) {
  const [state, setState] = useState({ busy: false, error: "", done: false });
  const end = async () => {
    setState({ busy: true, error: "", done: false });
    try {
      await mySecurityApi.signOutOthers();
      setState({ busy: false, error: "", done: true });
      onDone();
    } catch (err) {
      setState({ busy: false, error: friendlyError(err), done: false });
    }
  };
  return (
    <Card title="Other devices" note="Forgot to sign out somewhere, or lost a phone? This signs you out everywhere except here.">
      <ErrorBanner message={state.error} />
      <button onClick={end} disabled={state.busy} className={secondaryButton}>Sign out of other devices</button>
      <p role="status" className="text-sm text-green-700">{state.done ? "Done. Every other device must sign in again." : ""}</p>
    </Card>
  );
}

const load = () => mySecurityApi.view();

export default function MySecurity() {
  const { data, error, reload } = useData(load);
  return (
    <div className="space-y-6">
      <ErrorBanner message={error} />
      {!data && !error && <p role="status" className="text-sm text-slate-500">Loading...</p>}
      {data && (
        <>
          <TwoStep data={data} reload={reload} />
          <Password data={data} onDone={reload} />
          <OtherDevices onDone={reload} />
          <Card title="Recent sign-ins" note="If you see one that was not you, change your password. That signs out every other device too.">
            <SignInList items={data.signIns} />
          </Card>
        </>
      )}
    </div>
  );
}
