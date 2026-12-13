"use client";

import { BrandMark, SupportLine, useBrand } from "./Brand";

// The dark frame of the pages one sees before signing in. On a device used before, it is the institution's own.
export default function AuthFrame({ children }) {
  const { name, tagline } = useBrand();
  return (
    <div className="keep-colours min-h-screen bg-[var(--side)] flex flex-col justify-center py-12 sm:px-6 lg:px-8 relative overflow-hidden">
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-blue-600/20 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-10 right-10 w-80 h-80 bg-indigo-600/20 rounded-full blur-3xl pointer-events-none" />
      <div className="sm:mx-auto sm:w-full sm:max-w-md relative z-10">
        <div className="flex justify-center mb-3">
          <BrandMark size="h-14 w-14" onDark />
        </div>
        <p className="text-center text-2xl font-extrabold text-white tracking-tight">{name}</p>
        {tagline && <p className="mt-1 text-center text-sm text-slate-200">{tagline}</p>}
        <p className="mt-1 text-center text-xs text-slate-300">Centralized Education Resource and Information Management System</p>
      </div>
      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md relative z-10 px-4 sm:px-0">
        <div className="bg-slate-800/80 backdrop-blur-xl py-8 px-6 shadow-2xl rounded-2xl border border-slate-700/80 sm:px-10">{children}</div>
        <SupportLine className="mt-4 text-center text-sm text-slate-300" />
      </div>
    </div>
  );
}

const inputClass = "w-full px-3.5 py-2.5 bg-slate-900/70 border border-slate-600 rounded-xl text-white text-sm placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500";

export function AuthInput({ label, ...props }) {
  return (
    <label className="block text-sm font-medium text-slate-200">
      {label}
      <input required className={`${inputClass} mt-1`} {...props} />
    </label>
  );
}

export function AuthButton({ busy, children }) {
  return (
    <button type="submit" disabled={busy} className="w-full py-2.5 px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50">
      {busy ? "Please wait..." : children}
    </button>
  );
}

export function AuthError({ message }) {
  return message ? <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">{message}</p> : null;
}
