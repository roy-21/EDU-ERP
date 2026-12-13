import { Suspense } from "react";
import { ImportDesk } from "@/components/erp/ImportParts";
import StatusDesk from "./StatusDesk";

export default function Page() {
  return <Suspense fallback={null}><ImportDesk mode="UPDATE" title="Change Many Records" subtitle="Download the list, change it in Excel and send it back."><StatusDesk /></ImportDesk></Suspense>;
}
