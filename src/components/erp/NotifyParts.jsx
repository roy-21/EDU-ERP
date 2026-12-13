"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { notifyApi } from "@/lib/notifyApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, TextField, ViewModal, dangerButton, formatDateTime, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

export const notifyCrumbs = [{ href: "/admin/notification", label: "Notification Center" }];
export const CHANNEL = {
  APP: { label: "In the app", path: "", about: "The bell at the top of every page. Reaches everyone who has an account." },
  EMAIL: { label: "Email", path: "email", about: "Goes to the email address in the person's account or record." },
  SMS: { label: "SMS", path: "sms", about: "Goes to the phone number in the person's account or record. An SMS holds the first 300 letters." },
  PUSH: { label: "Browser", path: "push", about: "Shows on a phone or computer even when no page is open. Each person switches it on once for each browser." },
  TELEGRAM: { label: "Telegram", path: "telegram", about: "Your own bot writes to the people who connected their Telegram." },
  WHATSAPP: { label: "WhatsApp", path: "whatsapp", about: "Your WhatsApp Business number writes to the phone number in the person's account or record." },
};
export const STATE = { SCHEDULED: ["Planned", "bg-blue-100 text-blue-900"], SENDING: ["Sending", "bg-amber-100 text-amber-900"], DONE: ["Sent", "bg-green-100 text-green-900"], CANCELLED: ["Stopped", "bg-slate-200 text-slate-800"] };
const REPEAT = { NONE: "", DAILY: "every day", WEEKLY: "every week", MONTHLY: "every month" };
const DELIVERY = { SENT: "Sent", FAILED: "Failed", SKIPPED: "Not reached", PENDING: "Waiting", SENDING: "Sending" };
export const StateBadge = ({ state }) => <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${STATE[state][1]}`}>{STATE[state][0]}</span>;

export function MessageView({ id, onClose, onChanged }) {
  const { can } = useMe();
  const load = useCallback(() => notifyApi.message(id), [id]);
  const { data: item, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const isGoing = item?.state === "SENDING";
  useEffect(() => {
    if (!isGoing) return undefined;
    const timer = setTimeout(reload, 2000);
    return () => clearTimeout(timer);
  }, [isGoing, item, reload]);
  const run = async (work) => { setBusy(true); setProblem(""); try { await work(); reload(); onChanged(); } catch (err) { setProblem(friendlyError(err)); } setBusy(false); };
  return (
    <ViewModal title={item?.title || "Message"} onClose={onClose} wide>
      <div className="space-y-4 text-sm text-slate-700">
        <ErrorBanner message={error || problem} />
        {item && <>
          <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-slate-800">{item.body}</p>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            <div><dt className="text-slate-500">To</dt><dd>{item.audienceLabel}</dd></div><div><dt className="text-slate-500">By</dt><dd>{item.channels.map((key) => CHANNEL[key].label).join(", ")}</dd></div>
            <div><dt className="text-slate-500">{item.state === "SCHEDULED" ? "Goes" : "Went"}</dt><dd>{formatDateTime(item.sendAt)}{item.repeat !== "NONE" ? `, ${REPEAT[item.repeat]} until ${item.repeatUntil}` : ""}</dd></div><div><dt className="text-slate-500">Written by</dt><dd>{item.by}</dd></div>
          </dl>
          <p role="status" className="flex flex-wrap items-center gap-3"><StateBadge state={item.state} />{item.state !== "SCHEDULED" && <span>{item.sent} sent, {item.failed} failed, {item.skipped} not reached{item.waiting ? `, ${item.waiting} waiting` : ""}</span>}</p>
          {can("notification.create") && <div className="flex flex-wrap gap-2">{["SCHEDULED", "SENDING"].includes(item.state) && <button disabled={busy} onClick={() => window.confirm(`Stop "${item.title}"?`) && run(() => notifyApi.cancel(id))} className={dangerButton}>Stop it</button>}{item.state === "DONE" && item.failed > 0 && <button disabled={busy} onClick={() => run(() => notifyApi.retry(id))} className={secondaryButton}>Try the failed ones again</button>}</div>}
          {item.deliveries.length > 0 && <DataTable columns={["Person", "Channel", "What became of it"]} hasRows minWidth="min-w-[480px]">{item.deliveries.map((row, index) => <tr key={index} className="border-b border-slate-100"><td className="px-4 py-2">{row.name || "No name"}</td><td className="px-4 py-2">{CHANNEL[row.channel].label}</td><td className={`px-4 py-2 ${row.status === "FAILED" ? "text-red-700" : "text-slate-600"}`}>{DELIVERY[row.status]}{row.note ? `: ${row.note}` : ""}</td></tr>)}</DataTable>}
          <p className="text-xs text-slate-500">&ldquo;Sent&rdquo; means the mail server or the gateway took the message. It does not prove that it was read.</p>
        </>}
      </div>
    </ViewModal>
  );
}

export function MessageList({ filters, empty = "No message yet." }) {
  const key = JSON.stringify(filters || {});
  const load = useCallback(() => notifyApi.messages(JSON.parse(key)), [key]);
  const { data, error, isLoading, reload } = useData(load);
  const [open, setOpen] = useState(null);
  return (
    <>
      <DataTable columns={["Message", "To", "Channels", "State", "Result", "When"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage={empty} hasRows={Boolean(data?.length)} minWidth="min-w-[860px]">
        {data?.map((item) => <tr key={item.id} className="border-b border-slate-100 align-top"><td className="px-4 py-3"><button onClick={() => setOpen(item.id)} className={`${linkButton} text-left`}>{item.title}</button></td><td className="px-4 py-3 text-slate-600">{item.audienceLabel}</td><td className="px-4 py-3 text-slate-600">{item.channels.map((channel) => CHANNEL[channel].label).join(", ")}</td><td className="px-4 py-3"><StateBadge state={item.state} />{item.repeat !== "NONE" && <span className="mt-1 block text-xs text-slate-500">{REPEAT[item.repeat]}</span>}</td><td className="px-4 py-3 text-slate-600">{item.state === "SCHEDULED" ? "—" : `${item.sent} sent${item.failed ? `, ${item.failed} failed` : ""}${item.skipped ? `, ${item.skipped} not reached` : ""}`}</td><td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(item.sendAt)}</td></tr>)}
      </DataTable>
      {open && <MessageView id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  );
}

function TelegramForm({ onClose, onSaved }) {
  const [token, setToken] = useState("");
  return <FormModal title="Connect a Telegram bot" submitLabel="Check and connect" onSubmit={async () => { await notifyApi.saveChannel("TELEGRAM", { token: token.trim() }); onSaved("Telegram is connected."); }} onClose={onClose}>
    <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600 sm:col-span-2"><li>In Telegram, write to @BotFather and send /newbot.</li><li>Give the bot your school&apos;s name.</li><li>Copy the token it gives you and paste it here. It is kept encrypted and never shown again.</li></ol>
    <TextField id="tg-token" label="Bot token *" value={token} maxLength={100} onChange={setToken} wide />
  </FormModal>;
}
function WhatsappForm({ settings, onClose, onSaved }) {
  const [form, setForm] = useState({ phoneNumberId: settings?.phoneNumberId || "", template: settings?.template || "", language: settings?.language || "en", token: "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  return <FormModal title="WhatsApp Business" onSubmit={async () => { await notifyApi.saveChannel("WHATSAPP", form); onSaved("WhatsApp is saved. Send a test to yourself."); }} onClose={onClose}>
    <p className="text-sm text-slate-600 sm:col-span-2">You need a WhatsApp Business account with Meta and an approved message template whose text has two places: {"{{1}}"} for the title and {"{{2}}"} for the message. Meta charges for each conversation.</p>
    <TextField id="wa-id" label="Phone number ID *" value={form.phoneNumberId} onChange={set("phoneNumberId")} /><TextField id="wa-template" label="Template name *" value={form.template} onChange={set("template")} />
    <TextField id="wa-language" label="Template language *" value={form.language} onChange={set("language")} /><TextField id="wa-token" label={settings ? "Access token (empty keeps the old one)" : "Access token *"} value={form.token} onChange={set("token")} />
  </FormModal>;
}

const WAY = {
  EMAIL: [["Where it is set up", "Email is set up on the server by the people who run the platform."]],
  SMS: [["Where it is set up", "An SMS gateway is set up on the server by the people who run the platform. Until then nobody is charged and nothing is sent."]],
  PUSH: [["Nothing to set up", "Each person opens My Account (students and guardians: Messages and Security in the portal) and presses \"Switch on in this browser\"."], ["Outside this computer", "Browsers allow this only on a site with https."]],
  TELEGRAM: [["How people connect", "Each person opens My Account (students and guardians: Messages and Security in the portal), presses \"Connect Telegram\" and sends the code to your bot."]],
  WHATSAPP: [["Who gets it", "Everyone with a phone number in the account or record that is on WhatsApp."]],
};
export function ChannelPage({ channel }) {
  const { can, isReady } = useMe();
  const { data, error, reload } = useData(notifyApi.channels);
  const [form, setForm] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  if (isReady && !can("notification.read")) return <NoAccess />;
  const meta = CHANNEL[channel], item = data?.find((entry) => entry.channel === channel), isOwn = ["TELEGRAM", "WHATSAPP"].includes(channel);
  const saved = (text) => { setForm(false); setMessage(text); reload(); };
  const run = async (work, text) => { setBusy(true); setProblem(""); setMessage(""); try { await work(); setMessage(text); reload(); } catch (err) { setProblem(friendlyError(err)); } setBusy(false); };
  return (
    <SystemShell title={`${meta.label}${channel === "PUSH" ? " messages" : ""}`} subtitle={meta.about} crumbs={notifyCrumbs} actions={can("notification.create") && item?.isReady ? <><button disabled={busy} onClick={() => run(() => notifyApi.test(channel), "The test was taken. Look at your own phone, browser or mailbox.")} className={secondaryButton}>Send a test to myself</button><Link href={`/admin/notification/send?channel=${channel}`} className={primaryButton}>Write a message</Link></> : null}>
      <ErrorBanner message={error || problem} />
      {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-900">{message}</p>}
      {item && (
        <section className={`rounded-xl border p-5 text-sm ${item.isReady ? "border-slate-200 bg-white text-slate-700" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="font-semibold">{item.isReady ? (channel === "TELEGRAM" ? `Connected to @${item.settings.botName}` : channel === "WHATSAPP" ? `Set up with the template "${item.settings.template}"` : "Set up") : "Not set up. Nothing can be sent this way yet."}</p>
            {isOwn && can("notification.update") && <span className="flex flex-wrap gap-2"><button onClick={() => setForm(true)} className={item.isReady ? secondaryButton : primaryButton}>{item.isReady ? "Change" : "Set up"}</button>{item.isReady && <button disabled={busy} onClick={() => window.confirm(`Take away ${meta.label}? Nothing more is sent this way.`) && run(() => notifyApi.removeChannel(channel), `${meta.label} was taken away.`)} className={dangerButton}>Take away</button>}</span>}
          </div>
          {(channel === "TELEGRAM" || channel === "PUSH") && item.isReady && <p className="mt-2">{item.connected} {item.connected === 1 ? "person has" : "people have"} switched it on.</p>}
          <dl className="mt-3 space-y-2">{WAY[channel].map(([title, text]) => <div key={title}><dt className="font-medium">{title}</dt><dd>{text}</dd></div>)}</dl>
          <p className="mt-3">Last 30 days: {item.sent} sent, {item.failed} failed, {item.skipped} not reached.</p>
        </section>
      )}
      <section className="rounded-xl border border-slate-200 bg-white"><h2 className="p-5 pb-3 font-semibold text-slate-800">Messages sent this way</h2><MessageList filters={{ channel }} /></section>
      {form && (channel === "TELEGRAM" ? <TelegramForm onClose={() => setForm(false)} onSaved={saved} /> : <WhatsappForm settings={item?.settings} onClose={() => setForm(false)} onSaved={saved} />)}
    </SystemShell>
  );
}
