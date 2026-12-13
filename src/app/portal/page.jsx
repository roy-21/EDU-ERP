"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { authService } from "@/lib/auth";
import { portalApi } from "@/lib/identityServices";
import { ProtectedImage } from "@/app/admin/hostel/_components/hostelViews";
import AssistantChat from "@/components/assistant/AssistantChat";
import VoiceCall from "@/components/assistant/VoiceCall";
import LeaveSection from "./LeaveSection";
import RequestsSection from "./RequestsSection";
import RecordSection from "./RecordSection";
import PortfolioSection from "./PortfolioSection";
import ClassroomSection from "./ClassroomSection";
import LmsSection from "./LmsSection";
import ExamSection from "./ExamSection";
import PapersSection from "./PapersSection";
import ScholarshipSection from "./ScholarshipSection";
import TransportSection from "./TransportSection";
import VotingSection from "./VotingSection";
import IdCardSection from "./IdCardSection";
import FeedbackSection from "./FeedbackSection";
import LibrarySection from "./LibrarySection";
import ResearchSection from "./ResearchSection";
import ChildSection from "./ChildSection";
import FeesSection from "./FeesSection";
import ComplaintsSection from "./ComplaintsSection";
import SchoolSection from "./SchoolSection";
import NotificationBell from "@/components/NotificationBell";
import { BrandMark, SupportLine, useBrand } from "@/components/Brand";
import { DataTable, ErrorBanner, StatusBadge, formatDateTime, friendlyError, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// A guardian with no linked student gets 404s for bills and meals; that is shown as a message.
const orNull = (promise) => promise.catch((err) => (/linked|No students/.test(err.message) ? null : Promise.reject(err)));

function MealCard({ meal, order, canBook, student, onDone, onError }) {
  const [quantity, setQuantity] = useState(order?.quantity || 1);
  const [isBusy, setIsBusy] = useState(false);
  const loadImage = useCallback(() => portalApi.mealImage(meal.id, student), [meal.id, student]);
  const isOpen = meal.status === "Booking Open";

  const run = async (work, message) => {
    setIsBusy(true);
    try {
      await work();
      onDone(message);
    } catch (err) {
      onError(friendlyError(err));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
      {meal.hasImage && <ProtectedImage load={loadImage} alt={`Photo of ${meal.title}`} className="h-36 w-full rounded-none" />}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-800">{meal.title}</h3>
            <p className="text-xs text-slate-500">{meal.mealType} · {meal.mealDate}</p>
          </div>
          <StatusBadge status={meal.status} />
        </div>
        <p className="text-sm text-slate-600">{meal.menuItems.join(", ")}</p>
        <p className="text-sm font-semibold text-slate-800">{money(meal.unitPrice)} per meal</p>
        <p className="text-xs text-slate-500">
          {isOpen ? `Order by ${formatDateTime(meal.bookingClosesAt)}` : meal.status === "Published" ? `Opens ${formatDateTime(meal.bookingOpensAt)}` : "Ordering is closed"} · Collect {formatDateTime(meal.collectFrom)} to {formatDateTime(meal.collectUntil)}
        </p>
        {order && <p className="rounded bg-green-50 px-2 py-1 text-sm text-green-800">You ordered {order.quantity}. {order.outstandingAmount > 0 ? `${money(order.outstandingAmount)} to pay.` : "Paid."}</p>}
        {isOpen && canBook && (
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
            <label className="text-sm text-slate-600" htmlFor={`qty-${meal.id}`}>Quantity</label>
            <input id={`qty-${meal.id}`} type="number" min="1" max="20" value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className="w-20 rounded border border-slate-300 px-2 py-1 text-sm" />
            {order ? (
              <>
                <button disabled={isBusy || quantity === order.quantity} onClick={() => run(() => portalApi.changeBooking(order.id, quantity), `Changed your ${meal.title} order to ${quantity}.`)} className={`${secondaryButton} disabled:opacity-50`}>Change</button>
                <button disabled={isBusy} onClick={() => window.confirm(`Cancel your ${meal.title} order?`) && run(() => portalApi.cancelBooking(order.id), `Cancelled your ${meal.title} order.`)} className="text-sm font-medium text-red-600 hover:text-red-800">Cancel</button>
              </>
            ) : (
              <button disabled={isBusy} onClick={() => run(() => portalApi.book(meal.id, quantity), `Ordered ${quantity} × ${meal.title}. It is added to your bills.`)} className={`${primaryButton} disabled:opacity-50`}>Order</button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

// A guardian's chosen child is kept for this browser tab, so a reload does not ask again.
const CHILD_KEY = "portal_child";
const rememberedChild = () => {
  try {
    return typeof window === "undefined" ? "" : sessionStorage.getItem(CHILD_KEY) || "";
  } catch {
    return "";
  }
};
// A notification link opens a child, a tab and a teacher: /portal?student=..&tab=messages&teacher=..
// or a complaint: /portal?student=..&tab=complaints&complaint=.., or a school message or meeting: /portal?tab=school&message=..
const linkParams = () => {
  try {
    return typeof window === "undefined" ? {} : Object.fromEntries(new URLSearchParams(window.location.search));
  } catch {
    return {};
  }
};
const rememberChild = (id) => {
  try {
    if (id) sessionStorage.setItem(CHILD_KEY, id);
    else sessionStorage.removeItem(CHILD_KEY);
  } catch {
    // Without storage the guardian is asked again after a reload.
  }
};

// A guardian with more than one child chooses whose records to open.
function ChildPicker({ me, onPick }) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-lg font-bold text-slate-800">Choose your child</h2>
        <p className="text-sm text-slate-600">{me.wards.length} children are linked to your account. You can switch at any time from the top of the page.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {me.wards.map((ward) => (
          <button key={ward.studentId} onClick={() => onPick(ward.studentId)} className="rounded-xl border border-slate-200 p-4 text-left hover:border-blue-400 hover:bg-blue-50">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 text-lg font-bold text-blue-800" aria-hidden="true">{ward.name.charAt(0)}</span>
            <span className="mt-2 block font-semibold text-slate-900">{ward.name}</span>
            <span className="block text-sm text-slate-500">{ward.studentId}{ward.relationship ? ` · you are the ${ward.relationship.toLowerCase()}` : ""}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export default function StudentPortal() {
  const [allowed, setAllowed] = useState(null);
  const brand = useBrand();
  const [link] = useState(linkParams);
  const [student, setStudentState] = useState(() => linkParams().student || rememberedChild());
  const setStudent = (id) => {
    rememberChild(id);
    setStudentState(id);
  };
  // Keep the child from a link, then tidy the address so a reload does not reopen the link.
  useEffect(() => {
    if (link.student) rememberChild(link.student);
    if (window.location.search) window.history.replaceState(null, "", "/portal");
  }, [link]);
  // The part a link names loads a moment later, so look for it until it is there.
  useEffect(() => {
    if (!["exams", "certificates", "scholarships", "voting", "transport", "feedback"].includes(link.tab)) return undefined;
    let tries = 0;
    const timer = setInterval(() => {
      const part = document.getElementById(link.tab);
      tries += 1;
      if (part) part.scrollIntoView({ block: "start" });
      if (part || tries > 40) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  }, [link]);
  const loadAll = useCallback(
    () => Promise.all([portalApi.me(student || undefined).catch((err) => {
      // A remembered child who is not this account's (another guardian signed in on this tab).
      if (student && /not linked/.test(err.message)) {
        rememberChild("");
        return portalApi.me();
      }
      throw err;
    }), orNull(portalApi.invoices(student || undefined)), orNull(portalApi.meals(student || undefined)), orNull(portalApi.academics(student || undefined)),
      orNull(portalApi.fees(student || undefined)), orNull(portalApi.notices())]),
    [student]
  );
  const { data, error, reload } = useData(loadAll);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [dismissed, setDismissed] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("portal_seen_popups") || "[]");
    } catch {
      return [];
    }
  });
  const dismiss = (id) => {
    if (!id) return;
    const next = [...dismissed, id].slice(-100);
    setDismissed(next);
    try {
      localStorage.setItem("portal_seen_popups", JSON.stringify(next));
    } catch {
      // A blocked storage only means the pop-up shows again next time.
    }
  };
  const [openNotice, setOpenNotice] = useState(null);

  useEffect(() => {
    const token = typeof window !== "undefined" && localStorage.getItem("erp_access_token");
    if (!token) {
      window.location.href = "/login?from=/portal";
      return;
    }
    Promise.resolve().then(() => setAllowed(true));
  }, []);

  const pay = async (invoice) => {
    setActionError("");
    try {
      const { url } = await portalApi.payLink(invoice.id, student || undefined);
      window.location.assign(url);
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  if (!allowed) return null;
  const [me, bills, meals, academics, fees, notices] = data || [];
  const popup = (notices || []).find((item) => item.display === "POPUP" && !dismissed.includes(item.id));
  const board = (notices || []).filter((item) => item.display === "BOARD");
  // Someone to show: a student, or a guardian with at least one linked ward.
  const people = Boolean(me) && (!me.isGuardian || me.wards.length > 0);
  // Several children and none chosen yet in this tab: ask first.
  const mustPick = Boolean(me?.isGuardian) && (me?.wards?.length || 0) > 1 && (!student || !me.wards.some((ward) => ward.studentId === student));
  const has = (moduleId) => people && Boolean(me.modules?.includes(moduleId));
  const orders = (meals?.orders || []).filter((item) => item.status === "Confirmed");

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <BrandMark size="h-11 w-11" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-700">{brand.institution || brand.name}</p>
            <p className="text-xs uppercase tracking-wide text-slate-500">{me?.isGuardian ? "Guardian Portal" : me?.tenantKind === "ACCOMMODATION" ? "Resident Portal" : "Student Portal"}</p>
            <h1 className="text-lg font-bold text-slate-800">{!me ? "Loading..." : me.isGuardian ? me.fullName : `${me.fullName} (${me.studentId})`}</h1>
            {me?.isGuardian && me.wards.length > 0 && (
              <label className="mt-1 flex min-w-0 items-center gap-2 text-sm text-slate-600">
                Student
                <select aria-label="Choose student" value={student || me.studentId || ""} onChange={(e) => setStudent(e.target.value)} className="min-w-0 max-w-full flex-1 rounded border border-slate-300 px-2 py-1 text-sm sm:flex-none">
                  {me.wards.map((ward) => <option key={ward.studentId} value={ward.studentId}>{ward.name} ({ward.studentId}){ward.relationship ? ` · ${ward.relationship}` : ""}</option>)}
                </select>
              </label>
            )}
          </div>
          <div className="flex items-center gap-2">
            {me && <NotificationBell emailSettings={Boolean(me.isGuardian)} />}
            <Link href="/portal/security" className={secondaryButton}>Settings and Security</Link>
            <button onClick={() => { rememberChild(""); authService.logout(); }} className={secondaryButton}>Sign Out</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 p-4">
        <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
        {error && <p className="text-sm text-slate-600">If you are staff, use the <Link href="/admin" className="text-blue-700 underline">admin panel</Link>.</p>}
        {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}

        {me && mustPick && <ChildPicker me={me} onPick={setStudent} />}
        {!mustPick && (
        <>
        {me?.isGuardian && me.wards.length === 0 && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">No students are linked to your account yet. Ask the institution office to link your child.</p>
        )}
        {me && has("hostel") && (
          <section className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 md:col-span-2">
              <p className="text-xs text-slate-500">Hostel</p>
              {me.hostel ? (
                <>
                  <p className="font-semibold text-slate-800">{me.hostel.room}{me.hostel.seatNumber ? `, seat ${me.hostel.seatNumber}` : ""}</p>
                  <p className="text-sm text-slate-600">{me.hostel.status} · Rent {money(me.hostel.monthlyRent)} a month</p>
                </>
              ) : (
                <p className="text-sm text-slate-600">No hostel seat on record.</p>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Hostel to pay</p>
              <p className="text-2xl font-bold text-orange-600">{money(bills?.totalOutstanding || 0)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">Hostel overdue</p>
              <p className="text-2xl font-bold text-red-600">{money(bills?.totalOverdue || 0)}</p>
            </div>
          </section>
        )}

        {me?.modules?.includes("voice-ai") && (
          <section className="space-y-2">
            <h2 className="font-bold text-slate-800">Ask the assistant</h2>
            <VoiceCall />
            <AssistantChat compact />
          </section>
        )}

        {me?.isGuardian && has("guardian") && <SchoolSection initialMessage={link.tab === "school" ? link.message : undefined} initialMeeting={link.tab === "school" ? link.meeting : undefined} />}
        {me && people && me.enrolled && <ChildSection key={`child-${student || me.studentId}`} student={student} me={me} initialTab={link.tab} initialTeacher={link.teacher} />}
        {/* Each part shows only when the institution has its module (and, for the record, a student record). */}
        {me && has("classroom") && <ClassroomSection key={`cls-${student || me.studentId}`} student={student} me={me} />}
        {me && has("lms") && <LmsSection key={`lms-${student || me.studentId}`} student={student} me={me} />}
        {me && has("teacher") && me.enrolled && !me.isGuardian && <FeedbackSection />}
        {me && has("examination") && me.enrolled && <ExamSection key={`ex-${student || me.studentId}`} student={student} isGuardian={Boolean(me.isGuardian)} />}
        {me && people && me.enrolled && <RecordSection key={`rec-${student || me.studentId}`} student={student} />}
        {me && people && me.enrolled && <PortfolioSection key={`pf-${student || me.studentId}`} student={student} childName={me.isGuardian ? me.wards.find((ward) => ward.studentId === (student || me.studentId))?.name : undefined} />}
        {me && me.enrolled && has("student") && <IdCardSection key={`idc-${student || me.studentId}`} student={student} />}
        {me && has("attendance") && <LeaveSection key={student || me.studentId} student={student} me={me} />}
        {me && (has("application") || has("hostel")) && <RequestsSection key={`rq-${student || me.studentId}`} student={student} me={me} />}
        {me && me.enrolled && has("scholarship") && <ScholarshipSection key={`sch-${student || me.studentId}`} student={student} />}
        {me && me.enrolled && (has("certificate") || has("document")) && <PapersSection key={`pap-${student || me.studentId}`} student={student} certificates={has("certificate")} documents={has("document")} />}
        {me && me.enrolled && has("transport") && <TransportSection key={`trn-${student || me.studentId}`} student={student} />}
        {me && has("voting") && <VotingSection />}
        {me && has("objection") && <ComplaintsSection key={`cmp-${student || me.studentId}`} student={student} initialComplaint={link.tab === "complaints" ? link.complaint : undefined} />}

        {board.length > 0 && (
          <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-bold text-slate-800">Notices</h2>
            {board.slice(0, 5).map((item) => (
              <button key={item.id} onClick={() => setOpenNotice(item)} className="block w-full rounded-lg border border-slate-100 p-3 text-left hover:bg-slate-50">
                <p className={`font-medium ${item.category === "URGENT" ? "text-red-700" : "text-slate-800"}`}>{item.isPinned ? "📌 " : ""}{item.title}</p>
                <p className="line-clamp-1 text-sm text-slate-500">{item.body}</p>
              </button>
            ))}
          </section>
        )}

        {fees && (fees.invoices.length > 0 || fees.payments.length > 0) && <FeesSection fees={fees} student={student} />}

        {me && has("library") && <LibrarySection key={`lib-${student || me.studentId}`} student={student} me={me} />}
        {me && has("research") && !me.isGuardian && <ResearchSection />}

        {(openNotice || popup) && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => (openNotice ? setOpenNotice(null) : dismiss(popup?.id))}>
            <div role="dialog" aria-modal="true" aria-label={(openNotice || popup).title} onClick={(e) => e.stopPropagation()} className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
              <h2 className="text-lg font-bold text-slate-800">{(openNotice || popup).title}</h2>
              <p className="mt-1 text-xs text-slate-500">{formatDateTime((openNotice || popup).publishAt || (openNotice || popup).publishedAt)}</p>
              <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-700">{(openNotice || popup).body}</p>
              <div className="mt-4 flex justify-end"><button onClick={() => (openNotice ? setOpenNotice(null) : dismiss(popup?.id))} className={primaryButton}>{openNotice ? "Close" : "Got it"}</button></div>
            </div>
          </div>
        )}

        {academics?.enrolled && (
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="font-bold text-slate-800">Academics</h2>
                <p className="text-sm text-slate-600">{academics.program}{academics.section ? ` · ${academics.section}` : ""}</p>
              </div>
              <div className="flex gap-4 text-sm">
                <p>Attendance <strong className={academics.attendance.overallPercent !== null && academics.attendance.overallPercent < 75 ? "text-red-600" : "text-slate-900"}>{academics.attendance.overallPercent ?? "—"}%</strong></p>
                <p>CGPA <strong className="text-slate-900">{academics.transcript.cgpa === null ? "—" : academics.transcript.cgpa.toFixed(2)}</strong></p>
              </div>
            </div>
            {academics.attendance.classes.length > 0 && (
              <DataTable columns={["Course", "Attended", "Absent", "%"]} hasRows minWidth="min-w-[360px]">
                {academics.attendance.classes.map((row) => (
                  <tr key={row.classId} className="border-b border-slate-100">
                    <td className="px-4 py-2 text-slate-700">{row.courseCode} · {row.courseTitle}</td>
                    <td className="px-4 py-2 text-slate-600">{row.attended}</td>
                    <td className="px-4 py-2 text-slate-600">{row.absent}</td>
                    <td className="px-4 py-2 font-medium text-slate-800">{row.percent ?? "—"}</td>
                  </tr>
                ))}
              </DataTable>
            )}
            {academics.transcript.terms.length === 0 && <p className="text-sm text-slate-500">No published results yet.</p>}
            {academics.transcript.terms.map((term) => (
              <div key={`${term.session}-${term.term}`}>
                <p className="mb-1 text-sm font-medium text-slate-700">{term.session} · {term.term} · GPA {term.gpa?.toFixed(2)}</p>
                <DataTable columns={["Course", "Credits", "Grade", "Point"]} hasRows minWidth="min-w-[360px]">
                  {term.courses.map((course) => (
                    <tr key={course.courseCode} className="border-b border-slate-100">
                      <td className="px-4 py-2 text-slate-700">{course.courseCode} · {course.courseTitle}</td>
                      <td className="px-4 py-2 text-slate-600">{course.credits}</td>
                      <td className={`px-4 py-2 font-semibold ${course.passed ? "text-slate-800" : "text-red-600"}`}>{course.letter}</td>
                      <td className="px-4 py-2 text-slate-600">{course.gradePoint.toFixed(2)}</td>
                    </tr>
                  ))}
                </DataTable>
              </div>
            ))}
          </section>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">My Bills</h2>
          <DataTable columns={["Invoice", "For", "Due", "Amount", "Paid", "Balance", "Status", ""]} isLoading={!data && !error} hasRows={(bills?.invoices || []).length > 0} emptyMessage="No bills." minWidth="min-w-[760px]">
            {(bills?.invoices || []).map((invoice) => (
              <tr key={invoice.id} className="border-b border-slate-100">
                <td className="px-4 py-3 font-mono text-xs text-slate-700">{invoice.invoiceNumber}</td>
                <td className="px-4 py-3 text-slate-700">{invoice.title || invoice.category}</td>
                <td className="px-4 py-3 text-slate-600">{invoice.dueDate}</td>
                <td className="px-4 py-3 tabular-nums text-slate-700">{money(invoice.amountDue ?? invoice.rentAmount)}</td>
                <td className="px-4 py-3 tabular-nums text-green-700">{money(invoice.paidAmount)}</td>
                <td className="px-4 py-3 tabular-nums text-orange-700">{money(invoice.outstandingAmount)}</td>
                <td className="px-4 py-3"><StatusBadge status={invoice.status} /></td>
                <td className="px-4 py-3">{invoice.outstandingAmount > 0 && <button onClick={() => pay(invoice)} className={primaryButton}>Pay</button>}</td>
              </tr>
            ))}
          </DataTable>
        </section>

        <section className="space-y-3">
          <div className="flex items-end justify-between">
            <h2 className="font-bold text-slate-800">Meals</h2>
            {meals?.summary && <p className="text-sm text-slate-600">{meals.summary.totalMealsOrdered} ordered · {money(meals.summary.totalOutstanding)} unpaid</p>}
          </div>
          {meals && !meals.canBook && <p className="text-sm text-slate-500">{me?.isGuardian ? "Meals are ordered by the student. You can see their orders here." : "Meal ordering is for students with a hostel seat."}</p>}
          {meals && meals.meals.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">No meals are open right now.</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(meals?.meals || []).map((meal) => (
              <MealCard
                key={meal.id}
                meal={meal}
                order={orders.find((item) => item.mealId === meal.id)}
                canBook={meals.canBook}
                student={student || undefined}
                onDone={(message) => { setActionError(""); setNotice(message); reload(); }}
                onError={setActionError}
              />
            ))}
          </div>
        </section>
        </>
        )}
        <SupportLine className="pb-4 text-center text-sm text-slate-600" />
      </main>
    </div>
  );
}
