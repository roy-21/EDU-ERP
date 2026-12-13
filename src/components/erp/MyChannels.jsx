"use client";

import { useState, useSyncExternalStore } from "react";
import { notifyApi } from "@/lib/notifyApi";
import { ErrorBanner, formatDateTime, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
const nothing = () => () => {};
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && window.isSecureContext;
const browserName = () => { const agent = navigator.userAgent; return `${/Edg/.test(agent) ? "Edge" : /OPR/.test(agent) ? "Opera" : /Chrome/.test(agent) ? "Chrome" : /Firefox/.test(agent) ? "Firefox" : /Safari/.test(agent) ? "Safari" : "Browser"} on ${/Android/.test(agent) ? "Android" : /iPhone|iPad/.test(agent) ? "iPhone or iPad" : /Windows/.test(agent) ? "Windows" : /Mac/.test(agent) ? "Mac" : "a computer"}`; };

// Where this person also wants messages: this browser, and Telegram when the institution has a bot.
export default function MyChannels() {
  const { data: loaded, error } = useData(notifyApi.me);
  const [fresh, setFresh] = useState(null);
  const [code, setCode] = useState(null);
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const able = useSyncExternalStore(nothing, canPush, () => true);
  const data = fresh || loaded;
  const run = async (work) => { setBusy(true); setProblem(""); setMessage(""); try { await work(); } catch (err) { setProblem(friendlyError(err)); } setBusy(false); };
  const switchOn = () => run(async () => {
    if (!data) return;
    if ((await Notification.requestPermission()) !== "granted") throw new Error("The browser did not allow messages. Allow notifications for this site in the browser's settings.");
    await navigator.serviceWorker.register("/sw.js");
    const worker = await navigator.serviceWorker.ready;
    const key = bytes(data.pushKey), old = await worker.pushManager.getSubscription();
    // Made for another institution or an older key: start again.
    if (old && (!old.options.applicationServerKey || new Uint8Array(old.options.applicationServerKey).some((byte, index) => byte !== key[index]))) await old.unsubscribe();
    const own = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const { endpoint, keys } = own.toJSON();
    setFresh(await notifyApi.addBrowser({ endpoint, keys, label: browserName() }));
    setMessage("This browser now shows messages, even when no page is open.");
  });
  const remove = (link) => run(async () => {
    setFresh(await notifyApi.removeLink(link.id));
    if (link.channel === "PUSH" && link.label === browserName()) await (await (await navigator.serviceWorker?.getRegistration("/"))?.pushManager.getSubscription())?.unsubscribe();
  });
  const check = () => run(async () => {
    const result = await notifyApi.telegramCheck();
    setFresh(result);
    if (result.links.some((link) => link.channel === "TELEGRAM")) { setCode(null); setMessage("Telegram is connected."); } else throw new Error("The bot has not got your code yet. Press Start in Telegram, then check again.");
  });
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
      <div><h2 className="font-semibold text-slate-800">Where you get messages</h2><p className="mt-1 text-slate-600">Messages always show under the bell. You may also get them here:</p></div>
      <ErrorBanner message={error || problem} />
      {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-green-900">{message}</p>}
      {data?.links.length > 0 && <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">{data.links.map((link) => <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"><span>{link.channel === "PUSH" ? "Browser" : "Telegram"}: {link.label} <span className="text-slate-500">since {formatDateTime(link.since)}</span></span><button disabled={busy} onClick={() => remove(link)} aria-label={`Remove ${link.label}`} className={linkButton}>Remove</button></li>)}</ul>}
      <div className="flex flex-wrap gap-2">
        <button onClick={switchOn} disabled={busy || !data || !able} className={`${primaryButton} disabled:opacity-50`}>Switch on in this browser</button>
        {data?.telegramBot && !code && <button onClick={() => run(async () => setCode(await notifyApi.telegramCode()))} disabled={busy} className={secondaryButton}>Connect Telegram</button>}
      </div>
      {!able && <p className="text-slate-500">This browser cannot show messages here. It needs a site with https and a browser that allows notifications. On an iPhone, first add this site to the home screen.</p>}
      {code && <div className="space-y-3 rounded-lg bg-slate-50 p-4"><p>1. Open the bot and press Start. If it asks for a text, send: <strong className="font-mono">/start {code.code}</strong></p><p><a href={code.url} target="_blank" rel="noopener noreferrer" className={`${secondaryButton} inline-block`}>Open @{code.bot}</a></p><p>2. Then come back here.</p><button onClick={check} disabled={busy} className={primaryButton}>I have pressed Start</button></div>}
    </section>
  );
}
