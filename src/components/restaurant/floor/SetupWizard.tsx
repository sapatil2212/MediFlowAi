// The one-time guide a new restaurant follows after signing up. Every step is
// the same screen the dashboard keeps under Settings, Menu and Payments, so
// nothing entered here has to be typed again.

import { ArrowLeft, ArrowRight, Check, Rocket, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { completeSetupServerFn, getSetupStatusServerFn } from "../../../lib/restaurant-ops.server";
import { cn } from "../../../lib/utils";
import { BookingRules } from "../BookingRules";
import { DiningAreasSettings } from "../DiningAreasSettings";
import { OperatingHours } from "../OperatingHours";
import { RestaurantBranchSettings } from "../RestaurantBranchSettings";
import { RestaurantProfilePanel } from "../RestaurantProfilePanel";
import { TableManager } from "../TableManager";
import { BillingSetup } from "./BillingSetup";
import { MenuBoard } from "./MenuBoard";
import { QrSheet } from "./ServiceFloor";

const STEPS = [
  { id: "profile", label: "Restaurant profile", hint: "Photo, details and account security" },
  { id: "hours", label: "Operating hours", hint: "When you open, and closure days" },
  { id: "areas", label: "Dining areas", hint: "Zones such as Main or Terrace" },
  { id: "tables", label: "Tables", hint: "Each table gets its own QR code" },
  { id: "rules", label: "Booking rules", hint: "Slot length and party size" },
  { id: "branches", label: "Branches", hint: "Optional, for more locations" },
  { id: "qr", label: "QR codes", hint: "Print them and place them on tables" },
  { id: "menu", label: "Menu", hint: "Upload your card or add dishes" },
  { id: "billing", label: "Bills and payments", hint: "Bill format and UPI" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

const LATER_KEY = "bmt_resto_setup_later";

export function SetupWizard({ role, onUpgrade }: { role: string; onUpgrade: () => void }) {
  const [state, setState] = useState<"checking" | "open" | "later" | "done">("checking");
  const [index, setIndex] = useState(0);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSetupStatusServerFn()
      .then((res) => {
        if (cancelled) return;
        if (!res.ok || res.complete) setState("done");
        else setState(sessionStorage.getItem(LATER_KEY) ? "later" : "open");
      })
      .catch(() => {
        if (!cancelled) setState("done");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const later = useCallback(() => {
    sessionStorage.setItem(LATER_KEY, "1");
    setState("later");
  }, []);

  if (state === "checking" || state === "done") return null;
  if (state === "later") {
    return (
      <button
        type="button"
        onClick={() => setState("open")}
        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl bg-gradient-to-r from-brand to-violet-600 px-4 py-3 text-left text-xs font-bold text-white"
      >
        <Rocket className="h-4 w-4" />
        <span className="flex-1">Finish setting up your restaurant to start taking orders.</span>
        <ArrowRight className="h-4 w-4" />
      </button>
    );
  }

  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  async function next() {
    setWarning(null);
    setBusy(true);
    try {
      const res = await getSetupStatusServerFn();
      if (res.ok) {
        const missing: Partial<Record<StepId, string | false>> = {
          hours: res.hours === 0 && "Save your operating hours before continuing.",
          areas: res.areas === 0 && "Add at least one dining area before continuing.",
          tables: res.tables === 0 && "Add at least one table before continuing.",
        };
        const problem = missing[step.id];
        if (problem) {
          setWarning(problem);
          return;
        }
      }
      if (!last) {
        setIndex(index + 1);
        return;
      }
      const done = await completeSetupServerFn();
      if (!done.ok) setWarning(done.error);
      else {
        // The dashboard reads tables, hours and menu afresh.
        window.location.reload();
      }
    } catch {
      setWarning("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const body = () => {
    switch (step.id) {
      case "profile":
        return <RestaurantProfilePanel />;
      case "hours":
        return <OperatingHours permission="operate" />;
      case "areas":
        return <DiningAreasSettings permission="operate" />;
      case "tables":
        return <TableManager permission="operate" />;
      case "rules":
        return <BookingRules permission="operate" />;
      case "branches":
        return <RestaurantBranchSettings permission="operate" onUpgrade={onUpgrade} />;
      case "qr":
        return <QrSheet role={role} />;
      case "menu":
        return <MenuBoard role={role} />;
      case "billing":
        return <BillingSetup />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-[64] flex bg-zinc-50"
      role="dialog"
      aria-label="Restaurant setup"
    >
      <aside className="hidden w-72 shrink-0 flex-col overflow-y-auto border-r border-zinc-200 bg-white p-5 md:flex">
        <h2 className="text-base font-bold text-zinc-900">Set up your restaurant</h2>
        <p className="mt-1 text-[11px] text-zinc-500">You only need to do this once.</p>
        <ol className="mt-5 space-y-1">
          {STEPS.map((item, i) => (
            <li key={item.id}>
              <button
                type="button"
                // Earlier steps can be revisited; later ones open in order.
                disabled={i > index}
                onClick={() => {
                  setWarning(null);
                  setIndex(i);
                }}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left",
                  i === index ? "bg-brand/10" : i < index ? "cursor-pointer" : "opacity-50",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                    i < index
                      ? "bg-emerald-500 text-white"
                      : i === index
                        ? "bg-brand text-white"
                        : "bg-zinc-100 text-zinc-500",
                  )}
                >
                  {i < index ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-zinc-800">{item.label}</span>
                  <span className="block text-[10px] text-zinc-500">{item.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-white px-5 py-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-brand">
              Step {index + 1} of {STEPS.length}
            </p>
            <h3 className="truncate text-sm font-bold text-zinc-900">{step.label}</h3>
          </div>
          <button
            type="button"
            onClick={later}
            className="flex cursor-pointer items-center gap-1 text-xs font-bold text-zinc-500"
          >
            Finish later <X className="h-4 w-4" />
          </button>
        </header>
        <div className="h-1 bg-zinc-100">
          <div
            className="h-full bg-brand transition-all duration-500"
            style={{ width: `${((index + 1) / STEPS.length) * 100}%` }}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div key={step.id} className="mx-auto max-w-5xl">
            {body()}
          </div>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 bg-white px-5 py-3">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => {
              setWarning(null);
              setIndex(index - 1);
            }}
            className="flex cursor-pointer items-center gap-1.5 rounded-full border border-zinc-200 px-4 py-2 text-xs font-bold text-zinc-600 disabled:cursor-default disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
          <p role="alert" className="flex-1 text-center text-xs font-semibold text-rose-600">
            {warning}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void next()}
            className="flex cursor-pointer items-center gap-1.5 rounded-full bg-zinc-950 px-5 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {last ? "Finish setup" : "Continue"} <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </footer>
      </div>
    </div>
  );
}
