import { redirect } from "next/navigation";

// Expected grades are with the other forecasts.
export default function GradePredictionPage() {
  redirect("/admin/ai-analytics/grade-prediction");
}
