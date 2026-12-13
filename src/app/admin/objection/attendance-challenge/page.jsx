import CasesPage from "../_components/CasesPage";

export default function AttendanceChallengePage() {
  return (
    <CasesPage
      kind="ATTENDANCE"
      title="Attendance challenges"
      subtitle="Absent or late marks the family says are wrong, within 30 days of the class. Accepting one can correct the register straight from the case; the guardian is told the absence notice was a mistake."
      empty="No attendance challenges match."
    />
  );
}
