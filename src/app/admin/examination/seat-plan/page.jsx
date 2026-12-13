"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { teachersApi } from "@/lib/academicsApi";
import { examinationApi } from "@/lib/examinationApi";
import { escapeHtml, printPage, tableHtml } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { Published, dayLabel, examCrumbs, useExamChoice } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, TextField, dangerButton, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const SHADES = ["bg-blue-50 border-blue-300", "bg-amber-50 border-amber-300", "bg-emerald-50 border-emerald-300", "bg-purple-50 border-purple-300", "bg-rose-50 border-rose-300", "bg-slate-100 border-slate-400"];
const range = (count) => Array.from({ length: count }, (_, index) => index + 1);
const loadTeachers = () => teachersApi.list({ status: "ACTIVE" });

function RoomForm({ room, onClose, onSaved }) {
  const [form, setForm] = useState({ name: room?.name || "", building: room?.building || "", rows: String(room?.rows || 6), columns: String(room?.columns || 5), isActive: room?.isActive !== false });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const submit = async () => {
    await examinationApi.saveRoom(room?.id, { ...form, rows: Number(form.rows), columns: Number(form.columns) });
    onSaved(`${form.name} saved.`);
  };
  return (
    <FormModal title={room ? `Change ${room.name}` : "Add an exam room"} onSubmit={submit} onClose={onClose}>
      <TextField id="room-name" label="Name * (e.g. Room 301)" value={form.name} maxLength={60} onChange={set("name")} />
      <TextField id="room-building" label="Building" value={form.building} maxLength={100} onChange={set("building")} />
      <TextField id="room-rows" label="Rows of benches *" type="number" min="1" max="40" value={form.rows} onChange={set("rows")} />
      <TextField id="room-columns" label="Seats in a row *" type="number" min="1" max="30" value={form.columns} onChange={set("columns")} />
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive")(e.target.checked)} /> In use for exams</label>
      <p className="text-sm text-slate-600 sm:col-span-2">{Number(form.rows) * Number(form.columns) || 0} seats.</p>
    </FormModal>
  );
}

function Rooms({ canManage, onChanged }) {
  const { data, error, isLoading, reload } = useData(examinationApi.rooms);
  const [modal, setModal] = useState(null);
  const [problem, setProblem] = useState("");
  const remove = async (room) => {
    if (!window.confirm(`Delete ${room.name}?`)) return;
    setProblem("");
    try {
      await examinationApi.deleteRoom(room.id);
      reload();
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-2 p-4">
        <h2 className="font-bold text-slate-800">Exam rooms</h2>
        {canManage && <button onClick={() => setModal({})} className={secondaryButton}>Add room</button>}
      </div>
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      <DataTable columns={["Room", "Building", "Rows × seats", "Seats", "State", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="No exam rooms yet. Add the first one." minWidth="min-w-[560px]">
        {(data || []).map((room) => (
          <tr key={room.id} className="border-b border-slate-100">
            <td className="px-4 py-2 font-medium text-slate-800">{room.name}</td>
            <td className="px-4 py-2 text-slate-600">{room.building || "—"}</td>
            <td className="px-4 py-2 text-slate-600">{room.rows} × {room.columns}</td>
            <td className="px-4 py-2 text-slate-600">{room.seats}</td>
            <td className="px-4 py-2 text-slate-600">{room.isActive ? "In use" : "Off"}</td>
            <td className="px-4 py-2">{canManage && <span className="flex gap-3"><button onClick={() => setModal({ room })} aria-label={`Change ${room.name}`} className={linkButton}>Change</button><button onClick={() => remove(room)} aria-label={`Delete ${room.name}`} className={dangerButton}>Delete</button></span>}</td>
          </tr>
        ))}
      </DataTable>
      {modal && <RoomForm room={modal.room} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); onChanged(); }} />}
    </section>
  );
}

function Invigilators({ examId, sitting, room, onClose, onSaved }) {
  const { data: teachers, error } = useData(loadTeachers);
  const [chosen, setChosen] = useState(room.invigilators.map((item) => item.id));
  const submit = async () => {
    await examinationApi.saveInvigilators(examId, { date: sitting.date, startsAt: sitting.startsAt, roomId: room.id, teacherIds: chosen });
    onSaved(`Invigilators of ${room.name} saved.`);
  };
  return (
    <FormModal title={`Invigilators of ${room.name}`} onSubmit={submit} onClose={onClose}>
      <div className="max-h-72 space-y-1 overflow-y-auto sm:col-span-2">
        {!teachers && <p className="text-sm text-slate-500">{error || "Loading..."}</p>}
        {(teachers || []).map((item) => (
          <label key={item.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm text-slate-700 hover:bg-slate-50">
            <input type="checkbox" checked={chosen.includes(item.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, item.id] : chosen.filter((id) => id !== item.id))} />
            {item.fullName} <span className="text-slate-500">{item.employeeNo}</span>
          </label>
        ))}
      </div>
    </FormModal>
  );
}

// One room drawn as it stands: the board is at the top.
function RoomPlan({ room, shadeOf, canManage, onWatch }) {
  const at = new Map(room.taken.map((seat) => [`${seat.row}|${seat.column}`, seat]));
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-slate-800">{room.name}{room.building ? `, ${room.building}` : ""}</h3>
          <p className="text-sm text-slate-600">{room.taken.length} of {room.seats} seats taken · Invigilators: {room.invigilators.map((item) => item.name).join(", ") || "none yet"}</p>
        </div>
        {canManage && <button onClick={onWatch} className={secondaryButton}>Invigilators</button>}
      </div>
      <div className="overflow-x-auto">
        <p className="mb-2 min-w-max rounded bg-slate-100 py-1 text-center text-xs text-slate-600">Board</p>
        <div className="grid min-w-max gap-1" style={{ gridTemplateColumns: `repeat(${room.columns}, minmax(6.5rem, 1fr))` }}>
          {range(room.rows).flatMap((row) => range(room.columns).map((column) => {
            const seat = at.get(`${row}|${column}`);
            return seat ? (
              <div key={`${row}|${column}`} title={`${seat.fullName}, row ${row}, seat ${column}`} className={`rounded border px-2 py-1 text-xs ${shadeOf(seat.courseCode)}`}>
                <p className="truncate font-medium text-slate-900">{seat.studentNo}</p>
                <p className="truncate text-slate-700">{seat.fullName}</p>
                <p className="text-slate-600">{seat.courseCode} · {row}/{column}</p>
              </div>
            ) : <div key={`${row}|${column}`} className="rounded border border-dashed border-slate-200 px-2 py-3 text-center text-xs text-slate-400">empty</div>;
          }))}
        </div>
      </div>
    </section>
  );
}

function Sitting({ examId, examName, sitting, canManage, onChanged }) {
  const { date, startsAt } = sitting;
  const load = useCallback(() => examinationApi.seats(examId, date, startsAt), [examId, date, startsAt]);
  const { data, error, reload } = useData(load);
  const [chosen, setChosen] = useState([]);
  const [spaced, setSpaced] = useState(false);
  const [watching, setWatching] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const rooms = data?.rooms || [];
  const used = rooms.filter((room) => room.taken.length > 0);
  const places = rooms.filter((room) => chosen.includes(room.id)).reduce((sum, room) => sum + (spaced ? Math.ceil(room.seats / 2) : room.seats), 0);
  const shadeOf = (code) => SHADES[sitting.courses.indexOf(code) % SHADES.length] || SHADES[0];

  const make = async () => {
    if (sitting.seated && !window.confirm("Make this seat plan again? Students may get other seats.")) return;
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      const result = await examinationApi.makeSeats(examId, { date, startsAt, roomIds: chosen, spaced });
      setNotice(`${result.placed} students have a seat.${result.sameBeside ? ` ${result.sameBeside} of them sit next to someone with the same paper, because the papers are not equally large. Leave seats empty to avoid it.` : " Nobody sits next to someone with the same paper."}`);
      reload();
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const print = () => {
    const seatRow = (seat) => [seat.studentNo, seat.fullName, seat.courseCode, seat.row, seat.column, ""];
    try {
      printPage({
        title: `${examName} seat plan`, style: ".room{break-after:page}.room:last-child{break-after:auto}",
        body: used.map((room) => `<div class="room"><h1>${escapeHtml(room.name)}${room.building ? `, ${escapeHtml(room.building)}` : ""}</h1><p>${escapeHtml(`${examName} · ${dayLabel(date)} · ${startsAt} to ${sitting.endsAt}`)}</p><p class="muted">Invigilators: ${escapeHtml(room.invigilators.map((item) => item.name).join(", ") || "—")}</p>${
          tableHtml(["Student ID", "Name", "Course", "Row", "Seat", "Signature"], [...room.taken].sort((a, b) => a.studentNo.localeCompare(b.studentNo)).map(seatRow))}</div>`).join(""),
      });
    } catch (err) {
      setProblem(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {canManage && data && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-800">{used.length ? "Make this plan again" : "Choose the rooms"}</h2>
          <p className="text-sm text-slate-600">{sitting.students} students write {sitting.courses.join(", ")}. Papers are mixed, so that neighbours write different ones where possible.</p>
          <div className="flex flex-wrap gap-2">
            {rooms.length === 0 && <p className="text-sm text-slate-500">Add a room below first.</p>}
            {rooms.map((room) => (
              <label key={room.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${room.busy ? "border-slate-200 text-slate-400" : "border-slate-300 text-slate-700"}`}>
                <input type="checkbox" disabled={room.busy} checked={chosen.includes(room.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, room.id] : chosen.filter((id) => id !== room.id))} />
                {room.name} ({room.seats}){room.busy ? ", another exam is there" : ""}
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={spaced} onChange={(e) => setSpaced(e.target.checked)} /> Leave every other seat empty</label>
          <div className="flex flex-wrap items-center gap-3">
            <button disabled={busy || !chosen.length} onClick={make} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Placing…" : "Place the students"}</button>
            <span className={`text-sm ${chosen.length && places < sitting.students ? "text-red-700" : "text-slate-600"}`}>{places} seats chosen for {sitting.students} students</span>
          </div>
        </section>
      )}
      {used.length > 0 && <button onClick={print} className={secondaryButton}>Print attendance sheets</button>}
      {used.map((room) => <RoomPlan key={room.id} room={room} shadeOf={shadeOf} canManage={canManage} onWatch={() => setWatching(room)} />)}
      {watching && <Invigilators examId={examId} sitting={sitting} room={watching} onClose={() => setWatching(null)} onSaved={(text) => { setWatching(null); setNotice(text); reload(); }} />}
    </div>
  );
}

function Plans({ view, canManage, onChanged }) {
  const { exam, sittings } = view;
  const [key, setKey] = useState("");
  const [problem, setProblem] = useState("");
  const sitting = sittings.find((item) => `${item.date}|${item.startsAt}` === key) || sittings[0];
  const publish = async (published) => {
    setProblem("");
    try {
      await examinationApi.publishSeats(exam.id, published);
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  if (!sitting) return <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No paper of this exam has a date and time yet. Set them in the <Link href="/admin/examination/schedule" className="font-medium underline">timetable</Link> first.</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Published at={exam.seatsPublishedAt} what="Seats" />
        {canManage && <button onClick={() => publish(!exam.seatsPublishedAt)} className={secondaryButton}>{exam.seatsPublishedAt ? "Withdraw" : "Publish seats"}</button>}
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Sittings">
        {sittings.map((item) => {
          const id = `${item.date}|${item.startsAt}`;
          return (
            <button key={id} role="tab" aria-selected={item === sitting} onClick={() => setKey(id)} className={`rounded-lg border px-3 py-2 text-left text-sm ${item === sitting ? "border-blue-500 bg-blue-50 text-blue-900" : "border-slate-200 bg-white text-slate-700"}`}>
              <span className="block font-medium">{dayLabel(item.date)}</span>
              <span className="block text-xs">{item.startsAt} to {item.endsAt} · {item.seated} of {item.students} seated</span>
            </button>
          );
        })}
      </div>
      <Sitting key={`${sitting.date}|${sitting.startsAt}`} examId={exam.id} examName={exam.name} sitting={sitting} canManage={canManage} onChanged={onChanged} />
    </div>
  );
}

export default function SeatPlanPage() {
  const { can, isReady } = useMe();
  const { exam, picker, error, isEmpty } = useExamChoice();
  const [roomsChanged, setRoomsChanged] = useState(0);
  const examId = exam?.id;
  const load = useCallback(() => (examId ? examinationApi.sittings(examId) : Promise.resolve(null)), [examId]);
  const { data: view, error: loadError, reload } = useData(load);
  if (isReady && !can("examination.read")) return <NoAccess />;
  const canManage = can("examination.approve");
  return (
    <SystemShell title="Seat plan" subtitle="Who sits where at each sitting, and who watches. Students see only their own seat, after you publish." crumbs={examCrumbs}>
      <div className="flex flex-wrap gap-3">{picker}</div>
      <ErrorBanner message={error || loadError} />
      {isEmpty && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Add an exam to this session on the Examinations page first.</p>}
      {view && view.exam.id === examId && <Plans key={`${examId}-${roomsChanged}`} view={view} canManage={canManage} onChanged={reload} />}
      <Rooms canManage={canManage} onChanged={() => setRoomsChanged((count) => count + 1)} />
    </SystemShell>
  );
}
