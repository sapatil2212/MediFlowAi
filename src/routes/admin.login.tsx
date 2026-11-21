import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { motion } from "motion/react";
import {
  Lock,
  Loader2,
  ArrowLeft,
  ShieldAlert,
  Mail,
  Shield,
  Eye,
  EyeOff,
  KeyRound,
} from "lucide-react";
import bmtLogo from "../assets/bmt-logo.png";
import { toast } from "sonner";
import { loginSuperAdminServerFn, getAdminConfigServerFn } from "../lib/admin";

export const Route = createFileRoute("/admin/login")({
  head: () => ({
    meta: [
      { title: "SaaS Owner Control Center — BookMyTime" },
      {
        name: "description",
        content: "Administrative login portal for BookMyTime platform owners.",
      },
    ],
  }),
  component: AdminLoginPage,
});

function AdminLoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [securityKey, setSecurityKey] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showSecurityKey, setShowSecurityKey] = useState(false);

  const [config, setConfig] = useState({
    adminEmail: "admin@bookmytime.ai",
    hasSecurityKey: false,
  });
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadConfig() {
      try {
        const res = await getAdminConfigServerFn();
        if (res) {
          setConfig(res);
        }
      } catch (err) {
        console.error("Failed to load admin login config:", err);
      } finally {
        setLoadingConfig(false);
      }
    }
    loadConfig();
  }, []);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    if (config.hasSecurityKey && !securityKey.trim()) {
      setError("Enter the console security key.");
      return;
    }
    setLoading(true);
    try {
      const result = await loginSuperAdminServerFn({
        data: {
          email,
          password,
          securityKey: config.hasSecurityKey ? securityKey : undefined,
        },
      });
      if (result.success) {
        if (typeof window !== "undefined") {
          localStorage.removeItem("bmt_admin_active_tab");
          localStorage.removeItem("bmt_active_tab");
        }
        toast.success(`Welcome, ${result.admin.name}! Redirecting to control console...`);
        setTimeout(() => {
          window.location.href = "/admin/dashboard";
        }, 1200);
      }
    } catch (err: any) {
      const message = err?.message || "Invalid administrative credentials";
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    "w-full rounded-xl border border-zinc-200 bg-white pl-10 pr-10 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 transition-colors disabled:bg-zinc-50 disabled:text-zinc-500";
  const labelClass = "block text-xs font-semibold text-zinc-700 mb-1.5";

  return (
    <div className="relative flex min-h-screen flex-col bg-zinc-50 font-sans">
      {/* Top bar */}
      <div className="flex items-center justify-between px-5 py-5 sm:px-8">
        <Link
          to="/"
          className="group inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 transition-colors"
        >
          <ArrowLeft className="size-3.5 transition-transform group-hover:-translate-x-0.5" />
          Back to home
        </Link>
      </div>

      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className="w-full max-w-[400px]"
        >
          <div className="rounded-3xl border border-zinc-200 bg-white px-7 py-8 sm:px-9 sm:py-10">
            {/* Header: BookMyTime logo instead of a lock icon */}
            <div className="mb-8 flex flex-col items-center text-center">
              <img
                src={bmtLogo}
                alt="BookMyTime"
                width={160}
                height={80}
                className="h-20 w-auto object-contain"
                draggable={false}
              />
              <h1 className="mt-3 text-lg font-bold tracking-tight text-zinc-900">
                Super Admin sign in
              </h1>
              <p className="mt-1 text-xs text-zinc-500">
                Sign in to manage the BookMyTime platform.
              </p>
            </div>

            <form className="space-y-4" onSubmit={handleLoginSubmit} noValidate>
              <div>
                <label htmlFor="admin-email" className={labelClass}>
                  Email
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
                  <input
                    id="admin-email"
                    type="email"
                    autoComplete="username"
                    autoFocus
                    placeholder="admin@bookmytime.ai"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setError("");
                    }}
                    className={inputClass}
                    required
                    disabled={loading}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="admin-password" className={labelClass}>
                  Password
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
                  <input
                    id="admin-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                    className={inputClass}
                    required
                    disabled={loading}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-zinc-400 hover:text-zinc-700 transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>

              {!loadingConfig && config.hasSecurityKey && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                >
                  <label htmlFor="admin-security-key" className={labelClass}>
                    Security key
                  </label>
                  <div className="relative">
                    <Shield className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
                    <input
                      id="admin-security-key"
                      type={showSecurityKey ? "text" : "password"}
                      autoComplete="one-time-code"
                      placeholder="Enter the console security key"
                      value={securityKey}
                      onChange={(e) => {
                        setSecurityKey(e.target.value);
                        setError("");
                      }}
                      className={inputClass}
                      required
                      disabled={loading}
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecurityKey(!showSecurityKey)}
                      aria-label={showSecurityKey ? "Hide security key" : "Show security key"}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-zinc-400 hover:text-zinc-700 transition-colors cursor-pointer"
                    >
                      {showSecurityKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </motion.div>
              )}

              {error && (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-700"
                >
                  <ShieldAlert className="mt-px size-4 shrink-0" />
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 py-2.5 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Signing in...
                  </>
                ) : (
                  "Sign in"
                )}
              </button>
            </form>
          </div>

          <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[11px] text-zinc-400">
            <Lock className="size-3" /> Restricted area for BookMyTime administrators.
          </p>
        </motion.div>
      </div>
    </div>
  );
}
