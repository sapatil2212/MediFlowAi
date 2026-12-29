// Polling, the clock and the alert chime shared by the service-floor screens.

import { useEffect, useState } from "react";

const SOUND_KEY = "bmt_floor_sound";

export function soundOn() {
  return typeof window !== "undefined" && localStorage.getItem(SOUND_KEY) !== "off";
}

export function setSound(on: boolean) {
  localStorage.setItem(SOUND_KEY, on ? "on" : "off");
}

let audioReady = false;
export function chime() {
  if (!soundOn() || !audioReady) return;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  const ctx = new Ctx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = 880;
  gain.gain.value = 0.04;
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.12);
  osc.onended = () => void ctx.close();
}

/** Browsers only play sound after the person has touched the page. */
export function armSound() {
  audioReady = true;
}

export function useFloorPoll(load: () => void | Promise<void>, ms: number) {
  useEffect(() => {
    let stopped = false;
    const run = () => {
      if (!stopped && document.visibilityState === "visible") void load();
    };
    run();
    const timer = window.setInterval(run, ms);
    document.addEventListener("visibilitychange", run);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [load, ms]);
}

export function useNow(ms = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(timer);
  }, [ms]);
  return now;
}

export function slugify(name: string) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "restaurant"
  );
}
