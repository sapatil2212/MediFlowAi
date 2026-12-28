import { useEffect, useRef, useState } from "react";
import { getPublicQueueFn, getWaitingRoomFn } from "@/lib/live-queue.functions";
import { formatHHMM, type QueueBoard } from "@/lib/live-queue";

type Payload = Awaited<ReturnType<typeof getPublicQueueFn>>;

function clockLabel(timezone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(now);
}

function chime() {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  [880, 1174].forEach((freq, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const start = ctx.currentTime + index * 0.18;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
    osc.start(start);
    osc.stop(start + 0.3);
  });
}

function isFemaleVoice(voice: SpeechSynthesisVoice): boolean {
  return (
    /female|woman|\bzira\b|samantha|heera|swara|neerja|kalpana|aarti|lekha/i.test(voice.name) &&
    !/\bmale\b|david|ravi|hemant|madhur/i.test(voice.name)
  );
}

function voiceFor(
  voices: SpeechSynthesisVoice[],
  prefixes: string[],
): SpeechSynthesisVoice | undefined {
  const pool = voices.filter((voice) => {
    const lang = voice.lang.toLowerCase().replace("_", "-");
    return prefixes.some(
      (prefix) => lang === prefix || lang.startsWith(`${prefix}-`) || lang.startsWith(prefix),
    );
  });
  return (
    pool.find(isFemaleVoice) ??
    pool.find((voice) => !/\bmale\b|david|ravi|hemant|madhur/i.test(voice.name)) ??
    pool[0]
  );
}

/** English, then Marathi, then Hindi. A female voice is used when the device has one. */
let speechGeneration = 0;

function speakNextToken(token: number, hooks?: { onBlocked?: () => void; onStarted?: () => void }) {
  const synth = window.speechSynthesis;
  if (!synth) {
    chime();
    return;
  }
  const generation = ++speechGeneration;
  const lines = [
    { lang: "en-IN", text: `Next token ${token}`, prefixes: ["en-in", "en-gb", "en-us", "en"] },
    { lang: "mr-IN", text: `पुढील टोकन ${token}`, prefixes: ["mr"] },
    { lang: "hi-IN", text: `अगला टोकन ${token}`, prefixes: ["hi"] },
  ];
  let started = false;
  let reportedStart = false;
  const run = (voices: SpeechSynthesisVoice[]) => {
    if (started || generation !== speechGeneration) return;
    started = true;
    synth.cancel();
    let index = 0;
    const speak = () => {
      if (generation !== speechGeneration) return;
      const line = lines[index];
      if (!line) return;
      const utterance = new SpeechSynthesisUtterance(line.text);
      utterance.lang = line.lang;
      utterance.rate = 0.92;
      utterance.pitch = 1.05;
      const voice =
        voiceFor(voices, line.prefixes) ??
        (line.lang === "mr-IN" ? voiceFor(voices, ["hi"]) : undefined);
      if (voice) utterance.voice = voice;
      const advance = () => {
        if (generation !== speechGeneration) return;
        index += 1;
        speak();
      };
      utterance.onstart = () => {
        if (reportedStart) return;
        reportedStart = true;
        hooks?.onStarted?.();
      };
      utterance.onend = advance;
      utterance.onerror = (event) => {
        if (!reportedStart && event.error === "not-allowed") hooks?.onBlocked?.();
        advance();
      };
      synth.resume();
      synth.speak(utterance);
    };
    speak();
  };
  const ready = synth.getVoices();
  if (ready.length > 0) {
    run(ready);
    return;
  }
  const onVoices = () => {
    synth.removeEventListener("voiceschanged", onVoices);
    run(synth.getVoices());
  };
  synth.addEventListener("voiceschanged", onVoices);
  window.setTimeout(() => {
    synth.removeEventListener("voiceschanged", onVoices);
    run(synth.getVoices());
  }, 700);
}

function stopAnnouncements() {
  speechGeneration += 1;
  window.speechSynthesis?.cancel();
}

function tileClass(kind: string): string {
  switch (kind) {
    case "serving":
      return "bg-emerald-400 text-zinc-950";
    case "waiting":
      return "bg-white text-zinc-950";
    case "done":
      return "bg-zinc-700 text-zinc-300";
    case "no_show":
      return "bg-amber-500 text-zinc-950";
    case "past":
      return "bg-zinc-800 text-zinc-500";
    default:
      return "border border-zinc-800 bg-zinc-900 text-zinc-600";
  }
}

function servingSignature(payload: Payload): string {
  return payload.doctors
    .map(
      (doctor) =>
        `${doctor.doctorId}:${doctor.board.serving[0]?.time ?? ""}:${doctor.board.serving[0]?.token ?? ""}`,
    )
    .join("|");
}

export function PublicQueueScreen({
  queueKey,
  slug,
  doctorId,
  locationId,
}: {
  queueKey?: string;
  slug?: string;
  doctorId?: string;
  locationId?: string;
}) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [cursor, setCursor] = useState(true);
  const [announce, setAnnounce] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const seq = useRef(0);
  const previous = useRef("");
  const payloadRef = useRef<Payload | null>(null);
  const pendingToken = useRef<number | null>(null);
  const soundEnabled = useRef(true);

  useEffect(() => {
    payloadRef.current = payload;
  }, [payload]);

  useEffect(() => {
    const unlock = () => {
      window.speechSynthesis?.resume();
      const token = pendingToken.current;
      if (token == null || !soundEnabled.current) return;
      pendingToken.current = null;
      speakNextToken(token, {
        onStarted: () => {
          pendingToken.current = null;
        },
        onBlocked: () => {
          pendingToken.current = token;
        },
      });
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    let timer = 0;
    const hide = () => {
      setCursor(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setCursor(false), 4000);
    };
    hide();
    window.addEventListener("mousemove", hide);
    return () => {
      window.removeEventListener("mousemove", hide);
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    let stop = false;
    const pull = async () => {
      const ticket = ++seq.current;
      try {
        const next = slug
          ? await getWaitingRoomFn({
              data: { slug, doctorId: doctorId || null, locationId: locationId || null },
            })
          : await getPublicQueueFn({
              data: {
                key: queueKey || "",
                doctorId: doctorId || null,
                locationId: locationId || null,
              },
            });
        if (stop || ticket !== seq.current) return;
        soundEnabled.current = next.soundEnabled !== false;
        if (!soundEnabled.current) {
          pendingToken.current = null;
          stopAnnouncements();
        }
        const signature = servingSignature(next);
        if (previous.current && signature !== previous.current) {
          const parts = previous.current.split("|");
          const changed = next.doctors.find((doctor, index) => {
            const current = `${doctor.doctorId}:${doctor.board.serving[0]?.time ?? ""}:${doctor.board.serving[0]?.token ?? ""}`;
            return parts[index] && parts[index] !== current && doctor.board.serving[0];
          });
          if (changed?.board.serving[0]) {
            const patient = changed.board.serving[0].appointment?.name;
            setAnnounce(
              `Token ${changed.board.serving[0].token}${patient ? ` · ${patient}` : ""} · ${changed.doctorName}`,
            );
            if (soundEnabled.current) {
              const token = changed.board.serving[0].token;
              speakNextToken(token, {
                onStarted: () => {
                  pendingToken.current = null;
                },
                onBlocked: () => {
                  pendingToken.current = token;
                },
              });
            }
            window.setTimeout(() => setAnnounce(null), 14000);
          }
        }
        previous.current = signature;
        setPayload(next);
        setError("");
      } catch (err) {
        if (stop || ticket !== seq.current) return;
        if (!payloadRef.current) {
          setError(
            err instanceof Error ? err.message : "This screen link is invalid or was reset.",
          );
        }
      }
    };

    void pull();
    const poll = window.setInterval(() => void pull(), 3000);
    let socket: EventSource | null = null;
    const arm = window.setInterval(() => {
      const room = payloadRef.current?.room;
      if (!room || socket) return;
      socket = new EventSource(`/api/public/queue/events?room=${encodeURIComponent(room)}`);
      socket.onopen = () => setLive(true);
      socket.onerror = () => setLive(false);
      socket.addEventListener("queue:changed", () => {
        window.setTimeout(() => void pull(), 200);
      });
    }, 500);

    return () => {
      stop = true;
      socket?.close();
      window.clearInterval(poll);
      window.clearInterval(arm);
    };
  }, [queueKey, slug, doctorId, locationId]);

  if (error && !payload) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-6 text-center text-white">
        <div>
          <h1 className="text-3xl font-black">Link not available</h1>
          <p className="mt-2 text-zinc-400">{error}</p>
        </div>
      </div>
    );
  }
  if (!payload) return <div className="min-h-screen bg-zinc-950" />;

  return (
    <div className={`min-h-screen bg-zinc-950 text-white ${cursor ? "" : "cursor-none"}`}>
      <header className="flex items-center justify-between px-8 py-6">
        <div>
          <p className="text-sm uppercase tracking-[0.25em] text-zinc-500">{payload.clinicName}</p>
          <p className="text-lg text-zinc-300">{payload.date}</p>
        </div>
        <div className="text-right">
          <p className="text-4xl font-black tabular-nums">{clockLabel(payload.timezone, now)}</p>
          <p className="text-xs text-zinc-500">{live ? "Live" : "Checking"}</p>
          <div className="mt-2 flex justify-end gap-2 text-xs">
            <button
              type="button"
              className="rounded-full border border-zinc-700 px-3 py-1"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else void document.documentElement.requestFullscreen();
              }}
            >
              Fullscreen
            </button>
          </div>
        </div>
      </header>
      <main className="flex gap-4 overflow-x-auto px-6 pb-8">
        {payload.doctors.map((doctor) => (
          <DoctorColumn
            key={doctor.doctorId}
            name={doctor.doctorName}
            designation={doctor.designation}
            board={doctor.board}
          />
        ))}
        {payload.doctors.length === 0 && (
          <p className="px-4 text-zinc-500">No queue to show today.</p>
        )}
      </main>
      {announce && (
        <div className="fixed inset-x-0 top-24 flex justify-center">
          <div className="rounded-3xl bg-white px-10 py-6 text-4xl font-black text-zinc-950 shadow-2xl">
            {announce}
          </div>
        </div>
      )}
    </div>
  );
}

function DoctorColumn({
  name,
  designation,
  board,
}: {
  name: string;
  designation: string | null;
  board: QueueBoard;
}) {
  const serving = board.serving[0];
  return (
    <section className="flex min-w-[20rem] flex-1 flex-col gap-4 rounded-3xl bg-zinc-900/80 p-5">
      <header>
        <p className="text-sm uppercase tracking-[0.2em] text-zinc-400">
          {designation || "Doctor"}
        </p>
        <h2 className="text-2xl font-bold">{name}</h2>
      </header>
      <div>
        <p className="text-xs uppercase tracking-widest text-zinc-500">Now serving</p>
        <p className="text-8xl font-black leading-none">{serving ? serving.token : "—"}</p>
        <p className="mt-2 text-3xl font-semibold text-white">
          {serving?.appointment?.name || "—"}
        </p>
      </div>
      <div>
        <p className="text-xs uppercase tracking-widest text-zinc-500">Up next</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {board.line.slice(0, 6).map((cell) => (
            <div
              key={`${cell.token}-${cell.time}`}
              className="min-w-[7.5rem] rounded-2xl bg-zinc-800 px-3 py-2"
            >
              <div className="text-3xl font-black leading-none">{cell.token}</div>
              <div className="mt-1 truncate text-sm font-semibold text-zinc-100">
                {cell.appointment?.name || "—"}
              </div>
            </div>
          ))}
          {board.line.length === 0 && <span className="text-zinc-500">No one waiting</span>}
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {board.cells.map((cell) => {
          const kind = cell.state === "vacant" ? (cell.past ? "past" : "vacant") : cell.state;
          return (
            <div
              key={`${cell.token}-${cell.time}`}
              className={`rounded-xl px-2 py-2 text-center ${tileClass(kind)}`}
            >
              <div className="text-xl font-black">{cell.token}</div>
              {cell.appointment?.name ? (
                <div className="truncate text-[11px] font-semibold">{cell.appointment.name}</div>
              ) : null}
              <div className="text-[10px]">{formatHHMM(cell.minutes)}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
