"use client";

import Link from "next/link";
import { StatGrid, formatDateTime } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { LoadState, Meter, MonitoringShell, Note, Panel, State, between, count, duration, useLiveData } from "./_components/monitoringUi";

const link = "text-blue-700 hover:underline";

function Service({ item }) {
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-800">{item.label}</h2>
        <State tone={!item.up ? "red" : item.detail ? "amber" : "green"}>{!item.up ? "Not answering" : item.detail ? "Partly working" : "Working"}</State>
      </div>
      {item.detail && <p className="mt-2 text-sm text-slate-700">{item.detail}</p>}
      <p className="mt-2 text-xs text-slate-500">
        {item.key === "SERVER" ? "Running" : item.up ? "Seen working" : "Not answering"} since {formatDateTime(item.since)}
        {item.ms !== null && `, answered in ${duration(item.ms)}`}
      </p>
    </li>
  );
}

function Attention({ data }) {
  const { problems } = data.jobs;
  const { stuck, failed } = data.queues;
  const { backup } = data;
  const backupProblem = !backup.enabled ? "are switched off, so nothing can be brought back if the database is lost." : backup.inTrouble ? "have a problem." : "";
  if (!problems.length && !stuck.length && !failed && !backupProblem) return null;
  return (
    <Panel title="Needs a look">
      <ul className="space-y-2 text-sm text-slate-700">
        {backupProblem && <li><Link href="/admin/monitoring/backups" className={link}>Database backups</Link> {backupProblem}</li>}
        {problems.map((job) => (
          <li key={job.label}>
            <Link href="/admin/monitoring/cron-jobs" className={link}>{job.label}</Link> {job.state === "LATE" ? "has not finished a turn for a long time." : "failed the last time it ran."}
          </li>
        ))}
        {stuck.map((label) => (
          <li key={label}><Link href="/admin/monitoring/queue" className={link}>{label}</Link>: work has waited for more than half an hour.</li>
        ))}
        {failed > 0 && <li><Link href="/admin/monitoring/queue" className={link}>{count(failed)} item{failed === 1 ? "" : "s"}</Link> in the queues failed in the last 7 days.</li>}
      </ul>
    </Panel>
  );
}

function Incidents({ data }) {
  return (
    <Panel title="When something stopped working"
      note={`A problem is written down after three bad readings in a row, about three minutes.${data.whole ? " Super admins are told in the bell when it starts and when it is over." : ""}`}>
      {data.incidents.length === 0 ? <p className="text-sm text-slate-500">Nothing has stopped working since recording began.</p> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {data.incidents.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div>
                <p className="font-medium text-slate-800">{item.label}</p>
                {item.detail && <p className="text-slate-600">{item.detail}</p>}
                <p className="text-xs text-slate-500">From {formatDateTime(item.startedAt)}{item.endedAt && ` to ${formatDateTime(item.endedAt)}, ${between(item.startedAt, item.endedAt)}`}</p>
              </div>
              <State tone={item.endedAt ? "green" : "red"}>{item.endedAt ? "Over" : "Still a problem"}</State>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Overview() {
  const result = useLiveData(monitoringApi.overview);
  const { data } = result;
  return (
    <>
      <LoadState result={result} at={data?.checkedAt} />
      {data && (
        <>
          {!data.whole && <Note>The services are shared by every institution. Requests, errors and queues on these pages are your own institution&apos;s only.</Note>}
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{data.services.map((item) => <Service key={item.key} item={item} />)}</ul>
          <StatGrid isLoading={false} stats={[
            { label: "Requests in 24 hours", value: count(data.requests.requests) },
            { label: "Failed on the server", value: count(data.requests.serverErrors), color: data.requests.serverErrors ? "text-red-700" : undefined },
            { label: "Open errors", value: count(data.openErrors), color: data.openErrors ? "text-red-700" : undefined },
            { label: "Work waiting in queues", value: count(data.queues.waiting), color: data.queues.stuck.length ? "text-amber-700" : undefined },
            { label: "Jobs with a problem", value: `${data.jobs.problems.length} of ${data.jobs.total}`, color: data.jobs.problems.length ? "text-red-700" : undefined },
          ]} />
          <Attention data={data} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="The server's machine">
              <div className="space-y-5">
                <Meter label="Processor" percent={data.resources.cpuPercent} />
                <Meter label="Memory" percent={data.resources.memoryPercent} />
                <Meter label="Disk" percent={data.resources.diskPercent} high={data.resources.diskFullPercent} />
              </div>
            </Panel>
            <Panel title="Sending messages" note="Whether the server has been set up to send, not whether a message arrived.">
              <ul className="space-y-3 text-sm">
                {[["Email", data.setup.email], ["SMS", data.setup.sms]].map(([label, ready]) => (
                  <li key={label} className="flex items-center justify-between gap-2">
                    <span className="text-slate-700">{label}</span><State tone={ready ? "green" : "slate"}>{ready ? "Set up" : "Not set up"}</State>
                  </li>
                ))}
              </ul>
              <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-100 pt-4 text-sm">
                <Link href="/admin/monitoring/backups" className={link}>Last database backup</Link>
                <span className="text-slate-700">{data.backup.lastGoodAt ? formatDateTime(data.backup.lastGoodAt) : "None yet"}</span>
              </div>
            </Panel>
          </div>
          <Incidents data={data} />
        </>
      )}
    </>
  );
}

export default function MonitoringPage() {
  return (
    <MonitoringShell title="System Monitoring" subtitle="The state of CERIMS right now: services, work in the background, requests and errors.">
      <Overview />
    </MonitoringShell>
  );
}
