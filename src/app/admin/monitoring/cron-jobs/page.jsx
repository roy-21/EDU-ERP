"use client";

import { DataTable, formatDateTime } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { LoadState, MonitoringShell, Panel, State, count, duration, span, useLiveData } from "../_components/monitoringUi";

const STATE = {
  OK: ["green", "Working"],
  RUNNING: ["blue", "Running now"],
  FAILING: ["red", "Failing"],
  LATE: ["red", "Not finishing"],
  WAITING: ["slate", "First run to come"],
  OFF: ["slate", "Switched off"],
};

function Job({ job, whole }) {
  const [tone, label] = STATE[job.state];
  return (
    <tr className="border-b border-slate-100 align-top tabular-nums">
      <td className="px-4 py-3">
        <span className="font-medium text-slate-800">{job.label}</span>
        {job.lastError && <span className="mt-1 block max-w-md break-words text-xs text-slate-600">Last problem, {formatDateTime(job.lastErrorAt)}: {job.lastError}</span>}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-slate-600">every {span(job.everySeconds)}</td>
      <td className="px-4 py-3">
        <State tone={tone}>{label}</State>
        {job.failuresInRow > 1 && <span className="mt-1 block text-xs text-slate-500">{job.failuresInRow} times in a row</span>}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(job.lastFinishedAt)}</td>
      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{duration(job.lastMs)}</td>
      {whole && <td className="whitespace-nowrap px-4 py-3 text-slate-600">{count(job.failures)} of {count(job.runs)}</td>}
    </tr>
  );
}

function Jobs() {
  const result = useLiveData(monitoringApi.jobs);
  const { data } = result;
  return (
    <>
      <LoadState result={result} />
      {data && (
        <Panel title="Background jobs" note="Work the server does on its own, again and again. These jobs serve every institution.">
          <DataTable columns={["Job", "Runs", "State", "Last finished", "Took", ...(data.whole ? ["Failed runs"] : [])]} hasRows={data.jobs.length > 0}
            emptyMessage="No job has reported yet. The server writes them down when it starts.">
            {data.jobs.map((job) => <Job key={job.name} job={job} whole={data.whole} />)}
          </DataTable>
        </Panel>
      )}
    </>
  );
}

export default function CronJobsPage() {
  return <MonitoringShell title="Background Jobs" subtitle="When each job last ran, how long it took, and whether it worked."><Jobs /></MonitoringShell>;
}
