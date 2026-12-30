import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, Menu, X } from "lucide-react";
import bmtLogo from "@/assets/bmt-logo.png";

const links = [
  { to: "/", label: "Home" },
  { to: "/about", label: "About" },
  { to: "/pricing", label: "Pricing" },
  { to: "/contact", label: "Contact" },
] as const;

const trialStyle = { background: "linear-gradient(135deg, #0059C6, #0D83FF)" };

const loginButtonClass =
  "inline-flex items-center justify-center rounded-lg border border-zinc-200 bg-white text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-900";

const trialButtonClass =
  "group relative inline-flex items-center justify-center gap-1.5 overflow-hidden rounded-lg font-semibold text-white transition-transform hover:scale-[1.02]";

export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const onHome = path === "/";

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => setOpen(false), [path]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const solid = scrolled || open;

  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setOpen(false)}
          className="fixed inset-x-0 bottom-0 top-20 z-40 bg-white/25 backdrop-blur-lg md:hidden"
        />
      )}
      <div className={`z-50 ${onHome ? "fixed inset-x-0 top-0" : "sticky top-0"}`}>
        <nav
          className={`transition-colors duration-300 ${
            solid
              ? "border-b border-zinc-200/80 bg-white shadow-sm"
              : onHome
                ? "border-transparent bg-transparent"
                : "border-b border-zinc-950/5 bg-transparent"
          }`}
        >
          <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6">
            <div className="flex flex-1 justify-start">
              <Link to="/" className="group flex items-center gap-2">
                <img src={bmtLogo} alt="BMT Logo" className="h-16 w-auto object-contain" />
              </Link>
            </div>

            <div className="hidden md:flex flex-initial items-center justify-center gap-1">
              {links.map((l) => (
                <Link
                  key={l.to}
                  to={l.to}
                  activeProps={{ className: "text-brand bg-brand/5" }}
                  inactiveProps={{
                    className: "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-950/[0.03]",
                  }}
                  className="rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
                >
                  {l.label}
                </Link>
              ))}
            </div>

            <div className="flex flex-1 items-center justify-end gap-2">
              <Link
                to="/login"
                className={`hidden h-10 whitespace-nowrap px-4 sm:inline-flex ${loginButtonClass}`}
              >
                Login
              </Link>
              <Link
                to="/signup"
                className={`${trialButtonClass} h-8 whitespace-nowrap px-2.5 text-xs sm:h-10 sm:px-4 sm:text-sm`}
                style={trialStyle}
              >
                <span className="relative z-10 flex items-center gap-1 sm:gap-1.5">
                  7 Days Free Trial
                  <ArrowRight className="size-3 sm:size-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
                <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
              </Link>
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-label={open ? "Close menu" : "Open menu"}
                className="ml-1 flex size-9 items-center justify-center rounded-md ring-1 ring-zinc-950/10 md:hidden"
              >
                {open ? <X className="size-4" /> : <Menu className="size-4" />}
              </button>
            </div>
          </div>
          {open && (
            <div className="border-t border-zinc-200/80 bg-white px-4 py-4 shadow-lg md:hidden">
              <div className="flex flex-col gap-1">
                {links.map((l) => (
                  <Link
                    key={l.to}
                    to={l.to}
                    activeProps={{ className: "text-brand bg-brand/5" }}
                    inactiveProps={{ className: "text-zinc-700 hover:bg-zinc-50" }}
                    className="rounded-lg px-3 py-2.5 text-sm font-medium transition-colors"
                  >
                    {l.label}
                  </Link>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-2 border-t border-zinc-100 pt-3">
                <Link to="/login" className={`${loginButtonClass} h-10 min-w-[5.5rem] flex-1 px-3`}>
                  Login
                </Link>
                <Link
                  to="/signup"
                  className={`${trialButtonClass} h-10 min-w-0 flex-[1.45] whitespace-nowrap px-2.5 text-[13px]`}
                  style={trialStyle}
                >
                  <span className="relative z-10 flex items-center gap-1">
                    7 Days Free Trial
                    <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                  <span className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
                </Link>
              </div>
            </div>
          )}
        </nav>
      </div>
    </>
  );
}
