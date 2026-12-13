"use client";

import { useState } from "react";
import { fileToBase64 } from "@/lib/assistantApi";
import DynamicFields, { visibleValues } from "@/components/erp/DynamicForm";
import { ErrorBanner, friendlyError, primaryButton, secondaryButton } from "@/components/erp/ui";

// Fills in and sends one request of the institution's own design. Staff use it in Application
// Management, students and guardians in the portal; `send` is the call of the page it sits on.

const MAX_BYTES = 3 * 1024 * 1024;

export default function RequestForm({ workflow, send, onSent, onClose }) {
  const [values, setValues] = useState({});
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const tooLarge = Boolean(file && file.size > MAX_BYTES);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const body = { answers: visibleValues(workflow.fields, values) };
      if (file) Object.assign(body, { documentName: file.name, documentBase64: await fileToBase64(file) });
      onSent(await send(workflow.id, body));
    } catch (err) {
      setProblem(friendlyError(err));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h3 className="font-bold text-slate-800"><span aria-hidden="true">{workflow.icon}</span> {workflow.name}</h3>
        {workflow.description && <p className="text-sm text-slate-600">{workflow.description}</p>}
      </div>
      <ErrorBanner message={tooLarge ? "The attachment must be 3 MB or smaller." : problem} />
      <div className="grid gap-4 sm:grid-cols-2">
        <DynamicFields fields={workflow.fields} values={values} onChange={setValues} idPrefix={`wf-${workflow.id}`} />
        {workflow.document && (
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">{workflow.document.label}{workflow.document.required ? " *" : ""}
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block text-sm font-normal" />
            <span className="mt-1 block text-xs font-normal text-slate-500">PDF or picture, up to 3 MB.</span>
          </label>
        )}
      </div>
      <p className="text-xs text-slate-500">Last step: {workflow.decisionLabel}.</p>
      <div className="flex gap-2">
        <button type="submit" disabled={busy || tooLarge || (workflow.document?.required && !file)} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Sending..." : "Send request"}</button>
        <button type="button" onClick={onClose} className={secondaryButton}>Cancel</button>
      </div>
    </form>
  );
}
