import ManagedArea from "../_components/ManagedArea";

export default function AcademicCalendarPage() {
  return (
    <ManagedArea area="calendar" title="Academic Calendar" description="The session every class, exam and result belongs to."
      link={{ href: "/admin/institution/academic?tab=sessions", label: "Open the sessions in Academic Setup" }}>
      <p>Sessions, their dates and which one is current are kept in Academic Setup. Holidays and working days are in the attendance calendar.</p>
    </ManagedArea>
  );
}
