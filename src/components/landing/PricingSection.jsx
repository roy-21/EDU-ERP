"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { tenancyApi } from "@/lib/identityServices";

const taka = (value) => `৳${Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

// Prices come from the server, so the page always shows what sign-up will charge.
// t holds the section's words in the page's language.
export default function PricingSection({ t }) {
  const [plans, setPlans] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    tenancyApi.plans().then(setPlans).catch(() => setFailed(true));
  }, []);

  const core = (plans || []).filter((item) => item.isCore);
  const optional = (plans || []).filter((item) => !item.isCore);
  const categories = [...new Set(optional.map((item) => item.category))];

  return (
    <section id="pricing" className="scroll-mt-20 bg-white py-20">
      <div className="mx-auto max-w-7xl px-5 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-bold uppercase tracking-wider text-blue-700">{t.eyebrow}</p>
          <h2 className="mt-3 text-3xl font-extrabold text-slate-900 md:text-4xl">{t.title}</h2>
          <p className="mt-4 leading-7 text-slate-600">{t.text(core.length ? core.map((item) => item.name).join(", ") : t.coreFallback)}</p>
        </div>

        {failed && <p className="mt-10 text-center text-sm text-slate-500">{t.failed}</p>}
        {!plans && !failed && <p className="mt-10 text-center text-sm text-slate-500">{t.loading}</p>}

        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {categories.map((category) => (
            <div key={category} className="rounded-2xl border border-slate-200 p-6">
              <h3 className="font-bold text-slate-900">{category}</h3>
              <ul className="mt-4 space-y-3">
                {optional.filter((item) => item.category === category).map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-slate-700">{item.icon} {item.name}</span>
                    <span className="whitespace-nowrap font-semibold text-slate-900">{taka(item.monthlyPrice)}<span className="text-xs font-normal text-slate-500">{t.perMonth}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {plans && (
          <div className="mt-12 text-center">
            <Link href="/register" className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-7 py-4 text-sm font-bold text-white shadow-lg shadow-blue-200 hover:bg-blue-800">
              {t.cta}
            </Link>
            <p className="mt-3 text-xs text-slate-500">{t.review}</p>
          </div>
        )}
      </div>
    </section>
  );
}
