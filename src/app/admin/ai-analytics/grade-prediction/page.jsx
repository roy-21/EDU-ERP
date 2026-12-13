import { Suspense } from "react";
import ResultsAhead from "./ResultsAhead";

export default function Page() {
  return <Suspense fallback={null}><ResultsAhead /></Suspense>;
}
