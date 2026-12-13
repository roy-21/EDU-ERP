"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  ArrowRight, ArrowRightLeft, BadgeCheck, Bot, BookOpen, Briefcase, Building2, Calculator, ChartLine, CheckCircle2, ChevronDown, Database,
  Fingerprint, GraduationCap, HeartPulse, Landmark, Languages, Layers, Lock, Menu, Mic, Network, Rocket, Route, Scale, School, Share2,
  ShieldCheck, Sparkles, TriangleAlert, UserRound, UsersRound, Wallet, X,
} from "lucide-react";
import PricingSection from "./PricingSection";
import { content } from "./landingContent";

// The landing page in Bangla (default) or English. The choice is remembered in this browser only.
const LANG_KEY = "cerims_lang";
const listeners = new Set();
const readLang = () => {
  try {
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "bn";
  } catch {
    return "bn";
  }
};
const setLang = (lang) => {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Private windows may refuse storage; the page still switches for this visit.
  }
  listeners.forEach((listener) => listener());
};
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const bnFont = { fontFamily: "'Noto Sans Bengali', 'Hind Siliguri', 'Nirmala UI', 'Vrinda', var(--font-geist-sans), sans-serif" };

function Eyebrow({ children, dark }) {
  return <p className={`text-sm font-bold uppercase tracking-wider ${dark ? "text-cyan-300" : "text-blue-700"}`}>{children}</p>;
}

function SectionTitle({ eyebrow, title, text, dark, center }) {
  return (
    <div className={center ? "mx-auto max-w-3xl text-center" : "max-w-3xl"}>
      <Eyebrow dark={dark}>{eyebrow}</Eyebrow>
      <h2 className={`mt-3 text-3xl font-extrabold leading-tight tracking-tight md:text-4xl ${dark ? "text-white" : "text-slate-900"}`}>{title}</h2>
      {text && <p className={`mt-4 leading-8 ${dark ? "text-slate-300" : "text-slate-600"}`}>{text}</p>}
    </div>
  );
}

function LangSwitch({ lang }) {
  return (
    <div className="flex items-center rounded-lg border border-slate-200 p-0.5 text-xs font-semibold" role="group" aria-label="Language">
      <Languages size={14} className="mx-1.5 text-slate-400" aria-hidden />
      {[["bn", "বাংলা"], ["en", "English"]].map(([code, label]) => (
        <button key={code} onClick={() => setLang(code)} aria-pressed={lang === code} className={`rounded-md px-2.5 py-1.5 ${lang === code ? "bg-blue-700 text-white" : "text-slate-600 hover:bg-slate-50"}`}>{label}</button>
      ))}
    </div>
  );
}

function Header({ t, lang }) {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-50 border-b border-slate-100 bg-white/90 backdrop-blur-xl">
      <nav className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 lg:px-8">
        <Link href="/" className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-700 text-white shadow-lg shadow-blue-200"><Fingerprint size={22} /></span>
          <span>
            <span className="block text-lg font-extrabold tracking-tight text-slate-900">CERIMS</span>
            <span className="hidden text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-400 sm:block">Education, one record</span>
          </span>
        </Link>
        <div className="hidden items-center gap-6 xl:flex">
          {t.nav.map(([href, label]) => <a key={href} href={href} className="text-sm font-medium text-slate-600 hover:text-blue-700">{label}</a>)}
        </div>
        <div className="flex items-center gap-2">
          <LangSwitch lang={lang} />
          <Link href="/login" className="hidden px-2 text-sm font-semibold text-slate-700 hover:text-blue-700 sm:block">{t.signIn}</Link>
          <Link href="/register" className="hidden items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 sm:inline-flex">{t.start} <ArrowRight size={16} /></Link>
          <button onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open} className="rounded-lg border border-slate-200 p-2 text-slate-700 xl:hidden">{open ? <X size={18} /> : <Menu size={18} />}</button>
        </div>
      </nav>
      {open && (
        <div className="border-t border-slate-100 bg-white px-4 pb-4 xl:hidden">
          {t.nav.map(([href, label]) => <a key={href} href={href} onClick={() => setOpen(false)} className="block py-2.5 text-sm font-medium text-slate-700">{label}</a>)}
          <div className="mt-2 flex gap-3">
            <Link href="/login" className="flex-1 rounded-lg border border-slate-300 py-2.5 text-center text-sm font-semibold text-slate-700">{t.signIn}</Link>
            <Link href="/register" className="flex-1 rounded-lg bg-blue-700 py-2.5 text-center text-sm font-semibold text-white">{t.start}</Link>
          </div>
        </div>
      )}
    </header>
  );
}

function Hero({ t }) {
  const h = t.hero;
  return (
    <section className="relative isolate overflow-hidden bg-[#07152e]">
      <div className="absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-blue-500/20 blur-[110px]" />
      <div className="absolute -bottom-40 left-1/3 h-[380px] w-[380px] rounded-full bg-indigo-500/20 blur-[100px]" />
      <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-16 md:py-24 lg:grid-cols-[1.1fr_1fr] lg:px-8">
        <div>
          <p className="mb-6 inline-flex items-center gap-2 rounded-full border border-blue-300/20 bg-blue-400/10 px-4 py-2 text-xs font-semibold text-blue-200"><Sparkles size={14} />{h.badge}</p>
          <h1 className="text-4xl font-extrabold leading-[1.2] tracking-tight text-white sm:text-5xl">
            {h.title[0]}
            <span className="mt-2 block bg-gradient-to-r from-blue-300 via-cyan-300 to-indigo-300 bg-clip-text text-2xl text-transparent sm:text-3xl">{h.title[1]}</span>
          </h1>
          <p className="mt-6 max-w-xl text-base leading-8 text-slate-300 md:text-lg">{h.text}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/register" className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-4 text-sm font-bold text-white shadow-xl shadow-blue-950/40 transition hover:-translate-y-0.5 hover:bg-blue-500">{h.register} <ArrowRight size={18} /></Link>
            <a href="#how" className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-6 py-4 text-sm font-semibold text-white hover:bg-white/10">{h.how}</a>
          </div>
          <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-3 border-t border-white/10 pt-6">
            {h.checks.map((item) => <li key={item} className="flex items-center gap-2 text-sm text-slate-300"><CheckCircle2 size={16} className="text-emerald-400" />{item}</li>)}
          </ul>
        </div>
        <div className="relative">
          <div className="absolute -inset-4 rounded-[2rem] bg-blue-500/10 blur-2xl" />
          <div className="relative rounded-2xl border border-white/15 bg-white p-5 shadow-2xl shadow-black/40 sm:p-6">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs text-slate-500">{h.card.id}</p>
                <p className="mt-1 font-mono text-xl font-bold tracking-wide text-emerald-700">BD-2026-7K3F-9Q2M</p>
                <p className="mt-1 font-semibold text-slate-900">{h.card.name}</p>
              </div>
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">{h.card.example}</span>
            </div>
            <ol className="mt-4 space-y-0">
              {h.card.steps.map(([year, place, what], index) => (
                <li key={year} className="relative flex gap-4 pb-4 last:pb-0">
                  {index < h.card.steps.length - 1 && <span className="absolute left-[7px] top-4 h-full w-0.5 bg-blue-100" aria-hidden />}
                  <span className={`relative mt-1 h-4 w-4 shrink-0 rounded-full border-2 ${index === 2 ? "border-amber-500 bg-amber-100" : "border-blue-600 bg-white"}`} aria-hidden />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{year} · {place}</p>
                    <p className="text-sm text-slate-600">{what}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="mt-4 flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm font-medium text-blue-800"><Fingerprint size={16} />{h.card.same}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

const PROBLEM_ICONS = [Database, ArrowRightLeft, TriangleAlert, Scale];
function Problem({ t }) {
  const p = t.problem;
  return (
    <section className="mx-auto max-w-7xl px-4 py-20 lg:px-8">
      <SectionTitle eyebrow={p.eyebrow} title={p.title} />
      <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {p.items.map(([title, text], index) => {
          const Icon = PROBLEM_ICONS[index];
          return (
            <div key={title} className="rounded-2xl border border-slate-200 p-5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-50 text-rose-600"><Icon size={20} /></span>
              <h3 className="mt-4 font-bold text-slate-900">{title}</h3>
              <p className="mt-2 text-sm leading-7 text-slate-600">{text}</p>
            </div>
          );
        })}
      </div>
      <p className="mt-8 rounded-2xl bg-blue-50 p-5 text-base leading-8 text-blue-900">{p.answer}</p>
    </section>
  );
}

const PILLAR_ICONS = [Building2, Fingerprint, Bot];
function What({ t }) {
  const w = t.what;
  return (
    <section id="what" className="scroll-mt-20 bg-slate-50 py-20">
      <div className="mx-auto max-w-7xl px-4 lg:px-8">
        <SectionTitle eyebrow={w.eyebrow} title={w.title} />
        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
          {w.pillars.map(([title, text], index) => {
            const Icon = PILLAR_ICONS[index];
            return (
              <div key={title} className="rounded-2xl border border-slate-200 bg-white p-6">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-700 text-white"><Icon size={24} /></span>
                <h3 className="mt-5 text-lg font-bold text-slate-900">{title}</h3>
                <p className="mt-2 leading-7 text-slate-600">{text}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const ROLE_ICONS = [GraduationCap, UsersRound, BookOpen, School, Landmark];
function Benefits({ t }) {
  const b = t.benefits;
  return (
    <section id="benefits" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-20 lg:px-8">
      <SectionTitle eyebrow={b.eyebrow} title={b.title} />
      <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {b.roles.map(([role, points, planned], index) => {
          const Icon = ROLE_ICONS[index];
          return (
            <div key={role} className={`rounded-2xl border p-6 ${planned ? "border-dashed border-slate-300 bg-slate-50" : "border-slate-200 bg-white"}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><Icon size={20} /></span><span className="text-lg font-bold text-slate-900">{role}</span></span>
                {planned && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">{b.planned}</span>}
              </div>
              <ul className="mt-4 space-y-2.5">
                {points.map((point) => <li key={point} className="flex gap-2 text-sm leading-6 text-slate-700"><CheckCircle2 size={16} className={`mt-1 shrink-0 ${planned ? "text-slate-400" : "text-emerald-600"}`} />{point}</li>)}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function How({ t }) {
  const h = t.how;
  return (
    <section id="how" className="scroll-mt-20 bg-slate-50 py-20">
      <div className="mx-auto max-w-7xl px-4 lg:px-8">
        <SectionTitle eyebrow={h.eyebrow} title={h.title} />
        <ol className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {h.steps.map(([title, text], index) => (
            <li key={title} className="rounded-2xl border border-slate-200 bg-white p-6">
              <span className="text-4xl font-extrabold text-blue-100">{String(index + 1).padStart(2, "0")}</span>
              <h3 className="mt-2 text-lg font-bold text-slate-900">{title}</h3>
              <p className="mt-2 text-sm leading-7 text-slate-600">{text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

const LIFELONG_ICONS = [Route, ArrowRightLeft, HeartPulse, Share2];
function Lifelong({ t }) {
  const l = t.lifelong;
  return (
    <section className="mx-auto max-w-7xl px-4 py-20 lg:px-8">
      <div className="grid gap-10 lg:grid-cols-[1fr_1.3fr] lg:items-start">
        <div>
          <SectionTitle eyebrow={l.eyebrow} title={l.title} text={l.text} />
          <p className="mt-6 inline-block rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 font-mono text-2xl font-bold tracking-wider text-emerald-800">BD-2026-7K3F-9Q2M</p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {l.points.map(([title, text], index) => {
            const Icon = LIFELONG_ICONS[index];
            return (
              <div key={title} className="rounded-2xl border border-slate-200 p-5">
                <Icon size={22} className="text-blue-700" />
                <h3 className="mt-3 font-bold text-slate-900">{title}</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600">{text}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

const NOW_ICONS = [GraduationCap, Fingerprint, BadgeCheck, Wallet, Briefcase, Layers];
function Now({ t }) {
  const n = t.now;
  return (
    <section id="now" className="scroll-mt-20 bg-slate-50 py-20">
      <div className="mx-auto max-w-7xl px-4 lg:px-8">
        <SectionTitle eyebrow={n.eyebrow} title={n.title} text={n.note} />
        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {n.groups.map(([title, items], index) => {
            const Icon = NOW_ICONS[index];
            return (
              <div key={title} className="rounded-2xl border border-slate-200 bg-white p-6">
                <h3 className="flex items-center gap-3 text-lg font-bold text-slate-900"><Icon size={20} className="text-blue-700" />{title}</h3>
                <ul className="mt-4 space-y-2">
                  {items.map((item) => <li key={item} className="flex gap-2 text-sm leading-6 text-slate-700"><CheckCircle2 size={16} className="mt-1 shrink-0 text-emerald-600" />{item}</li>)}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Assistant({ t }) {
  const a = t.ai;
  return (
    <section className="relative overflow-hidden bg-[#08172f] py-20">
      <div className="absolute -left-32 top-0 h-[420px] w-[420px] rounded-full bg-cyan-500/10 blur-[100px]" />
      <div className="relative mx-auto grid max-w-7xl gap-10 px-4 lg:grid-cols-2 lg:items-center lg:px-8">
        <SectionTitle eyebrow={a.eyebrow} title={a.title} text={a.text} dark />
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {a.points.map((point, index) => {
            const Icon = [Languages, Mic, UserRound, Lock][index];
            return <li key={point} className="rounded-2xl border border-white/10 bg-white/5 p-5 text-sm leading-7 text-slate-200"><Icon size={20} className="mb-2 text-cyan-300" />{point}</li>;
          })}
        </ul>
      </div>
    </section>
  );
}

function Security({ t }) {
  const s = t.security;
  return (
    <section className="mx-auto max-w-7xl px-4 py-20 lg:px-8">
      <SectionTitle eyebrow={s.eyebrow} title={s.title} />
      <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {s.items.map(([title, text]) => (
          <div key={title} className="rounded-2xl border border-slate-200 p-5">
            <ShieldCheck size={20} className="text-blue-700" />
            <h3 className="mt-3 font-bold text-slate-900">{title}</h3>
            <p className="mt-2 text-sm leading-7 text-slate-600">{text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

const STATUS_STYLE = { prototype: "bg-violet-50 text-violet-800", planned: "bg-amber-50 text-amber-800", ongoing: "bg-blue-50 text-blue-800" };
const FUTURE_ICONS = [ChartLine, Calculator, Landmark, UsersRound, Network, Rocket];
function Future({ t }) {
  const f = t.future;
  const al = f.allocator;
  const top = Math.max(...al.rows.map((row) => row[4]));
  return (
    <section id="future" className="scroll-mt-20 bg-slate-50 py-20">
      <div className="mx-auto max-w-7xl px-4 lg:px-8">
        <SectionTitle eyebrow={f.eyebrow} title={f.title} text={f.text} />
        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {f.items.map(([status, title, text], index) => {
            const Icon = FUTURE_ICONS[index];
            return (
              <div key={title} className="rounded-2xl border border-dashed border-slate-300 bg-white p-6">
                <div className="flex items-center justify-between gap-2">
                  <Icon size={22} className="text-blue-700" />
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[status]}`}>{f.status[status]}</span>
                </div>
                <h3 className="mt-4 text-lg font-bold text-slate-900">{title}</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600">{text}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-12 rounded-2xl border border-slate-200 bg-white p-6">
          <h3 className="flex items-center gap-3 text-xl font-bold text-slate-900"><Calculator size={22} className="text-blue-700" />{al.title}</h3>
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:items-stretch">
            <div className="rounded-xl bg-slate-50 p-4">
              <p className="text-sm font-semibold text-slate-800">{al.inputs}</p>
              <ul className="mt-2 space-y-1 text-sm text-slate-600">{al.inputList.map((item) => <li key={item}>• {item}</li>)}</ul>
            </div>
            <ChevronDown size={22} className="mx-auto self-center text-slate-400 md:-rotate-90" aria-hidden />
            <div className="rounded-xl bg-slate-50 p-4"><p className="text-sm font-semibold text-slate-800">{al.method}</p><p className="mt-2 text-sm leading-6 text-slate-600">{al.methodText}</p></div>
            <ChevronDown size={22} className="mx-auto self-center text-slate-400 md:-rotate-90" aria-hidden />
            <div className="rounded-xl bg-blue-50 p-4"><p className="text-sm font-semibold text-blue-900">{al.output}</p><p className="mt-2 text-sm leading-6 text-blue-900">{al.outputText}</p></div>
          </div>
          <p className="mt-6 text-xs font-semibold uppercase tracking-wide text-amber-700">{al.example}</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">{al.columns.map((column) => <th key={column} className="py-2 pr-3 font-semibold">{column}</th>)}</tr></thead>
              <tbody>
                {al.rows.map(([name, area, ratio, labs, score]) => (
                  <tr key={name} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 text-slate-800">{name}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{area}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{ratio}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{labs}</td>
                    <td className="w-48 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 rounded-r bg-blue-600" style={{ width: `${(score / top) * 100}%` }} aria-hidden />
                        <span className="font-semibold text-slate-900">{score}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function Faq({ t }) {
  const f = t.faq;
  return (
    <section className="mx-auto max-w-4xl px-4 py-20 lg:px-8">
      <SectionTitle eyebrow={f.eyebrow} title={f.title} center />
      <div className="mt-10 divide-y divide-slate-200 rounded-2xl border border-slate-200">
        {f.items.map(([question, answer]) => (
          <details key={question} className="group p-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-slate-900">
              {question}<ChevronDown size={18} className="shrink-0 text-slate-400 transition group-open:rotate-180" />
            </summary>
            <p className="mt-3 leading-7 text-slate-600">{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function Closing({ t }) {
  const c = t.cta;
  return (
    <section className="px-4 pb-20 lg:px-8">
      <div className="mx-auto max-w-6xl rounded-3xl bg-gradient-to-br from-blue-700 to-indigo-800 px-6 py-14 text-center">
        <h2 className="mx-auto max-w-3xl text-3xl font-extrabold leading-tight text-white md:text-4xl">{c.title}</h2>
        <p className="mx-auto mt-4 max-w-2xl leading-8 text-blue-100">{c.text}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/register" className="inline-flex items-center gap-2 rounded-xl bg-white px-7 py-4 text-sm font-bold text-blue-800 hover:bg-blue-50">{c.register} <ArrowRight size={18} /></Link>
          <Link href="/login" className="inline-flex items-center rounded-xl border border-white/30 px-7 py-4 text-sm font-semibold text-white hover:bg-white/10">{c.signIn}</Link>
        </div>
      </div>
    </section>
  );
}

function Footer({ t }) {
  return (
    <footer className="bg-[#07152e] px-4 py-10 text-slate-400 lg:px-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-700 text-white"><Fingerprint size={22} /></span>
          <div><p className="font-extrabold text-white">CERIMS</p><p className="text-xs">{t.footer.tagline}</p></div>
        </div>
        <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {t.footer.links.map(([href, label]) => (href.startsWith("#") ? <a key={href} href={href} className="hover:text-white">{label}</a> : <Link key={href} href={href} className="hover:text-white">{label}</Link>))}
        </nav>
      </div>
      <p className="mx-auto mt-8 max-w-7xl border-t border-white/10 pt-6 text-xs">© {new Date().getFullYear()} CERIMS</p>
    </footer>
  );
}

export default function Landing() {
  const lang = useSyncExternalStore(subscribe, readLang, () => "bn");
  const t = content[lang];
  // The pages that open from here (sign-in, register, the open library) start in the same language.
  useEffect(() => {
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      // Private windows may refuse storage; those pages then start in English.
    }
  }, [lang]);
  return (
    <main lang={lang === "bn" ? "bn" : "en"} style={lang === "bn" ? bnFont : undefined} className="min-h-screen overflow-x-hidden bg-white text-slate-900">
      <Header t={t} lang={lang} />
      <Hero t={t} />
      <Problem t={t} />
      <What t={t} />
      <Benefits t={t} />
      <How t={t} />
      <Lifelong t={t} />
      <Now t={t} />
      <Assistant t={t} />
      <Security t={t} />
      <Future t={t} />
      <PricingSection t={t.pricing} />
      <Faq t={t} />
      <Closing t={t} />
      <Footer t={t} />
    </main>
  );
}
