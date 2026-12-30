import { Check, Copy, Download } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

import {
  callNextWaitGuestServerFn,
  getWaitDeskServerFn,
  setWaitTicketServerFn,
} from "../../../lib/restaurant-wait.server";

const FORMATS = ["png", "jpeg", "svg", "vector", "pdf"] as const;

export function WaitingArea() {
  const [desk, setDesk] = useState<Awaited<ReturnType<typeof getWaitDeskServerFn>> | null>(null);
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    let stop = false;
    const load = () =>
      getWaitDeskServerFn()
        .then((res) => {
          if (stop) return;
          setDesk(res);
          setError("");
          setQr((current) => {
            if (current) return current;
            void QRCode.toDataURL(res.joinUrl, { width: 640, margin: 1 }).then((url) => {
              if (!stop) setQr(url);
            });
            return current;
          });
        })
        .catch((err) => {
          if (!stop) setError(err instanceof Error ? err.message : "The waiting area could not be loaded");
        });
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, []);

  async function run(label: string, task: () => Promise<Awaited<ReturnType<typeof getWaitDeskServerFn>>>) {
    setBusy(label);
    setError("");
    try {
      setDesk(await task());
    } catch (err) {
      setError(err instanceof Error ? err.message : "That waiting-line action failed");
    } finally {
      setBusy("");
    }
  }

  async function copy(value: string, label: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied(""), 1500);
  }

  async function download(kind: (typeof FORMATS)[number]) {
    if (!desk) return;
    const svg = await QRCode.toString(desk.joinUrl, { type: "svg", margin: 1, width: 640 });
    if (kind === "svg" || kind === "vector") {
      save(new Blob([svg], { type: "image/svg+xml" }), `waiting-area.${kind === "vector" ? "svg" : "svg"}`);
      return;
    }
    if (kind === "pdf") {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF();
      doc.setFontSize(16);
      doc.text(desk.name, 20, 24);
      doc.setFontSize(11);
      doc.text("Scan to join the waiting line", 20, 34);
      if (qr) doc.addImage(qr, "PNG", 20, 44, 80, 80);
      doc.text(desk.joinUrl, 20, 136);
      doc.save("waiting-area.pdf");
      return;
    }
    const image = new Image();
    image.src = qr;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (kind === "jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, kind === "jpeg" ? "image/jpeg" : "image/png"),
    );
    if (blob) save(blob, `waiting-area.${kind === "jpeg" ? "jpg" : "png"}`);
  }

  if (!desk) return <p className="text-sm text-zinc-500">{error || "Loading the waiting area…"}</p>;

  return (
    <section className="space-y-5">
      <div>
        <h2 className="text-base font-bold text-zinc-900">Waiting Area</h2>
        <p className="mt-1 text-xs text-zinc-500">
          Guests scan this code, take a queue number, and follow the line. The screen shows the live line.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-3xl border border-zinc-200 bg-white p-5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Booking link</p>
          <p className="mt-2 break-all text-sm font-semibold text-zinc-800">{desk.joinUrl}</p>
          <button
            type="button"
            onClick={() => void copy(desk.joinUrl, "link")}
            className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-semibold"
          >
            {copied === "link" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied === "link" ? "Copied" : "Copy link"}
          </button>
          <p className="mt-4 text-[10px] font-bold uppercase tracking-wider text-zinc-400">Screen</p>
          <p className="mt-2 break-all text-sm font-semibold text-zinc-800">{desk.screenUrl}</p>
          <button
            type="button"
            onClick={() => void copy(desk.screenUrl, "screen")}
            className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-semibold"
          >
            {copied === "screen" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied === "screen" ? "Copied" : "Copy screen link"}
          </button>
        </div>
        <div className="flex flex-col items-center rounded-3xl border border-zinc-200 bg-white p-5">
          {qr ? <img src={qr} alt="Waiting area QR code" className="h-44 w-44" /> : null}
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {FORMATS.map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => void download(kind)}
                className="inline-flex items-center gap-1 rounded-full border border-zinc-200 px-2.5 py-1 text-[10px] font-bold uppercase"
              >
                <Download className="h-3 w-3" /> {kind}
              </button>
            ))}
          </div>
        </div>
      </div>
      {error ? <p className="text-xs font-semibold text-red-600">{error}</p> : null}
      {note ? <p className="text-xs font-semibold text-zinc-600">{note}</p> : null}
      <div className="overflow-hidden rounded-3xl border border-zinc-200 bg-white">
        <div className="flex items-center justify-between gap-3 border-b border-zinc-100 px-4 py-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Today's line</p>
          <button
            type="button"
            disabled={busy !== ""}
            onClick={() =>
              void run("next", async () => {
                const res = await callNextWaitGuestServerFn();
                setNote(
                  res.called
                    ? "The next guest was called."
                    : "No free table yet, so the line is unchanged.",
                );
                return res;
              })
            }
            className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
          >
            {busy === "next" ? "Calling…" : "Call next guest"}
          </button>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-50 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="px-4 py-2">Queue no.</th>
              <th className="px-4 py-2">Guest</th>
              <th className="px-4 py-2">WhatsApp</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2">Table</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {desk.tickets.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-xs text-zinc-400">
                  Nobody is waiting yet.
                </td>
              </tr>
            ) : (
              desk.tickets.map((ticket) => (
                <tr key={ticket.id} className="border-t border-zinc-100">
                  <td className="px-4 py-2 font-black">{ticket.tokenNo}</td>
                  <td className="px-4 py-2">{ticket.name}</td>
                  <td className="px-4 py-2">{ticket.phone}</td>
                  <td className="px-4 py-2 capitalize">{ticket.status}</td>
                  <td className="px-4 py-2">{ticket.tableName || "Next free table"}</td>
                  <td className="px-4 py-2 text-right">
                    {ticket.status === "called" ? (
                      <button
                        type="button"
                        disabled={busy !== ""}
                        onClick={() => void run(ticket.id, () => setWaitTicketServerFn({ data: { id: ticket.id, action: "seat" } }))}
                        className="mr-2 text-xs font-semibold text-emerald-700 disabled:opacity-40"
                      >
                        Seated
                      </button>
                    ) : null}
                    {ticket.status === "waiting" || ticket.status === "called" ? (
                      <button
                        type="button"
                        disabled={busy !== ""}
                        onClick={() => void run(ticket.id, () => setWaitTicketServerFn({ data: { id: ticket.id, action: "skip" } }))}
                        className="text-xs font-semibold text-zinc-500 disabled:opacity-40"
                      >
                        Skip
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
