import { money } from "@/components/erp/ui";

export const scholarshipCrumbs = [{ href: "/admin/scholarship", label: "Scholarships" }];
export const KIND_LABEL = { MERIT: "Merit", NEED: "Need based", GOVERNMENT: "Government", NGO: "NGO", SPONSOR: "Sponsored", OTHER: "Other" };
export const SPONSOR_LABEL = { GOVERNMENT: "Government", NGO: "NGO", COMPANY: "Company", TRUST: "Trust or foundation", PERSON: "Person", ALUMNI: "Alumni", OTHER: "Other" };
export const METHOD_LABEL = { BANK: "Bank transfer", BKASH: "bKash", NAGAD: "Nagad", ROCKET: "Rocket", CASH: "Cash", CHEQUE: "Cheque", OTHER: "Other" };
export const FEE_LABEL = { TUITION: "Tuition", ADMISSION: "Admission", EXAM: "Exam", LAB: "Lab", LIBRARY: "Library", TRANSPORT: "Transport", DEVELOPMENT: "Development", OTHER: "Other" };
export const methodOptions = Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label }));

export const awardLabel = (item, value = item.awardValue ?? item.value, type = item.awardType ?? item.type) =>
  type === "PERCENT" ? `${value}% off ${item.covers?.length ? `${item.covers.map((fee) => FEE_LABEL[fee]).join(", ").toLowerCase()} fees` : "fees"}`
    : type === "AMOUNT" ? `${money(value)} off fees` : item.instalments > 1 ? `${money(value)} a month, ${item.instalments} months` : `${money(value)} paid to the student`;

const TONES = { OPEN: "bg-green-100 text-green-900", SOON: "bg-blue-100 text-blue-900", DRAFT: "bg-slate-100 text-slate-700", CLOSED: "bg-slate-200 text-slate-800", PENDING: "bg-amber-100 text-amber-900", APPROVED: "bg-blue-100 text-blue-900", COMPLETED: "bg-green-100 text-green-900", REJECTED: "bg-red-100 text-red-900", CANCELLED: "bg-slate-100 text-slate-700", ACTIVE: "bg-green-100 text-green-900", USED: "bg-slate-100 text-slate-700", ENDED: "bg-red-100 text-red-900", DUE: "bg-amber-100 text-amber-900", PAID: "bg-green-100 text-green-900" };
const WORDS = { OPEN: "Open", SOON: "Opens later", DRAFT: "Draft", CLOSED: "Closed", PENDING: "Waiting", APPROVED: "Approved", COMPLETED: "Awarded", REJECTED: "Rejected", CANCELLED: "Cancelled", ACTIVE: "Running", USED: "Given in full", ENDED: "Ended early", DUE: "To pay", PAID: "Paid" };
export const ScholarshipBadge = ({ status }) => <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${TONES[status] || TONES.DRAFT}`}>{WORDS[status] || status}</span>;

const MARK = { true: ["✓", "text-green-800", "meets the rule"], false: ["✗", "text-red-700", "does not meet the rule"], null: ["?", "text-amber-800", "to be checked by a person"] };
// How a student stands against each rule. The sign is also said in words for screen readers.
export function RuleList({ rules }) {
  return (
    <ul className="space-y-0.5 text-xs">
      {rules.map((item) => {
        const [sign, tone, words] = MARK[String(item.ok)];
        return <li key={item.rule} className={`relative ${tone}`}><span aria-hidden="true">{sign}</span><span className="sr-only">{words}:</span> {item.rule}: {item.has}{item.ok === true ? "" : ` (needs ${item.needs})`}</li>;
      })}
    </ul>
  );
}
