// PublicReviewPage — the customer flow behind a review QR code.
//
// Steps: hub (when the business shows social links) → rate → describe →
// choose/edit → Google. Every rating gets the same flow and the same Google
// link; the rating only changes the tone of the AI suggestions. Nothing is
// posted for the customer: they copy their text and publish it themselves.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  Sparkles,
  Star,
} from "lucide-react";
import {
  getPublicReviewPageServerFn,
  publicReviewApproveServerFn,
  publicReviewEventServerFn,
  publicReviewFeedbackServerFn,
} from "../../lib/reviews";
import {
  LANGUAGE_LABELS,
  REVIEW_LANGUAGES,
  REVIEW_TEXT_MAX,
  REVIEW_TEXT_MIN,
  SOCIAL_PLATFORM_INFO,
  SPEECH_LANG,
  highlightChips,
  type PublicReviewEventType,
  type ReviewLanguage,
  type SocialLink,
} from "../../lib/reviews-model";
import { GoogleMark, SocialIcon } from "./SocialIcon";

type PageData = {
  name: string;
  category: string | null;
  description: string | null;
  logoUrl: string | null;
  defaultLanguage: ReviewLanguage;
  campaignName: string | null;
  googleConfigured: boolean;
  socialLinks: SocialLink[];
  services: string[];
  maxChars: number;
};

type Step = "hub" | "rate" | "describe" | "choose" | "google" | "done";

const VISITOR_KEY = "bmt_review_visitor";

function visitorId(): string {
  try {
    const saved = localStorage.getItem(VISITOR_KEY);
    if (saved && /^[a-f0-9]{32}$/.test(saved)) return saved;
  } catch {
    /* private mode */
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(VISITOR_KEY, id);
  } catch {
    /* private mode */
  }
  return id;
}

/** Copies text during the user's tap. Returns true when it worked. */
function copyNow(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).catch(() => {});
    return ok;
  } catch {
    return false;
  }
}

const RATING_WORDS = ["", "Very poor", "Poor", "Okay", "Good", "Excellent"];

export function PublicReviewPage({ token }: { token: string }) {
  const [data, setData] = useState<PageData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState<Step>("rate");
  const [visitor, setVisitor] = useState("");

  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [language, setLanguage] = useState<ReviewLanguage>("en");
  const [feedback, setFeedback] = useState("");
  const [chips, setChips] = useState<string[]>([]);

  const [drafts, setDrafts] = useState<string[]>([]);
  const [draftsKey, setDraftsKey] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const aiReq = useRef(0);

  const [finalText, setFinalText] = useState("");
  const [pickedDraft, setPickedDraft] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [transforming, setTransforming] = useState("");
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState("");
  const [googleUrl, setGoogleUrl] = useState("");
  const [copied, setCopied] = useState(false);

  // Load the page and record one page view per visit.
  useEffect(() => {
    const id = visitorId();
    setVisitor(id);
    getPublicReviewPageServerFn({ data: { token } })
      .then((res: PageData) => {
        setData(res);
        setLanguage(res.defaultLanguage);
        setStep(res.socialLinks.length > 0 ? "hub" : "rate");
        void publicReviewEventServerFn({
          data: { token, visitorId: id, eventType: "page_view" },
        }).catch(() => {});
      })
      .catch(() => setLoadError("This review link is not available."));
  }, [token]);

  const track = useCallback(
    (eventType: PublicReviewEventType, extra: Record<string, unknown> = {}) => {
      if (!visitor) return;
      void publicReviewEventServerFn({
        data: { token, visitorId: visitor, eventType, ...extra } as any,
      }).catch(() => {});
    },
    [token, visitor],
  );

  /** The words sent to the AI: the customer's own text plus the chips they tapped. */
  const customerWords = useMemo(
    () => [feedback.trim(), ...chips].filter(Boolean).join(". "),
    [feedback, chips],
  );
  const keyFor = (words: string) => `${rating}|${language}|${words}`;

  const loadDrafts = useCallback(
    async (words: string) => {
      if (!rating || !visitor) return;
      const key = `${rating}|${language}|${words}`;
      if (key === draftsKey && drafts.length) return;
      const req = ++aiReq.current;
      setAiLoading(true);
      setAiError("");
      try {
        const res = await publicReviewFeedbackServerFn({
          data: { token, mode: "generate", visitorId: visitor, rating, language, feedback: words },
        });
        if (req !== aiReq.current) return;
        setDrafts(res.drafts);
        setDraftsKey(key);
      } catch (e: any) {
        if (req !== aiReq.current) return;
        setDrafts([]);
        setAiError(
          e?.message ||
            "We could not prepare suggestions right now. You can write your review in your own words.",
        );
      } finally {
        if (req === aiReq.current) setAiLoading(false);
      }
    },
    [rating, language, visitor, token, draftsKey, drafts.length],
  );

  // Suggestions refresh when the rating, language or chips change (not on every keystroke).
  useEffect(() => {
    if (step !== "describe" || !rating) return;
    const t = setTimeout(() => void loadDrafts(customerWords), 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, rating, language, chips]);

  const chooseRating = (r: number) => {
    setRating(r);
    track("rating_selected", { rating: r, language });
    setStep("describe");
  };

  const continueToChoose = async () => {
    track("feedback_submitted", { rating, language });
    setStep("choose");
    if (keyFor(customerWords) !== draftsKey || drafts.length === 0) await loadDrafts(customerWords);
  };

  // Pre-fill the editor with the first suggestion once drafts arrive.
  useEffect(() => {
    if (step === "choose" && !finalText && drafts[0]) {
      setFinalText(drafts[0]);
      setPickedDraft(drafts[0]);
    }
  }, [step, drafts, finalText]);

  const transform = async (mode: "translate" | "shorten" | "expand") => {
    if (finalText.trim().length < REVIEW_TEXT_MIN) return;
    setTransforming(mode);
    setAiError("");
    try {
      const res = await publicReviewFeedbackServerFn({
        data: { token, mode, visitorId: visitor, language, rating, text: finalText.trim() },
      });
      if (res.drafts[0]) {
        setFinalText(res.drafts[0]);
        setPickedDraft(res.drafts[0]);
      }
    } catch (e: any) {
      setAiError(e?.message || "That did not work. You can edit the text yourself.");
    } finally {
      setTransforming("");
    }
  };

  const approve = async () => {
    setApproveError("");
    if (finalText.trim().length < REVIEW_TEXT_MIN) {
      setApproveError(`Write at least ${REVIEW_TEXT_MIN} characters.`);
      return;
    }
    if (!confirmed) {
      setApproveError("Please confirm this is your own honest review.");
      return;
    }
    // Copy during the tap: phones block clipboard writes after an await.
    const text = finalText.trim();
    const didCopy = copyNow(text);
    setApproving(true);
    try {
      const res = await publicReviewApproveServerFn({
        data: {
          token,
          visitorId: visitor,
          rating,
          language,
          feedback: customerWords,
          finalText: finalText.trim(),
          edited: finalText.trim() !== pickedDraft.trim(),
          confirmed: true,
        },
      });
      setGoogleUrl(res.googleUrl);
      // Record the events before leaving the page, then open the business's
      // Google review page in this tab (no pop-up blocker involved).
      await Promise.allSettled([
        didCopy
          ? publicReviewEventServerFn({
              data: { token, visitorId: visitor, eventType: "review_copied", rating, language },
            })
          : Promise.resolve(),
        publicReviewEventServerFn({
          data: { token, visitorId: visitor, eventType: "google_opened", rating, language },
        }),
      ]);
      setCopied(didCopy);
      setStep("google");
      window.location.assign(res.googleUrl);
    } catch (e: any) {
      setApproveError(e?.message || "Could not continue. Please try again.");
    } finally {
      setApproving(false);
    }
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(finalText.trim());
    } catch {
      const ta = document.createElement("textarea");
      ta.value = finalText.trim();
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    track("review_copied", { rating, language });
    setTimeout(() => setCopied(false), 2500);
  };

  const openGoogle = () => {
    track("google_opened", { rating, language });
    window.open(googleUrl, "_blank", "noopener,noreferrer");
  };

  if (loadError) {
    return (
      <Shell>
        <div className="py-16 text-center">
          <p className="text-sm font-semibold text-zinc-800">{loadError}</p>
          <p className="mt-1 text-xs text-zinc-500">Please ask the business for a new link.</p>
        </div>
      </Shell>
    );
  }
  if (!data) {
    return (
      <Shell>
        <div className="flex justify-center py-24">
          <Loader2 className="h-6 w-6 animate-spin text-zinc-400" />
        </div>
      </Shell>
    );
  }

  const header = (
    <div className="flex flex-col items-center text-center">
      {data.logoUrl ? (
        <img
          src={data.logoUrl}
          alt=""
          className="h-16 w-16 rounded-2xl border border-zinc-200 bg-white object-contain p-1"
        />
      ) : (
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-zinc-900 text-xl font-bold text-white">
          {data.name.slice(0, 1).toUpperCase()}
        </div>
      )}
      <h1 className="mt-3 text-lg font-bold text-zinc-900">{data.name}</h1>
      {data.category && <p className="text-xs text-zinc-500">{data.category}</p>}
    </div>
  );

  return (
    <Shell>
      {header}

      {step === "hub" && (
        <div className="mt-6 space-y-2.5">
          <button
            type="button"
            onClick={() => setStep("rate")}
            className="flex w-full items-center gap-3 rounded-2xl border-2 border-zinc-900 bg-white p-3 text-left"
          >
            <GoogleMark size={44} />
            <span className="flex-1">
              <span className="block text-sm font-bold text-zinc-900">Review us on Google</span>
              <span className="block text-xs text-zinc-500">Share your experience in a minute</span>
            </span>
            <ChevronRight className="h-5 w-5 text-zinc-400" />
          </button>
          {data.socialLinks.map((link) => (
            <a
              key={link.platform}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => track("social_opened", { platform: link.platform })}
              className="flex w-full items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-3"
            >
              <SocialIcon platform={link.platform} size={44} />
              <span className="flex-1 text-sm font-semibold text-zinc-800">
                {SOCIAL_PLATFORM_INFO[link.platform].cta}
              </span>
              <ExternalLink className="h-4 w-4 text-zinc-400" />
            </a>
          ))}
        </div>
      )}

      {step === "rate" && (
        <div className="mt-8 text-center">
          {data.socialLinks.length > 0 && <BackLink onClick={() => setStep("hub")} />}
          <h2 className="text-base font-bold text-zinc-900">How was your experience?</h2>
          <p className="mt-1 text-xs text-zinc-500">Tap a star to rate</p>
          <div
            role="radiogroup"
            aria-label="Your rating"
            className="mt-6 flex justify-center gap-2"
            onMouseLeave={() => setHover(0)}
          >
            {[1, 2, 3, 4, 5].map((n) => {
              const lit = n <= (hover || rating);
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} star${n > 1 ? "s" : ""}`}
                  onMouseEnter={() => setHover(n)}
                  onClick={() => chooseRating(n)}
                  className="rounded-xl p-1 transition-transform active:scale-90"
                >
                  <Star
                    className={`h-11 w-11 ${lit ? "fill-amber-400 text-amber-400" : "text-zinc-300"}`}
                  />
                </button>
              );
            })}
          </div>
          <p className="mt-3 h-4 text-xs font-semibold text-zinc-600">
            {RATING_WORDS[hover || rating]}
          </p>
        </div>
      )}

      {step === "describe" && (
        <DescribeStep
          rating={rating}
          language={language}
          setLanguage={setLanguage}
          feedback={feedback}
          setFeedback={setFeedback}
          chips={chips}
          setChips={setChips}
          services={data.services}
          drafts={drafts}
          aiLoading={aiLoading}
          aiError={aiError}
          onBack={() => setStep("rate")}
          onRefresh={() => void loadDrafts(customerWords)}
          onPickDraft={(d) => {
            setFinalText(d);
            setPickedDraft(d);
            track("feedback_submitted", { rating, language });
            setStep("choose");
          }}
          onContinue={() => void continueToChoose()}
        />
      )}

      {step === "choose" && (
        <div className="mt-6 space-y-4">
          <BackLink onClick={() => setStep("describe")} />
          <h2 className="text-base font-bold text-zinc-900">Your review</h2>
          {aiLoading && (
            <p className="flex items-center gap-2 text-xs text-zinc-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Preparing suggestions…
            </p>
          )}
          {drafts.length > 1 && (
            <div className="space-y-2">
              {drafts.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setFinalText(d);
                    setPickedDraft(d);
                  }}
                  className={`w-full rounded-2xl border p-3 text-left text-sm ${
                    pickedDraft === d ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 bg-white"
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          )}
          {aiError && <p className="text-xs font-medium text-amber-700">{aiError}</p>}
          <div>
            <label
              htmlFor="review-final"
              className="mb-1.5 block text-xs font-semibold text-zinc-700"
            >
              Edit it as you like
            </label>
            <textarea
              id="review-final"
              value={finalText}
              onChange={(e) => setFinalText(e.target.value.slice(0, REVIEW_TEXT_MAX))}
              rows={5}
              placeholder="Write your review in your own words"
              className="w-full rounded-2xl border border-zinc-200 bg-white p-3 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />
            <p className="mt-1 text-right text-[11px] text-zinc-400">
              {finalText.length}/{REVIEW_TEXT_MAX}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(["shorten", "expand", "translate"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={!!transforming || finalText.trim().length < REVIEW_TEXT_MIN}
                onClick={() => void transform(mode)}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700 disabled:opacity-50"
              >
                {transforming === mode ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {mode === "shorten"
                  ? "Shorter"
                  : mode === "expand"
                    ? "Longer"
                    : `In ${LANGUAGE_LABELS[language].split(" (")[0]}`}
              </button>
            ))}
          </div>
          <label className="flex items-start gap-2.5 rounded-2xl border border-zinc-200 bg-white p-3">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-zinc-300"
            />
            <span className="text-xs text-zinc-700">
              This is my own honest review of my experience.
            </span>
          </label>
          {approveError && (
            <p role="alert" className="text-xs font-medium text-red-600">
              {approveError}
            </p>
          )}
          <button
            type="button"
            onClick={() => void approve()}
            disabled={approving}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 py-3 text-sm font-semibold text-white disabled:opacity-60"
          >
            {approving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Check className="h-4 w-4" />
            )}
            Approve, copy and open Google
          </button>
          <p className="text-center text-[11px] text-zinc-500">
            Your review is copied. On Google, choose your stars, paste it and tap Post.
          </p>
          {!data.googleConfigured && (
            <p className="text-center text-[11px] text-zinc-500">
              This business has not finished setting up its Google review link yet.
            </p>
          )}
        </div>
      )}

      {step === "google" && (
        <div className="mt-6 space-y-4">
          <BackLink onClick={() => setStep("choose")} />
          <h2 className="text-base font-bold text-zinc-900">Opening Google…</h2>
          <p className="text-xs text-zinc-600">
            {copied ? "Your review is copied. " : ""}If Google did not open, use the buttons below.
          </p>
          <div className="rounded-2xl border border-zinc-200 bg-white p-3 text-sm text-zinc-800">
            {finalText}
          </div>
          <button
            type="button"
            onClick={() => void copyText()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl border border-zinc-900 bg-white py-3 text-sm font-semibold text-zinc-900"
          >
            {copied ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
            {copied ? "Copied" : "Copy my review"}
          </button>
          <button
            type="button"
            onClick={openGoogle}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 py-3 text-sm font-semibold text-white"
          >
            <ExternalLink className="h-4 w-4" /> Open Google review page
          </button>
          <button
            type="button"
            onClick={() => {
              track("customer_reported_done", { rating, language });
              setStep("done");
            }}
            className="w-full py-2 text-xs font-semibold text-zinc-500 underline-offset-2 hover:underline"
          >
            I posted it
          </button>
        </div>
      )}

      {step === "done" && (
        <div className="mt-10 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
          <h2 className="mt-3 text-base font-bold text-zinc-900">Thank you!</h2>
          <p className="mt-1 text-xs text-zinc-500">Your feedback helps {data.name}.</p>
          {data.socialLinks.length > 0 && (
            <button
              type="button"
              onClick={() => setStep("hub")}
              className="mt-5 text-xs font-semibold text-zinc-700 underline underline-offset-2"
            >
              Follow us on social media
            </button>
          )}
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-zinc-50 px-4 py-8">
      <div className="mx-auto w-full max-w-md">{children}</div>
      <p className="mt-10 text-center text-[11px] text-zinc-400">
        Powered by{" "}
        <a
          href="https://bookmytime.tech"
          target="_blank"
          rel="noopener noreferrer"
          className="text-zinc-500"
        >
          bookmytime.tech
        </a>
      </p>
    </div>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-zinc-500 hover:text-zinc-800"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> Back
    </button>
  );
}

function DescribeStep(props: {
  rating: number;
  language: ReviewLanguage;
  setLanguage: (l: ReviewLanguage) => void;
  feedback: string;
  setFeedback: (v: string) => void;
  chips: string[];
  setChips: (v: string[]) => void;
  services: string[];
  drafts: string[];
  aiLoading: boolean;
  aiError: string;
  onBack: () => void;
  onRefresh: () => void;
  onPickDraft: (d: string) => void;
  onContinue: () => void;
}) {
  const [listening, setListening] = useState(false);
  const recognition = useRef<any>(null);
  const speechSupported =
    typeof window !== "undefined" &&
    !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const toggleMic = () => {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.lang = SPEECH_LANG[props.language];
    rec.interimResults = false;
    rec.onresult = (e: any) => {
      const said = Array.from(e.results)
        .map((r: any) => r[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (said) props.setFeedback(`${props.feedback} ${said}`.trim().slice(0, 1500));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognition.current = rec;
    setListening(true);
    rec.start();
  };

  const toggleChip = (c: string) =>
    props.setChips(
      props.chips.includes(c) ? props.chips.filter((x) => x !== c) : [...props.chips, c],
    );

  const serviceChips = props.services.map((s) => `Service I used: ${s}`);
  const moodChips = highlightChips(props.rating);

  return (
    <div className="mt-6 space-y-4">
      <BackLink onClick={props.onBack} />
      <div className="flex items-center justify-between gap-3">
        <div className="flex">
          {[1, 2, 3, 4, 5].map((n) => (
            <Star
              key={n}
              className={`h-5 w-5 ${n <= props.rating ? "fill-amber-400 text-amber-400" : "text-zinc-300"}`}
            />
          ))}
        </div>
        <select
          aria-label="Review language"
          value={props.language}
          onChange={(e) => props.setLanguage(e.target.value as ReviewLanguage)}
          className="rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-700"
        >
          {REVIEW_LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_LABELS[l]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label
          htmlFor="review-feedback"
          className="mb-1.5 block text-xs font-semibold text-zinc-700"
        >
          Tell us about your visit (optional)
        </label>
        <div className="relative">
          <textarea
            id="review-feedback"
            value={props.feedback}
            onChange={(e) => props.setFeedback(e.target.value.slice(0, 1500))}
            rows={4}
            placeholder="What went well, or what could be better?"
            className="w-full rounded-2xl border border-zinc-200 bg-white p-3 pr-12 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
          {speechSupported && (
            <button
              type="button"
              onClick={toggleMic}
              aria-label={listening ? "Stop voice input" : "Speak your review"}
              className={`absolute bottom-3 right-3 rounded-full p-2 ${
                listening ? "bg-red-600 text-white" : "bg-zinc-100 text-zinc-600"
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {[...serviceChips, ...moodChips].map((c) => {
          const on = props.chips.includes(c);
          return (
            <button
              key={c}
              type="button"
              aria-pressed={on}
              onClick={() => toggleChip(c)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                on
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-700"
              }`}
            >
              {c}
            </button>
          );
        })}
      </div>

      <div className="rounded-2xl border border-zinc-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700">
            <Sparkles className="h-3.5 w-3.5 text-violet-600" /> Suggestions in your words
          </p>
          <button
            type="button"
            onClick={props.onRefresh}
            disabled={props.aiLoading}
            aria-label="Refresh suggestions"
            className="rounded-full p-1 text-zinc-400 hover:text-zinc-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${props.aiLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
        {props.aiLoading && props.drafts.length === 0 ? (
          <p className="flex items-center gap-2 py-2 text-xs text-zinc-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Preparing suggestions…
          </p>
        ) : props.aiError && props.drafts.length === 0 ? (
          <p className="py-1 text-xs text-amber-700">{props.aiError}</p>
        ) : (
          <div className="space-y-2">
            {props.drafts.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => props.onPickDraft(d)}
                className="w-full rounded-xl bg-zinc-50 p-2.5 text-left text-xs text-zinc-700 hover:bg-zinc-100"
              >
                {d}
              </button>
            ))}
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={props.onContinue}
        className="w-full rounded-2xl bg-zinc-900 py-3 text-sm font-semibold text-white"
      >
        Continue
      </button>
    </div>
  );
}
