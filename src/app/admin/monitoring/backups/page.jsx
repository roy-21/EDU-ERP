"use client";

import { useEffect, useState } from "react";
import { DataTable, ErrorBanner, formatDateTime, friendlyError, primaryButton } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { useMe } from "@/lib/useMe";
import { Facts, LoadState, MonitoringShell, Note, Panel, State, between, bytes, useLiveData } from "../_components/monitoringUi";

const STATES = {
  RUNNING: ["blue", "Being made"], DONE: ["green", "Good"], FAILED: ["red", "Failed"],
  STOPPED: ["amber", "Server stopped"], DELETED: ["slate", "Deleted, too old"], MISSING: ["red", "File is missing"],
};

function Health({ data }) {
  if (!data.enabled) return <State tone="amber">Switched off</State>;
  if (data.inTrouble) return <State tone="red">Needs a look</State>;
  return <State tone={data.lastGoodAt ? "green" : "slate"}>{data.lastGoodAt ? "Working" : "None yet"}</State>;
}

function MakeNow({ running, onStarted }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = async () => {
    setBusy(true);
    setError("");
    try {
      await monitoringApi.makeBackup();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
      onStarted();
    }
  };
  // A backup takes seconds or minutes, so the page looks more often until it is over.
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(onStarted, 3000);
    return () => clearInterval(timer);
  }, [running, onStarted]);
  return (
    <div className="text-right">
      <button onClick={start} disabled={busy || running} className={primaryButton}>{running ? "Making a backup..." : "Back up now"}</button>
      <ErrorBanner message={error} />
    </div>
  );
}

function Summary({ data, reload, mayMake }) {
  return (
    <Panel title="Daily backup" note={data.enabled ? `The whole database, with every uploaded file, is copied every day at ${data.at} (Dhaka time). If the server is off then, it is copied when the server starts.` : "Nobody makes a copy of the database. Set BACKUP_ENABLED=true on the server to switch it on."}
      actions={<div className="flex flex-wrap items-center gap-3"><Health data={data} />{data.whole && mayMake && <MakeNow running={data.running} onStarted={reload} />}</div>}>
      {data.trouble && <p role="alert" className="mb-4 break-words rounded-lg bg-red-50 p-3 text-sm text-red-800">{data.trouble}</p>}
      {!data.whole && data.inTrouble && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">The platform&apos;s own people have to look at this.</p>}
      <Facts items={[
        ["Last good backup", data.lastGoodAt ? formatDateTime(data.lastGoodAt) : "None yet"],
        ["Kept for", `${data.keepDays} days`, data.whole ? `The newest ${data.alwaysKept} are never deleted` : undefined],
        data.whole && ["Files kept", data.files, `${bytes(data.bytes)} in all`],
        data.whole && ["Free space there", bytes(data.free)],
      ]} />
      {data.whole && (
        <dl className="mt-4 space-y-3 border-t border-slate-100 pt-4 text-sm">
          <div><dt className="text-slate-500">Folder</dt><dd className="break-all font-mono text-xs text-slate-800">{data.folder}</dd></div>
          <div><dt className="text-slate-500">Second copy</dt><dd className="break-all text-slate-800">{data.copyFolder ? <span className="font-mono text-xs">{data.copyFolder}</span> : "Not set up"}</dd></div>
        </dl>
      )}
    </Panel>
  );
}

function List({ rows }) {
  return (
    <Panel title="Backups" note="“Good” means the file was read back from start to end after it was made.">
      <DataTable columns={["Started", "State", "Size", "Took", "Second copy", "File"]} hasRows={rows.length > 0} emptyMessage="No backup has been made yet." minWidth="min-w-[860px]">
        {rows.map((row) => {
          const [tone, word] = STATES[row.state];
          return (
            <tr key={row.id} className="border-b border-slate-100 align-top tabular-nums">
              <td className="whitespace-nowrap px-4 py-3">{formatDateTime(row.startedAt)}<span className="block text-xs text-slate-500">{row.kind === "DAILY" ? "Daily" : `By ${row.askedBy}`}</span></td>
              <td className="max-w-xs px-4 py-3"><State tone={tone}>{word}</State>{row.error && <span className="mt-1 block break-words text-xs text-slate-600">{row.error}</span>}</td>
              <td className="whitespace-nowrap px-4 py-3">{bytes(row.bytes)}</td>
              <td className="whitespace-nowrap px-4 py-3">{row.finishedAt && row.state !== "STOPPED" ? between(row.startedAt, row.finishedAt) : "—"}</td>
              <td className="max-w-xs px-4 py-3">{row.copiedAt ? formatDateTime(row.copiedAt) : row.copyError ? <span className="break-words text-red-700">{row.copyError}</span> : "—"}</td>
              <td className="break-all px-4 py-3 font-mono text-xs text-slate-600">{row.fileName}</td>
            </tr>
          );
        })}
      </DataTable>
    </Panel>
  );
}

function Advice({ data }) {
  return (
    <>
      {!data.copyFolder && (
        <Note tone="amber">
          <strong>There is no second copy.</strong> If this computer is stolen, burns or is locked by a virus, the backups are lost with it. Set BACKUP_COPY_DIR on the server to a folder on another disk or machine.
        </Note>
      )}
      <Note>
        <strong>These files hold everybody&apos;s personal data.</strong> Keep the folder and every copy private. To get data back, the server&apos;s administrator runs
        {" "}<code className="break-all font-mono text-xs">npm run backup:restore -- &lt;file&gt; &lt;new database name&gt;</code> in apps/core-api. It fills a new database and never writes over the present one. The server&apos;s .env file is not in the backup; keep it safe separately.
      </Note>
    </>
  );
}

function Backups() {
  const { can } = useMe();
  const result = useLiveData(monitoringApi.backups);
  const { data, reload } = result;
  return (
    <>
      <LoadState result={result} />
      {data && <Summary data={data} reload={reload} mayMake={can("monitoring.update")} />}
      {data?.whole && <><Advice data={data} /><List rows={data.list} /></>}
    </>
  );
}

export default function BackupsPage() {
  return <MonitoringShell title="Backups" subtitle="Copies of the database, for the day something goes wrong."><Backups /></MonitoringShell>;
}
