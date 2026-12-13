"use client";

import { useEffect, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";

// What the approver grants: the dates (the leave starts on the first and ends by itself after the
// last, when the person gets questions again) and whether it covers every responsibility or only
// some question categories.

const inputClass = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";
const dayAfter = (value) => {
  const day = new Date(`${value}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
};
const daysBetween = (start, end) => Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / 86_400_000) + 1;

export default function LeaveApprovalFields({ value, onChange, categoryNames }) {
  const [categories, setCategories] = useState([]);
  useEffect(() => {
    assistantApi.categories().then((list) => {
      setCategories(list);
      // The application only names the categories asked for; turn names into ids once.
      if (categoryNames?.length && !value.categoryIds?.length) {
        onChange({ ...value, categoryIds: list.filter((item) => categoryNames.includes(item.name)).map((item) => item.id) });
      }
    }).catch(() => setCategories([]));
    // Runs once: the names come from the application as it was submitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = (changes) => onChange({ ...value, ...changes });
  const ids = value.categoryIds || [];
  const valid = value.startDate && value.endDate && value.endDate >= value.startDate;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-slate-700">Leave from
          <input type="date" value={value.startDate} onChange={(e) => set({ startDate: e.target.value })} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">Leave until (last day)
          <input type="date" value={value.endDate} min={value.startDate} onChange={(e) => set({ endDate: e.target.value })} className={inputClass} />
        </label>
      </div>
      {valid ? (
        <p className="rounded-lg bg-white p-2 text-sm text-slate-700">
          {daysBetween(value.startDate, value.endDate)} day{daysBetween(value.startDate, value.endDate) === 1 ? "" : "s"} of leave. No new questions go to them from <span className="font-medium">{value.startDate}</span>;
          the leave ends by itself and they are active again on <span className="font-medium">{dayAfter(value.endDate)}</span>.
        </p>
      ) : <p className="text-sm text-red-700">The last day must be on or after the first day.</p>}

      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1 font-medium text-slate-700">Leave covers</legend>
        <label className="flex items-start gap-2">
          <input type="radio" checked={value.scope === "FULL"} onChange={() => set({ scope: "FULL" })} className="mt-1" />
          <span><span className="font-medium">All responsibilities</span><span className="block text-slate-500">They get no forwarded questions at all.</span></span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" checked={value.scope === "CATEGORY"} onChange={() => set({ scope: "CATEGORY" })} className="mt-1" />
          <span><span className="font-medium">Only some categories</span><span className="block text-slate-500">They keep getting questions of the other categories.</span></span>
        </label>
        {value.scope === "CATEGORY" && (
          <div className="ml-6 flex flex-wrap gap-3">
            {categories.length === 0 && <span className="text-slate-500">No question categories are set up.</span>}
            {categories.map((category) => (
              <label key={category.id} className="flex items-center gap-2">
                <input type="checkbox" checked={ids.includes(category.id)}
                  onChange={() => set({ categoryIds: ids.includes(category.id) ? ids.filter((item) => item !== category.id) : [...ids, category.id] })} />
                {category.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </div>
  );
}

export const leaveApprovalReady = (value) =>
  Boolean(value.startDate && value.endDate && value.endDate >= value.startDate && (value.scope === "FULL" || (value.categoryIds || []).length > 0));
