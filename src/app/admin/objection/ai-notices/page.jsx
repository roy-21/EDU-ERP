import CasesPage from "../_components/CasesPage";

export default function VoiceCasesPage() {
  return (
    <CasesPage
      source="VOICE_AI"
      title="AI voice notices"
      subtitle="Cases the voice assistant opened during calls. The caller is not signed in, so nothing is checked against the record and there is nobody in the portal to reply to: call back and keep notes here."
      empty="No cases from voice calls match."
    />
  );
}
