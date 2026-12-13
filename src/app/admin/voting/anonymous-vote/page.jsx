import BallotDesk from "@/components/erp/BallotDesk";

export default function Page() {
  return (
    <BallotDesk secret title="Secret votes" subtitle="Every vote whose papers carry no name."
      intro={(
        <section className="space-y-1 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
          <h2 className="font-bold text-slate-800">What secret means here</h2>
          <p>Two lists are kept apart: the voter list says who has voted, and the box holds papers without a name, an account or a time. Nothing in the system joins them, not even for an administrator.</p>
          <p>When fewer than three people have answered, the figures stay hidden. While an election is open, only the turnout is shown.</p>
          <p>Each voter gets a receipt that proves their paper is in the box, without saying what is on it. When voting closes, all papers are sealed together, so a later change is noticed.</p>
          <p>It does not protect against someone who runs the database server itself and watches it while people vote.</p>
        </section>
      )} />
  );
}
