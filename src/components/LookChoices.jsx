"use client";

import { chooseLanguage, chooseTheme, useLook } from "@/lib/look";

const THEMES = [["light", "Light"], ["dark", "Dark"], ["system", "As the device"]];
const LANGUAGES = [["en", "English"], ["bn", "বাংলা"]];

function Choice({ label, value, options, onChange }) {
  return (
    <fieldset>
      <legend className="mb-1 text-xs font-medium text-slate-600">{label}</legend>
      <div translate={options === LANGUAGES ? "no" : undefined} className="inline-flex flex-wrap rounded-lg border border-slate-300 p-0.5">
        {options.map(([key, text]) => (
          <button key={key} type="button" aria-pressed={value === key} onClick={() => value !== key && onChange(key)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${value === key ? "bg-blue-600 text-white" : "text-slate-700 hover:bg-slate-100"}`}>{text}</button>
        ))}
      </div>
    </fieldset>
  );
}

// A language is written in itself, whatever language the page is in.
// A person's own theme and language on this device, where their institution allows it.
export default function LookChoices() {
  const { theme, allowTheme, language, allowLanguage } = useLook();
  if (!allowTheme && !allowLanguage) return null;
  return (
    <div className="flex flex-wrap gap-4">
      {allowTheme && <Choice label="Theme" value={theme} options={THEMES} onChange={chooseTheme} />}
      {allowLanguage && <Choice label="Language" value={language} options={LANGUAGES} onChange={chooseLanguage} />}
    </div>
  );
}

// On pages one opens without signing in. isOver: it lies on the page's own dark or grey frame.
export function LanguageBar({ isOver }) {
  const { language, allowLanguage } = useLook();
  if (!allowLanguage) return null;
  return (
    <div className={`flex justify-end print:hidden ${isOver ? "absolute right-3 top-3 z-20" : "bg-slate-50 px-4 pt-3"}`}>
      <div role="group" aria-label="Language" translate="no" className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
        {LANGUAGES.map(([key, text]) => (
          <button key={key} type="button" lang={key} aria-pressed={language === key} onClick={() => language !== key && chooseLanguage(key)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${language === key ? "bg-blue-600 text-white" : "text-slate-700 hover:bg-slate-100"}`}>{text}</button>
        ))}
      </div>
    </div>
  );
}

// The same, as a card on the account pages. Nothing to choose, no card.
export function LookCard() {
  const { allowTheme, allowLanguage } = useLook();
  if (!allowTheme && !allowLanguage) return null;
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="font-bold text-slate-800">How CERIMS looks</h2>
        <p className="text-sm text-slate-600">Only for you, on this device.</p>
      </div>
      <LookChoices />
    </section>
  );
}
