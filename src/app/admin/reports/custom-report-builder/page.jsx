import { Suspense } from "react";
import Builder from "./Builder";

export default function Page() {
  return <Suspense fallback={null}><Builder /></Suspense>;
}
