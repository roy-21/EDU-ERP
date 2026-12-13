import { Suspense } from "react";
import AttendanceAhead from "./AttendanceAhead";

export default function Page() {
  return <Suspense fallback={null}><AttendanceAhead /></Suspense>;
}
