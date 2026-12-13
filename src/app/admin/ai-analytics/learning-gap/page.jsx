import { Suspense } from "react";
import LearningGaps from "./LearningGaps";

export default function Page() {
  return <Suspense fallback={null}><LearningGaps /></Suspense>;
}
