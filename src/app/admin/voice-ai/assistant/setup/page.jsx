"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, dangerButton, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { CRUMBS, Notice, Pill, SectionTabs } from "../_components/assistantUi";

// Who answers the questions the assistant cannot: question categories, the people of each
// (picked from the institution's roles), their workload limit, and how they are reached. A
// question goes to the eligible person of its category with the fewest open questions.

const CHANNELS = [
  ["SMS", "SMS"],
  ["EMAIL", "Email"],
  ["CALL", "Call forwarding"],
  ["PANEL", "Their CERIMS panel"],
];

function CategoryPicker({ categories, value, onChange }) {
  if (categories.length === 0) return <p className="text-sm text-slate-500">No categories yet — add them under Question categories.</p>;
  return (
    <div className="flex flex-wrap gap-3">
      {categories.map((category) => (
        <label key={category.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.includes(category.id)}
            onChange={() => onChange(value.includes(category.id) ? value.filter((item) => item !== category.id) : [...value, category.id])} />
          {category.name}{category.isActive ? "" : " (off)"}
        </label>
      ))}
    </div>
  );
}

function CategoryForm({ category, onClose, onDone }) {
  const [form, setForm] = useState(() => ({
    name: category?.name || "", description: category?.description || "", keywords: (category?.keywords || []).join(", "),
    deadlineHours: category?.deadlineHours ?? "", isActive: category ? category.isActive : true,
  }));
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  return (
    <FormModal title={category ? `Edit ${category.name}` : "Add a question category"} submitDisabled={!form.name.trim() || !form.keywords.trim()} onClose={onClose}
      onSubmit={async () => {
        if (category) await assistantApi.updateCategory(category.id, form);
        else await assistantApi.createCategory(form);
        onDone(category ? "Saved." : "Added. Questions with these words now go to this category's people.");
      }}>
      <div>
        <label htmlFor="k-name" className="mb-1 block text-sm font-medium text-slate-700">Name *</label>
        <input id="k-name" value={form.name} onChange={set("name")} maxLength={80} placeholder="e.g. Meals" className={inputClass} />
      </div>
      <div>
        <label htmlFor="k-deadline" className="mb-1 block text-sm font-medium text-slate-700">Answer within (hours)</label>
        <input id="k-deadline" type="number" min="1" max="2160" value={form.deadlineHours} onChange={set("deadlineHours")} placeholder="No deadline" className={inputClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="k-words" className="mb-1 block text-sm font-medium text-slate-700">Keywords *</label>
        <input id="k-words" value={form.keywords} onChange={set("keywords")} placeholder="e.g. meal, breakfast, dinner, খাবার" className={inputClass} />
        <p className="mt-1 text-xs text-slate-500">Comma separated. A question containing them belongs to this category.</p>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="k-desc" className="mb-1 block text-sm font-medium text-slate-700">Description</label>
        <input id="k-desc" value={form.description} onChange={set("description")} maxLength={300} className={inputClass} />
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active</label>
    </FormModal>
  );
}

// Pick roles from Role & Permission Management, then people holding them.
function FromRolesForm({ categories, onClose, onDone }) {
  const load = useCallback(() => assistantApi.roles(), []);
  const roles = useData(load);
  const [picked, setPicked] = useState([]);
  const [people, setPeople] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [categoryIds, setCategoryIds] = useState([]);
  const [capacity, setCapacity] = useState("");
  const [problem, setProblem] = useState("");
  const toggleRole = async (id) => {
    const next = picked.includes(id) ? picked.filter((item) => item !== id) : [...picked, id];
    setPicked(next);
    setChosen([]);
    setProblem("");
    try {
      setPeople(next.length ? await assistantApi.staffOfRoles(next, "") : []);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <FormModal title="Add responsible persons from roles" submitLabel={`Add ${chosen.length || ""} ${chosen.length === 1 ? "person" : "people"}`} submitDisabled={chosen.length === 0} onClose={onClose}
      onSubmit={async () => {
        const result = await assistantApi.addResponsibleUsers({ userIds: chosen, categoryIds, capacity });
        const skipped = result.skipped.map((item) => `${item.name || item.userId}: ${item.reason}`).join(" ");
        onDone(`Added ${result.added}.${skipped ? ` Skipped — ${skipped}` : ""}`);
      }}>
      {problem && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{problem}</p>}
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">1. Roles</legend>
        <div className="flex flex-wrap gap-3">
          {(roles.data || []).map((role) => (
            <label key={role.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={picked.includes(role.id)} onChange={() => toggleRole(role.id)} />{role.name} <span className="text-slate-400">({role.activeUsers})</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">2. People</legend>
        {people.length === 0 ? <p className="text-sm text-slate-500">Pick a role to see its active users.</p> : (
          <ul className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
            {people.map((person) => (
              <li key={person.id}>
                <label className={`flex items-start gap-2 text-sm ${person.canAnswer && !person.isResponsible ? "" : "text-slate-400"}`}>
                  <input type="checkbox" disabled={!person.canAnswer || person.isResponsible} checked={chosen.includes(person.id)} className="mt-0.5"
                    onChange={() => setChosen(chosen.includes(person.id) ? chosen.filter((item) => item !== person.id) : [...chosen, person.id])} />
                  <span>{person.name} · {person.roleName}
                    {!person.canAnswer && <span className="block text-xs">Cannot receive forwarded questions — give their role that permission first.</span>}
                    {person.isResponsible && <span className="block text-xs">Already a responsible person.</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">3. Categories they answer</legend>
        <CategoryPicker categories={categories} value={categoryIds} onChange={setCategoryIds} />
      </fieldset>
      <div>
        <label htmlFor="r-cap" className="mb-1 block text-sm font-medium text-slate-700">Most open questions at once</label>
        <input id="r-cap" type="number" min="1" max="1000" value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="No limit" className={inputClass} />
      </div>
      <p className="text-xs text-slate-500 sm:col-span-2">They answer in their CERIMS panel (My Workspace). Edit a person later to add SMS or email.</p>
    </FormModal>
  );
}

function ContactForm({ contact, staff, categories, onClose, onDone }) {
  const [form, setForm] = useState(() => ({
    name: contact?.name || "",
    title: contact?.title || "",
    phone: contact?.phone || "",
    email: contact?.email || "",
    userId: contact?.userId || "",
    topics: (contact?.topics || []).join(", "),
    categoryIds: contact?.categoryIds || [],
    capacity: contact?.capacity ?? "",
    channels: contact?.channels || ["EMAIL"],
    isDefault: contact?.isDefault || false,
    isActive: contact ? contact.isActive : true,
  }));
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const toggle = (channel) => setForm({ ...form, channels: form.channels.includes(channel) ? form.channels.filter((item) => item !== channel) : [...form.channels, channel] });
  const pickUser = (event) => {
    const user = staff.find((item) => item.id === event.target.value);
    setForm({ ...form, userId: event.target.value, name: form.name || user?.name || "", email: form.email || user?.email || "", phone: form.phone || user?.phone || "" });
  };

  return (
    <FormModal title={contact ? `Edit ${contact.name}` : "Add a responsible person"} submitDisabled={!form.name.trim() || form.channels.length === 0} onClose={onClose}
      onSubmit={async () => {
        const body = { ...form, userId: form.userId || null };
        if (contact) await assistantApi.updateContact(contact.id, body);
        else await assistantApi.createContact(body);
        onDone(contact ? "Saved." : "Added. Questions of their categories now go to them.");
      }}>
      <div>
        <label htmlFor="c-user" className="mb-1 block text-sm font-medium text-slate-700">CERIMS user (optional)</label>
        <select id="c-user" value={form.userId} onChange={pickUser} className={inputClass}>
          <option value="">Not a user (SMS / email only)</option>
          {staff.map((user) => <option key={user.id} value={user.id} disabled={!user.canAnswer}>{user.name} ({user.roleName}){user.canAnswer ? "" : " — no permission"}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="c-name" className="mb-1 block text-sm font-medium text-slate-700">Name *</label>
        <input id="c-name" value={form.name} onChange={set("name")} maxLength={150} className={inputClass} />
      </div>
      <div>
        <label htmlFor="c-title" className="mb-1 block text-sm font-medium text-slate-700">Role / title</label>
        <input id="c-title" value={form.title} onChange={set("title")} maxLength={150} placeholder="e.g. Hostel Warden" className={inputClass} />
      </div>
      <div>
        <label htmlFor="c-phone" className="mb-1 block text-sm font-medium text-slate-700">Phone</label>
        <input id="c-phone" value={form.phone} onChange={set("phone")} maxLength={30} placeholder="01XXXXXXXXX" className={inputClass} />
      </div>
      <div>
        <label htmlFor="c-email" className="mb-1 block text-sm font-medium text-slate-700">Email</label>
        <input id="c-email" type="email" value={form.email} onChange={set("email")} maxLength={255} className={inputClass} />
      </div>
      <div>
        <label htmlFor="c-cap" className="mb-1 block text-sm font-medium text-slate-700">Most open questions at once</label>
        <input id="c-cap" type="number" min="1" max="1000" value={form.capacity} onChange={set("capacity")} placeholder="No limit" className={inputClass} />
      </div>
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">Categories</legend>
        <CategoryPicker categories={categories} value={form.categoryIds} onChange={(categoryIds) => setForm({ ...form, categoryIds })} />
      </fieldset>
      <div className="sm:col-span-2">
        <label htmlFor="c-topics" className="mb-1 block text-sm font-medium text-slate-700">Extra topics (for questions of no category)</label>
        <input id="c-topics" value={form.topics} onChange={set("topics")} placeholder="e.g. hostel, seat, হোস্টেল" className={inputClass} />
      </div>
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">Reach them by *</legend>
        <div className="flex flex-wrap gap-4">
          {CHANNELS.map(([value, label]) => (
            <label key={value} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.channels.includes(value)} onChange={() => toggle(value)} /> {label}</label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} /> Fallback when nobody else can take a question</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active</label>
    </FormModal>
  );
}

function SettingsForm({ settings, canSave, onDone }) {
  const [form, setForm] = useState({ ...settings, defaultDeadlineHours: settings.defaultDeadlineHours ?? "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <form className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setError("");
        try {
          await assistantApi.saveSettings(form);
          onDone("Settings saved.");
        } catch (err) {
          setError(friendlyError(err));
        } finally {
          setSaving(false);
        }
      }}>
      <div>
        <label htmlFor="s-tz" className="mb-1 block text-sm font-medium text-slate-700">Time zone</label>
        <input id="s-tz" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} className={inputClass} />
        <p className="mt-1 text-xs text-slate-500">Used for &ldquo;today&rdquo; in live answers and for leave dates.</p>
      </div>
      <div>
        <label htmlFor="s-conf" className="mb-1 block text-sm font-medium text-slate-700">How sure before answering</label>
        <select id="s-conf" value={String(form.minConfidence)} onChange={(e) => setForm({ ...form, minConfidence: Number(e.target.value) })} className={inputClass}>
          <option value="0.5">Lenient (0.5)</option><option value="0.6">Balanced (0.6)</option><option value="0.75">Strict (0.75)</option><option value="0.9">Very strict (0.9)</option>
        </select>
      </div>
      <div>
        <label htmlFor="s-mail" className="mb-1 block text-sm font-medium text-slate-700">Admin email</label>
        <input id="s-mail" type="email" value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} className={inputClass} />
      </div>
      <div>
        <label htmlFor="s-deadline" className="mb-1 block text-sm font-medium text-slate-700">Default deadline (hours)</label>
        <input id="s-deadline" type="number" min="1" max="2160" value={form.defaultDeadlineHours} onChange={(e) => setForm({ ...form, defaultDeadlineHours: e.target.value })} placeholder="No deadline" className={inputClass} />
        <p className="mt-1 text-xs text-slate-500">For categories without their own.</p>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="s-leave" className="mb-1 block text-sm font-medium text-slate-700">When someone&rsquo;s leave starts, their open questions…</label>
        <select id="s-leave" value={form.leavePolicy} onChange={(e) => setForm({ ...form, leavePolicy: e.target.value })} className={inputClass}>
          <option value="REASSIGN">move to the least-loaded other person</option>
          <option value="KEEP">stay with them (only new questions skip them)</option>
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-red-700 sm:col-span-3">{error}</p>}
      {canSave && <button type="submit" disabled={saving} className={`${primaryButton} disabled:opacity-60`}>{saving ? "Saving…" : "Save settings"}</button>}
    </form>
  );
}

export default function SetupPage() {
  const { can, isReady } = useMe();
  const allowed = can("voice-ai.manage_escalations");
  const load = useCallback(() => (allowed
    ? Promise.all([assistantApi.contacts(), assistantApi.staff(""), assistantApi.settings(), assistantApi.categories()])
    : Promise.resolve([[], [], null, []])), [allowed]);
  const { data, error, isLoading, reload } = useData(load);
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [contacts, staff, settings, categories] = data || [[], [], null, []];

  if (!isReady) return null;
  if (!allowed) return <NoAccess />;
  const done = (text) => {
    setForm(null);
    setNotice(text);
    reload();
  };
  const remove = async (work, name) => {
    if (!window.confirm(`Remove ${name}?`)) return;
    try {
      await work();
      done("Removed.");
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const categoryName = (id) => categories.find((category) => category.id === id)?.name || "—";

  return (
    <SystemShell title="Responsible Persons" crumbs={CRUMBS} subtitle="Who answers the questions the assistant cannot. Each question goes to the eligible person of its category with the fewest open questions."
      actions={(
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setForm({ kind: "roles" })} className={primaryButton}>Add from roles</button>
          <button onClick={() => setForm({ kind: "contact", contact: null })} className={secondaryButton}>Add outside person</button>
        </div>
      )}>
      <SectionTabs can={can} />
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      <Notice text={notice} />

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-800">Question categories</h2>
          <button onClick={() => setForm({ kind: "category", category: null })} className={linkButton}>+ Add category</button>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-1">
          <DataTable columns={["Category", "Keywords", "Deadline", "People", ""]} isLoading={isLoading} hasRows={categories.length > 0} minWidth="min-w-[640px]"
            emptyMessage="No categories. Without them, questions go by each person's topics, or to the fallback person.">
            {categories.map((category) => (
              <tr key={category.id} className="border-b border-slate-100 align-top">
                <td className="px-4 py-3 font-medium text-slate-800">{category.name}{!category.isActive && <span className="ml-2"><Pill>Off</Pill></span>}<span className="block text-xs font-normal text-slate-500">{category.description}</span></td>
                <td className="max-w-sm px-4 py-3 text-slate-600">{category.keywords.join(", ")}</td>
                <td className="px-4 py-3 text-slate-600">{category.deadlineHours ? `${category.deadlineHours} h` : "—"}</td>
                <td className="px-4 py-3">{category.people ? category.people : <Pill tone="amber">Nobody</Pill>}</td>
                <td className="px-4 py-3">
                  <div className="flex gap-3">
                    <button onClick={() => setForm({ kind: "category", category })} className={linkButton}>Edit</button>
                    <button onClick={() => remove(() => assistantApi.removeCategory(category.id), category.name)} className={dangerButton}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
          </DataTable>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-bold text-slate-800">People</h2>
        {!isLoading && contacts.length === 0 && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Nobody is set up yet, so every unanswered question waits for an admin. Add people from roles, and mark one as the fallback.</p>
        )}
        <div className="rounded-xl border border-slate-200 bg-white p-1">
          <DataTable columns={["Person", "Categories", "Load", "Reached by", "Status", ""]} isLoading={isLoading} hasRows={contacts.length > 0} emptyMessage="No responsible persons yet.">
            {contacts.map((contact) => (
              <tr key={contact.id} className="border-b border-slate-100 align-top">
                <td className="px-4 py-3">
                  <span className="font-medium text-slate-800">{contact.name}</span>
                  <span className="block text-xs text-slate-500">{[contact.userRole || (contact.userId ? "" : "Outside person"), contact.title, contact.phone].filter(Boolean).join(" · ")}</span>
                </td>
                <td className="max-w-xs px-4 py-3 text-slate-700">
                  {contact.isDefault && <Pill tone="blue">Fallback</Pill>} {contact.categoryIds.map(categoryName).join(", ")}
                  {contact.topics.length > 0 && <span className="block text-xs text-slate-500">Topics: {contact.topics.join(", ")}</span>}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-700">{contact.openCount ?? 0} open{contact.capacity ? ` / ${contact.capacity}` : ""}</td>
                <td className="px-4 py-3 text-slate-700">{contact.channels.map((channel) => CHANNELS.find(([value]) => value === channel)?.[1] || channel).join(", ")}</td>
                <td className="px-4 py-3">
                  {contact.problem ? <Pill tone={contact.onLeave ? "blue" : "amber"} title={contact.problem}>{contact.onLeave ? "On leave" : "Not receiving"}</Pill> : <Pill tone="green">Receiving</Pill>}
                  {contact.problem && <span className="mt-1 block max-w-[14rem] text-xs text-slate-500">{contact.problem}</span>}
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-3">
                    <button onClick={() => setForm({ kind: "contact", contact })} className={linkButton}>Edit</button>
                    <button onClick={() => remove(() => assistantApi.removeContact(contact.id), contact.name)} className={dangerButton}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
          </DataTable>
        </div>
        <p className="text-xs text-slate-500">
          Only users whose role (or own permissions) include &ldquo;Receive forwarded questions&rdquo; can be responsible persons.
          {can("system.manage_roles") && <> Set that in <Link href="/admin/system/role-permission" className="font-medium text-blue-600">Roles &amp; Permissions</Link>.</>}
        </p>
      </section>

      <h2 className="font-bold text-slate-800">Settings</h2>
      {settings && <SettingsForm key={settings.updatedAt || "new"} settings={settings} canSave={can("voice-ai.manage_settings", "voice-ai.manage_escalations")} onDone={done} />}
      {form?.kind === "contact" && <ContactForm contact={form.contact} staff={staff} categories={categories} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === "category" && <CategoryForm category={form.category} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === "roles" && <FromRolesForm categories={categories} onClose={() => setForm(null)} onDone={done} />}
    </SystemShell>
  );
}
