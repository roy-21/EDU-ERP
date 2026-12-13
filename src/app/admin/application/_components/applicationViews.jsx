"use client";

import { useEffect, useRef, useState } from "react";

const TONES = {
  green: "bg-green-100 text-green-800",
  amber: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
  blue: "bg-blue-100 text-blue-800",
  slate: "bg-slate-100 text-slate-700",
};
const Badge = ({ tone, children }) => <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;

const APP = { IN_PROGRESS: ["In progress", "amber"], APPROVED: ["Approved", "green"], REJECTED: ["Rejected", "red"], CANCELLED: ["Cancelled", "slate"] };
export const AppStatus = ({ status }) => {
  const [label, tone] = APP[status] || [status, "slate"];
  return <Badge tone={tone}>{label}</Badge>;
};

const STEP = {
  WAITING: ["Waiting", "slate"],
  PENDING: ["Waiting for them now", "amber"],
  SIGNED: ["Signed", "green"],
  APPROVED: ["Approved", "green"],
  DECLINED: ["Declined", "red"],
  SKIPPED: ["Skipped", "slate"],
  REJECTED: ["Rejected", "red"],
  CANCELLED: ["Not needed", "slate"],
};
export const StepStatus = ({ status }) => {
  const [label, tone] = STEP[status] || [status, "slate"];
  return <Badge tone={tone}>{label}</Badge>;
};

// Draw a signature with mouse, finger or pen; returns a PNG data URL through onChange.
export function SignaturePad({ onChange }) {
  const canvas = useRef(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const scale = window.devicePixelRatio || 1;
    element.width = element.offsetWidth * scale;
    element.height = element.offsetHeight * scale;
    const context = element.getContext("2d");
    context.scale(scale, scale);
    context.lineWidth = 2;
    context.lineCap = "round";
    context.strokeStyle = "#0f172a";
  }, []);

  const point = (event) => {
    const box = canvas.current.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const start = (event) => {
    if (!canvas.current) return;
    drawing.current = true;
    canvas.current.setPointerCapture(event.pointerId);
    const context = canvas.current.getContext("2d");
    context.beginPath();
    context.moveTo(...point(event));
  };
  const move = (event) => {
    if (!drawing.current || !canvas.current) return;
    const context = canvas.current.getContext("2d");
    context.lineTo(...point(event));
    context.stroke();
    setEmpty(false);
  };
  const end = () => {
    if (!drawing.current || !canvas.current) return;
    drawing.current = false;
    onChange(canvas.current.toDataURL("image/png"));
  };
  const clear = () => {
    if (!canvas.current) return;
    canvas.current.getContext("2d").clearRect(0, 0, canvas.current.width, canvas.current.height);
    setEmpty(true);
    onChange("");
  };

  return (
    <div className="space-y-1">
      <canvas ref={canvas} aria-label="Signature pad: draw your signature" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerLeave={end}
        className="h-36 w-full touch-none rounded-lg border-2 border-dashed border-slate-300 bg-white" />
      <div className="flex justify-between text-xs text-slate-500">
        <span>{empty ? "Sign inside the box" : "Signed"}</span>
        <button type="button" onClick={clear} className="font-medium text-blue-600">Clear</button>
      </div>
    </div>
  );
}
