// Brand logos for the social-links page. Glyphs come from Simple Icons (CC0)
// and are bundled with the app, so the public page makes no third-party
// requests. LinkedIn (not in Simple Icons) and Website use Lucide line icons.
import {
  siFacebook,
  siInstagram,
  siPinterest,
  siSnapchat,
  siTelegram,
  siThreads,
  siTiktok,
  siWhatsapp,
  siX,
  siYoutube,
} from "simple-icons";
import { Globe, Linkedin } from "lucide-react";
import { SOCIAL_PLATFORM_INFO, type SocialPlatform } from "../../lib/reviews-model";

const PATHS: Partial<Record<SocialPlatform, string>> = {
  instagram: siInstagram.path,
  facebook: siFacebook.path,
  youtube: siYoutube.path,
  x: siX.path,
  whatsapp: siWhatsapp.path,
  threads: siThreads.path,
  telegram: siTelegram.path,
  pinterest: siPinterest.path,
  snapchat: siSnapchat.path,
  tiktok: siTiktok.path,
};

/** The platform's logo on its brand-coloured tile. */
export function SocialIcon({
  platform,
  size = 40,
  className = "",
}: {
  platform: SocialPlatform;
  size?: number;
  className?: string;
}) {
  const info = SOCIAL_PLATFORM_INFO[platform];
  const glyph = Math.round(size * 0.55);
  const path = PATHS[platform];
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-xl ${className}`}
      style={{ width: size, height: size, background: info.tile, color: info.glyph }}
    >
      {path ? (
        <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill="currentColor">
          <path d={path} />
        </svg>
      ) : platform === "linkedin" ? (
        <Linkedin style={{ width: glyph, height: glyph }} />
      ) : (
        <Globe style={{ width: glyph, height: glyph }} />
      )}
    </span>
  );
}

/** A Google "G" mark for the review row (four brand colours). */
export function GoogleMark({ size = 40 }: { size?: number }) {
  const g = Math.round(size * 0.55);
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 48 48" width={g} height={g}>
        <path
          fill="#FFC107"
          d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
        />
        <path
          fill="#FF3D00"
          d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
        />
        <path
          fill="#4CAF50"
          d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
        />
        <path
          fill="#1976D2"
          d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
        />
      </svg>
    </span>
  );
}
