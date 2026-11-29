"use client";

import { useEffect, useMemo, useState } from "react";
import { type Season, currentSeason, setEffectsOff } from "@/lib/seasons";

/** Today's season, read after mount (the page itself is static). */
export function useSeason() {
  const [state, setState] = useState<{ season: Season | null; effectsOff: boolean }>({ season: null, effectsOff: true });
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setState(currentSeason()); }, []);
  return state;
}

/** Small "🦃 Thanksgiving week" pill (nothing in ordinary weeks). */
export function SeasonBadge({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  const { season } = useSeason();
  if (!season) return null;
  if (compact) return <span title={season.label} aria-label={season.label} className={`ff-fade shrink-0 text-base leading-none ${className}`}>{season.emoji}</span>;
  return (
    <span className={`ff-fade inline-flex items-center gap-1 rounded-full bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-200 ring-1 ring-white/10 ${className}`}>
      <span aria-hidden>{season.emoji}</span>{season.label}
    </span>
  );
}

/**
 * Light falling leaves, snow or confetti behind a section (put it inside a `relative` parent). A couple dozen
 * GPU-animated elements, never in the way of taps, and off for anyone who prefers reduced motion or hides it.
 */
export function SeasonalLayer() {
  const { season, effectsOff } = useSeason();
  const [hidden, setHidden] = useState(false);
  const effect = season?.effect;
  // Fixed layout per effect so particles don't jump around on re-render
  const bits = useMemo(() => {
    if (!effect) return [];
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = effect === "snow" ? 28 : effect === "leaves" ? 14 : 22;
    return Array.from({ length: n }, (_, i) => ({
      key: i,
      left: rnd() * 100,
      delay: -rnd() * 14,
      duration: (effect === "snow" ? 9 : effect === "leaves" ? 11 : 7) + rnd() * 6,
      size: effect === "snow" ? 3 + rnd() * 4 : effect === "leaves" ? 14 + rnd() * 10 : 6 + rnd() * 5,
      drift: (rnd() - 0.5) * 120,
      spin: (rnd() - 0.5) * 720,
      hue: ["#34d399", "#fbbf24", "#60a5fa", "#f472b6", "#a78bfa"][i % 5],
      leaf: ["🍂", "🍁"][i % 2],
    }));
  }, [effect]);
  if (!effect || effectsOff || hidden) return null;
  return (
    <>
      <div aria-hidden className="ff-season pointer-events-none absolute inset-0 overflow-hidden">
        {bits.map((b) => (
          <span key={b.key} className="ff-fall absolute top-0 block"
            style={{
              left: `${b.left}%`, animationDelay: `${b.delay}s`, animationDuration: `${b.duration}s`,
              "--drift": `${b.drift}px`, "--spin": `${b.spin}deg`,
              ...(effect === "leaves" ? { fontSize: b.size, opacity: 0.55 }
                : effect === "snow" ? { width: b.size, height: b.size, borderRadius: 999, background: "rgba(255,255,255,0.7)", filter: "blur(0.5px)" }
                : { width: b.size, height: b.size * 0.45, borderRadius: 2, background: b.hue, opacity: 0.75 }),
            } as unknown as React.CSSProperties}>
            {effect === "leaves" ? b.leaf : null}
          </span>
        ))}
      </div>
      <button onClick={() => { setEffectsOff(true); setHidden(true); }}
        className="absolute right-3 bottom-3 z-10 rounded-full bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-400 ring-1 ring-slate-700 backdrop-blur hover:text-white">
        Hide {effect}
      </button>
    </>
  );
}
