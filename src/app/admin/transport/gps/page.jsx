"use client";

import { useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { useMe } from "@/lib/useMe";
import { transportCrumbs } from "@/components/erp/TransportParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, ViewModal, dangerButton, formatDateTime, friendlyError, linkButton, useData } from "@/components/erp/ui";

const base = () => process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";

export default function GpsPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(transportApi.buses);
  const [problem, setProblem] = useState("");
  const [made, setMade] = useState(null);
  if (isReady && !can("transport.read")) return <NoAccess />;
  const change = async (bus, remove) => {
    if (remove && !window.confirm(`Remove the key of ${bus.regNo}? Its device stops being heard.`)) return;
    if (!remove && bus.hasDevice && !window.confirm(`Make a new key for ${bus.regNo}? The old one stops working at once.`)) return;
    setProblem("");
    try {
      const saved = await transportApi.device(bus.id, remove ? { remove: true } : { name: "GPS device" });
      if (!remove) setMade(saved);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <SystemShell title="GPS devices" subtitle="A device in the bus can send its place, so the driver's phone is not needed." crumbs={transportCrumbs}>
      <ErrorBanner message={error || problem} />
      <p className="text-sm text-slate-600">Each bus has its own key. A place is kept only while the bus is on a trip, and for 30 days.</p>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Bus", "Device", "Last heard", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="Add a bus first." minWidth="min-w-[600px]">
          {(data || []).filter((bus) => bus.status !== "RETIRED").map((bus) => (
            <tr key={bus.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium text-slate-800">{bus.regNo}<span className="block text-xs font-normal text-slate-500">{bus.name}</span></td>
              <td className="px-4 py-3 text-slate-700">{bus.hasDevice ? "Has a key" : "None"}</td>
              <td className="px-4 py-3 text-slate-700">{!bus.hasDevice ? "-" : bus.lastSeenAt ? formatDateTime(bus.lastSeenAt) : "Never"}</td>
              <td className="px-4 py-3">{can("transport.approve") && <span className="flex flex-wrap gap-3"><button onClick={() => change(bus, false)} aria-label={`${bus.hasDevice ? "New key" : "Make a key"} for ${bus.regNo}`} className={linkButton}>{bus.hasDevice ? "New key" : "Make a key"}</button>{bus.hasDevice && <button onClick={() => change(bus, true)} aria-label={`Remove the key of ${bus.regNo}`} className={dangerButton}>Remove</button>}</span>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {made && (
        <ViewModal title={`Key for ${made.regNo}`} onClose={() => setMade(null)} wide>
          <p className="text-sm text-slate-700">Copy it into the device now. It is shown only this once.</p>
          <p id="device-key" className="break-all rounded-lg bg-slate-100 p-3 font-mono text-sm text-slate-900">{made.key}</p>
          <p className="text-sm text-slate-700">The device sends this every 10 to 30 seconds (speed is in km/h and may be left out):</p>
          <pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-100 p-3 text-xs text-slate-800">{`POST ${base()}/public/transport/position\nX-Device-Key: (the key)\nContent-Type: application/json\n\n{"lat": 23.7583, "lng": 90.3900, "speed": 28}`}</pre>
        </ViewModal>
      )}
    </SystemShell>
  );
}
