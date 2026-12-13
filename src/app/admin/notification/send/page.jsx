import { Suspense } from "react";
import Compose from "./Compose";

export default function Page() {
  return <Suspense fallback={null}><Compose /></Suspense>;
}
