"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { applicationsApi } from "@/lib/applicationsApi";
import { useMe } from "@/lib/useMe";
import { ErrorBanner, SystemShell, ViewModal, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { RuleList } from "@/components/erp/ScholarshipParts";
import { AppStatus, SignaturePad, StepStatus } from "../_components/applicationViews";
import LeaveApprovalFields, { leaveApprovalReady } from "@/components/assistant/LeaveApprovalFields";
import { WhoPicker, usePeople } from "@/components/workflow/FlowDesigner";

// One application: what it asks for, its flow of signatures and approvals with each signature,
// the timeline, and the actions open to the person looking at it.

const CRUMBS = [{ href: "/admin/application", label: "Application Management" }];
const ACTIONS = {
  SUBMITTED: "Submitted",
  SIGNED: "Signed",
  APPROVED_STEP: "Approved a step",
  DECLINED: "Declined",
  SENT_FOR_SIGNATURE: "Sent for a signature",
  SKIPPED: "Skipped a step",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Withdrawn by the applicant",
  COMPLETED: "Marked done",
  LEFT_OUT: "Left out, its condition was not met",
  OVERDUE: "Went past its time limit",
  REMINDED: "Reminded",
  TOLD: "Told someone that it is late",
  ESCALATED: "Given to someone else, because it was late",
  MOVED: "Given to someone else",
};
// Today on the user's own calendar (toISOString would give the UTC date, a day behind before 6 am in Dhaka).
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const textarea = "w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-blue-500";

function SignForm({ application, onDone }) {
  const step = application.steps.find((item) => item.status === "PENDING");
  const [kind, setKind] = useState("DRAWN");
  const [drawn, setDrawn] = useState("");
  const [typed, setTyped] = useState("");
  const [comment, setComment] = useState("");
  const [declining, setDeclining] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  if (!step) return null;
  const isSignature = step.kind === "SIGNATURE";
  const ready = !isSignature || (kind === "DRAWN" ? Boolean(drawn) : typed.trim().length >= 2);
  const run = async (work, message) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
      onDone(message);
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
      <h2 className="font-bold text-amber-900">{isSignature ? "Your signature is needed" : "Your approval is needed"}: {step.label}</h2>
      {step.note && <p className="text-sm text-amber-900">Message from {step.addedBy}: {step.note}</p>}
      <ErrorBanner message={problem} />
      {isSignature && (
        <div className="space-y-2">
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" checked={kind === "DRAWN"} onChange={() => setKind("DRAWN")} /> Draw</label>
            <label className="flex items-center gap-2"><input type="radio" checked={kind === "TYPED"} onChange={() => setKind("TYPED")} /> Type my name</label>
          </div>
          {kind === "DRAWN" ? <SignaturePad onChange={setDrawn} /> : (
            <input aria-label="Your full name" value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={100} placeholder="Your full name" className={`${inputClass} font-serif text-lg italic`} />
          )}
        </div>
      )}
      <label className="block text-sm text-slate-700">Comment {declining ? "(required)" : "(optional)"}
        <textarea rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className={textarea} />
      </label>
      <div className="flex flex-wrap gap-3">
        {!declining && (
          <button disabled={!ready || busy} onClick={() => run(() => applicationsApi.sign(application.id, isSignature ? { signatureKind: kind, signature: kind === "DRAWN" ? drawn : typed, comment } : { comment }),
            isSignature ? "Signed. It moves to the next step." : "Approved. It moves to the next step.")} className={`${primaryButton} disabled:opacity-50`}>
            {isSignature ? "Sign" : "Approve"}
          </button>
        )}
        {declining ? (
          <>
            <button disabled={!comment.trim() || busy} onClick={() => run(() => applicationsApi.decline(application.id, comment), "Declined. The decision maker has been handed the application.")}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Confirm decline</button>
            <button onClick={() => setDeclining(false)} className={secondaryButton}>Back</button>
          </>
        ) : <button onClick={() => setDeclining(true)} className="text-sm font-medium text-red-600 hover:text-red-800">Decline…</button>}
      </div>
    </section>
  );
}

function DecisionForm({ application, onDone }) {
  const asked = Object.fromEntries(application.details || []);
  const askedScope = asked["Leave from"] || "";
  const [form, setForm] = useState({
    startDate: asked.From || today(), endDate: asked.To || today(), note: "",
    scope: askedScope.startsWith("Only:") ? "CATEGORY" : "FULL", categoryIds: [],
    // What the student applied for fills in the award; the committee may change it.
    awardType: application.request?.program?.awardType || "PERCENT", awardValue: String(application.request?.program?.awardValue ?? ""), instalments: String(application.request?.program?.instalments || 1), firstOn: today(), endsOn: "",
  });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const isLeave = application.type === "AI_LEAVE";
  const request = application.request;
  const invoices = request?.openInvoices || [];
  const isScholarship = application.type === "SCHOLARSHIP" && request;
  // What the scholarship waiver will come to on the student's unpaid invoices.
  const waiverPreview = () => {
    const value = Number(form.awardValue);
    if (!value || form.awardType === "NONE") return 0;
    let left = form.awardType === "AMOUNT" ? value : Infinity;
    let total = 0;
    for (const invoice of invoices) {
      const wanted = form.awardType === "PERCENT" ? Math.round(invoice.amountDue * value) / 100 : left;
      const waiver = Math.min(wanted, invoice.outstanding);
      total += waiver;
      left -= waiver;
      if (left <= 0) break;
    }
    return Math.round(total * 100) / 100;
  };
  const program = request?.program;
  const awardReady = !isScholarship || form.awardType === "NONE" || (Number(form.awardValue) > 0
    && (form.awardType === "PAYMENT" || (form.awardType === "AMOUNT" ? invoices.length > 0 : Number(form.awardValue) <= 100 && (invoices.length > 0 || Boolean(form.endsOn)))));
  const categoryNames = askedScope.startsWith("Only:") ? askedScope.slice(5).split(",").map((name) => name.trim()).filter(Boolean) : [];
  const decide = async (decision) => {
    setBusy(true);
    setProblem("");
    try {
      await applicationsApi.decide(application.id, { decision, ...form });
      onDone(decision === "APPROVE" ? "Approved." : "Rejected.");
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3 rounded-xl border-2 border-blue-300 bg-blue-50 p-4">
      <h2 className="font-bold text-blue-900">Your decision</h2>
      {!application.can.approveDecision && (
        <p className="text-sm text-red-700">A step was declined or is not done. Reject, send it to someone else for a signature, or skip that step to approve.</p>
      )}
      <ErrorBanner message={problem} />
      {isLeave && (
        <>
          <p className="text-sm text-slate-600">Asked for: {asked.From} → {asked.To}, {askedScope.toLowerCase() || "—"}. You can change both before approving.</p>
          <LeaveApprovalFields value={form} onChange={setForm} categoryNames={categoryNames} />
        </>
      )}
      {application.type === "STUDENT_LEAVE" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <p className="text-sm text-slate-600 sm:col-span-2">Asked for {asked.From} → {asked.To}. You can approve fewer or other days.</p>
          <label className="text-sm text-slate-700">Leave from<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className={inputClass} /></label>
          <label className="text-sm text-slate-700">Leave until (last day)<input type="date" value={form.endDate} min={form.startDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className={inputClass} /></label>
        </div>
      )}
      {application.type === "HOSTEL_SEAT" && request && (
        <p className="rounded-lg bg-white p-3 text-sm text-slate-700">
          {request.hostel?.status === "Allocated" ? `The student already has seat ${request.hostel.seatNumber}, ${request.hostel.room} — reject this request.`
            : request.hostel?.status === "Pending" ? "The student already has a hostel application waiting in Hostel; approving links this request to it."
            : "Approving opens a hostel application in Hostel → Allocations, filled in from the student's record. When a seat is given there, this request is marked done by itself."}
        </p>
      )}
      {isScholarship && (
        <div className="space-y-2 rounded-lg bg-white p-3 text-sm text-slate-700">
          {program && (
            <div className="space-y-1 border-b border-slate-100 pb-2">
              <p className="font-medium text-slate-800">{program.name}{program.seats ? `: ${program.given} of ${program.seats} place(s) given` : ""}</p>
              <RuleList rules={program.rules} />
            </div>
          )}
          <p className="font-medium text-slate-800">Award</p>
          <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Award">
            {[["PERCENT", "Waiver: % of each unpaid invoice"], ["AMOUNT", "Waiver: fixed amount"], ["PAYMENT", "Money paid to the student"], ["NONE", "No fee waiver"]].map(([id, label]) => (
              <label key={id} className="flex items-center gap-1.5"><input type="radio" name="award" checked={form.awardType === id} onChange={() => setForm({ ...form, awardType: id })} />{label}</label>
            ))}
          </div>
          {form.awardType !== "NONE" && (
            <>
              <label className="block max-w-xs">{form.awardType === "PERCENT" ? "Percentage" : form.awardType === "PAYMENT" ? "Each payment (Tk)" : "Amount (Tk)"}
                <input type="number" min={1} max={form.awardType === "PERCENT" ? 100 : undefined} value={form.awardValue} onChange={(e) => setForm({ ...form, awardValue: e.target.value })} className={inputClass} />
              </label>
              {form.awardType === "PERCENT" && <label className="block max-w-xs">Also on fees billed until (empty: only today&apos;s invoices)<input type="date" min={today()} value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} className={inputClass} /></label>}
              {form.awardType === "PAYMENT" ? (
                <div className="grid max-w-md gap-3 sm:grid-cols-2">
                  <label>Monthly payments<input type="number" min={1} max={24} value={form.instalments} onChange={(e) => setForm({ ...form, instalments: e.target.value })} className={inputClass} /></label>
                  <label>First payment on<input type="date" value={form.firstOn} onChange={(e) => setForm({ ...form, firstOn: e.target.value })} className={inputClass} /></label>
                </div>
              ) : invoices.length === 0
                ? form.endsOn && form.awardType === "PERCENT" ? <p>The student has no unpaid invoice now; it comes off the fees billed until {form.endsOn}.</p> : <p className="text-amber-700">The student has no unpaid invoice now. Give a percentage with an end date, or choose “No fee waiver” and add it in Finance when the fees are billed.</p>
                : <>
                  <ul className="text-xs text-slate-500">{invoices.map((invoice) => <li key={invoice.invoiceNumber}>{invoice.invoiceNumber} · {invoice.title} · due Tk {invoice.outstanding.toLocaleString()} of {invoice.amountDue.toLocaleString()}</li>)}</ul>
                  <p>Waiver on approval: <span className="font-semibold">Tk {waiverPreview().toLocaleString()}</span>, oldest invoice first. The request is then marked done.</p>
                </>}
            </>
          )}
        </div>
      )}
      <label className="block text-sm text-slate-700">Comment (required to reject)
        <textarea rows={2} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={textarea} />
      </label>
      <div className="flex flex-wrap gap-3">
        <button disabled={busy || !application.can.approveDecision || (isLeave && !leaveApprovalReady(form)) || !awardReady} onClick={() => decide("APPROVE")} className={`${primaryButton} disabled:opacity-50`}>Approve</button>
        <button disabled={busy || !form.note.trim()} onClick={() => decide("REJECT")} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Reject</button>
      </div>
    </section>
  );
}

// A student request after approval: the office marks it issued, handed over, allotted or resolved.
function RequestDone({ request, onDone }) {
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  if (request.status === "COMPLETED") {
    return (
      <section className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900">
        <span className="font-semibold">Done</span> · {request.completedBy} · {formatDateTime(request.completedAt)}
        <span className="block">{request.completionNote}</span>
      </section>
    );
  }
  if (!request.canComplete) return null;
  return (
    <section className="space-y-2 rounded-xl border-2 border-green-300 bg-green-50 p-4">
      <h2 className="font-bold text-slate-800">{request.doneLabel}</h2>
      <p className="text-sm text-slate-600">Approved. When it is ready, note what was done; the student sees it in the portal.</p>
      <ErrorBanner message={problem} />
      <textarea aria-label="What was done" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={request.doneHint} className={textarea} />
      <button disabled={busy || !note.trim()} className={`${primaryButton} disabled:opacity-50`} onClick={async () => {
        setBusy(true);
        setProblem("");
        try {
          await applicationsApi.completeRequest(request.id, note);
          onDone(`${request.doneLabel.replace(/^Mark as /, "Marked ")}.`);
        } catch (err) {
          setProblem(friendlyError(err));
        } finally {
          setBusy(false);
        }
      }}>{request.doneLabel}</button>
    </section>
  );
}

function SendForSignature({ application, onClose, onDone }) {
  const load = useCallback(() => applicationsApi.people(), []);
  const { data } = useData(load);
  const [form, setForm] = useState({ userId: "", kind: "SIGNATURE", note: "" });
  const [problem, setProblem] = useState("");
  const send = async () => {
    setProblem("");
    try {
      await applicationsApi.requestSignature(application.id, form);
      onDone("Sent. It waits for their signature before the decision.");
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <ViewModal title="Send for a signature" onClose={onClose}
      actions={<button disabled={!form.userId} onClick={send} className={`${primaryButton} disabled:opacity-50`}>Send</button>}>
      <div className="space-y-3 p-5">
        <ErrorBanner message={problem} />
        <label className="block text-sm text-slate-700">Person
          <select value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })} className={inputClass}>
            <option value="">Pick a person</option>
            {(data?.users || []).filter((user) => user.id !== application.applicantUserId).map((user) => <option key={user.id} value={user.id}>{user.name} ({user.roleName})</option>)}
          </select>
        </label>
        <label className="block text-sm text-slate-700">They should
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className={inputClass}>
            <option value="SIGNATURE">Sign</option><option value="APPROVAL">Approve</option>
          </select>
        </label>
        <label className="block text-sm text-slate-700">Message
          <textarea rows={2} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={textarea} />
        </label>
        <p className="text-xs text-slate-500">It is added after the current signatures and before the decision.</p>
      </div>
    </ViewModal>
  );
}

// A step waits for somebody who is away: hand it to another person or role, with the reason on record.
function MoveStep({ application, step, onClose, onDone }) {
  const people = usePeople();
  const [who, setWho] = useState({ targetType: "USER", target: "" });
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const others = { ...people, users: people.users.filter((user) => user.id !== application.applicantUserId) };
  const move = async () => {
    setBusy(true);
    setProblem("");
    try {
      await applicationsApi.move(application.id, step.id, { ...who, reason });
      onDone(`“${step.label}” is with them now.`);
    } catch (err) {
      setProblem(friendlyError(err));
      setBusy(false);
    }
  };
  return (
    <ViewModal title={`Give “${step.label}” to someone else`} onClose={onClose}
      actions={<button disabled={busy || !who.target || !reason.trim()} onClick={move} className={`${primaryButton} disabled:opacity-50`}>Give it to them</button>}>
      <div className="space-y-3 p-5">
        <ErrorBanner message={problem} />
        <p className="text-sm text-slate-600">It is with {step.targetName} now.</p>
        <div className="flex flex-wrap gap-2"><WhoPicker value={who} onChange={setWho} people={others} label="Give to" /></div>
        <label className="block text-sm text-slate-700">Reason
          <textarea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: on leave this week" className={textarea} />
        </label>
        <p className="text-xs text-slate-500">The timeline shows who moved it and why. The time limit starts again.</p>
      </div>
    </ViewModal>
  );
}

export default function ApplicationPage() {
  const { id } = useParams();
  const { isReady } = useMe();
  const load = useCallback(() => applicationsApi.get(id), [id]);
  const { data, error, isLoading, reload } = useData(load);
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const [moving, setMoving] = useState(null);
  const [problem, setProblem] = useState("");
  const application = data;

  if (!isReady) return null;
  const done = (message) => {
    setNotice(message);
    setSending(false);
    setMoving(null);
    reload();
  };
  const act = async (work, message) => {
    setProblem("");
    try {
      await work();
      done(message);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const download = async () => {
    if (!application) return;
    try {
      const file = await applicationsApi.attachment(application.id);
      const link = document.createElement("a");
      link.href = `data:${file.mimeType};base64,${file.contentBase64}`;
      link.download = file.name;
      link.click();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };

  return (
    <SystemShell title={application ? `${application.referenceNo} · ${application.title}` : "Application"} crumbs={CRUMBS}
      subtitle={application ? `${application.typeLabel} · by ${application.applicantName} · ${formatDateTime(application.createdAt)}` : ""}>
      <ErrorBanner message={error || problem} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {isLoading && !application && <p className="text-sm text-slate-500">Loading…</p>}
      {application && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <AppStatus status={application.status} />
            {application.decidedBy && <span className="text-sm text-slate-600">by {application.decidedBy} · {formatDateTime(application.decidedAt)}{application.decisionNote ? ` — ${application.decisionNote}` : ""}</span>}
            <span className="flex-1" />
            {application.can.requestSignature && <button onClick={() => setSending(true)} className={secondaryButton}>Send for signature</button>}
            {application.can.cancel && (
              <button onClick={() => window.confirm("Withdraw this application?") && act(() => applicationsApi.cancel(application.id), "Withdrawn.")} className="text-sm font-medium text-red-600">Withdraw</button>
            )}
          </div>

          {application.can.act && <SignForm key={application.steps.find((step) => step.status === "PENDING")?.id} application={application} onDone={done} />}
          {application.can.decide && <DecisionForm application={application} onDone={done} />}
          {application.request && application.status === "APPROVED" && <RequestDone request={application.request} onDone={done} />}

          <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 font-bold text-slate-800">Application</h2>
              <dl className="grid grid-cols-3 gap-2 text-sm">
                {application.details.map(([label, value], index) => (
                  <div key={index} className="contents">
                    <dt className="text-slate-500">{label}</dt>
                    <dd className="col-span-2 whitespace-pre-line text-slate-800">
                      {label === "Attachment" && application.hasAttachment ? <button onClick={download} className={linkButton}>{value}</button> : value}
                    </dd>
                  </div>
                ))}
              </dl>
              {application.type === "AI_LEAVE" && (
                <Link href="/admin/voice-ai/assistant/leave" className="mt-3 inline-block text-sm font-medium text-blue-600">Open in AI Assistant → Leave</Link>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-3 font-bold text-slate-800">Flow</h2>
              <ol className="space-y-3">
                {application.steps.map((step, index) => (
                  <li key={step.id} className={`rounded-lg border p-3 text-sm ${step.status === "PENDING" ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-800">{index + 1}. {step.label}{step.kind === "DECISION" ? "" : ` (${step.kind === "SIGNATURE" ? "signature" : "approval"})`}</span>
                      <StepStatus status={step.status} />
                    </div>
                    <p className="text-xs text-slate-500">
                      {step.targetType === "ROLE" ? `Anyone with the role ${step.targetName}` : step.targetType === "PERMISSION" ? "Whoever may decide" : step.targetName}
                      {step.addedBy && step.addedBy !== "Flow" ? ` · added by ${step.addedBy}` : ""}
                      {step.status === "PENDING" && step.notifiedAt ? ` · notified ${formatDateTime(step.notifiedAt)}` : ""}
                    </p>
                    {step.dueAt && ["PENDING", "WAITING"].includes(step.status) && (
                      <p className={`text-xs ${step.overdue ? "font-medium text-red-700" : "text-slate-500"}`}>{step.overdue ? "Late: was due" : "Due"} {formatDateTime(step.dueAt)}{step.reminders ? ` · reminded ${step.reminders === 1 ? "once" : `${step.reminders} times`}` : ""}</p>
                    )}
                    {step.actedBy && <p className="mt-1 text-slate-700">{step.actedBy} · {formatDateTime(step.actedAt)}{step.comment ? ` — ${step.comment}` : ""}</p>}
                    {step.signature && (
                      <div className="mt-2 rounded border border-slate-200 bg-white p-2">
                        {step.signatureKind === "DRAWN"
                          // A signature is an inline data URL, which next/image does not optimise.
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={step.signature} alt={`Signature of ${step.actedBy}`} className="h-16" />
                          : <p className="font-serif text-xl italic text-slate-800">{step.signature}</p>}
                        <p className="mt-1 break-all text-[10px] text-slate-400">Fingerprint {step.signatureHash}</p>
                      </div>
                    )}
                    {application.can.skip && step.kind !== "DECISION" && ["WAITING", "PENDING", "DECLINED"].includes(step.status) && (
                      <button onClick={() => {
                        const reason = window.prompt("Why skip this step?");
                        if (reason) act(() => applicationsApi.skip(application.id, step.id, reason), "Skipped.");
                      }} className="mr-4 mt-2 text-xs font-medium text-slate-600 hover:text-slate-900">Skip this step…</button>
                    )}
                    {["WAITING", "PENDING"].includes(step.status) && (step.kind === "DECISION" ? application.can.moveDecision : application.can.move) && (
                      <button onClick={() => setMoving(step)} aria-label={`Give ${step.label} to someone else`} className="mt-2 text-xs font-medium text-slate-600 hover:text-slate-900">Give to someone else…</button>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 font-bold text-slate-800">Timeline</h2>
            <ol className="space-y-2 text-sm">
              {application.events.map((item) => (
                <li key={item.id}>
                  <span className="font-medium text-slate-800">{ACTIONS[item.action] || item.action}</span> · {item.actorName} · <span className="text-slate-500">{formatDateTime(item.at)}</span>
                  {item.comment && <span className="block text-slate-600">{item.comment}</span>}
                </li>
              ))}
            </ol>
          </section>
          {moving && <MoveStep application={application} step={moving} onClose={() => setMoving(null)} onDone={done} />}
          {sending && <SendForSignature application={application} onClose={() => setSending(false)} onDone={done} />}
        </>
      )}
    </SystemShell>
  );
}
