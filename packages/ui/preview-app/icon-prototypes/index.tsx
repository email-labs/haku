// PROTOTYPE (#210), throwaway: three model-built takes on Haku's own icons, switchable with ?variant=.
// Lives on feat/ascii-icons-prototype only. Open with `bun run dev`, then ?page=icons-compare.
import { useEffect, useState } from "react";
import { VariantSonnet } from "./variant-sonnet";
import { VariantSol } from "./variant-sol";
import { VariantNeon } from "./variant-neon";
import { VariantR2Vector } from "./variant-r2-vector";
import { VariantR2Font } from "./variant-r2-font";
import { VariantR2Ascii } from "./variant-r2-ascii";
import { VariantR2FontSonnet } from "./variant-r2-font-sonnet";
import { VariantR2FontNeon } from "./variant-r2-font-neon";
import { VariantPackPixel } from "./variant-pack-pixel";
import { VariantPackTabler } from "./variant-pack-tabler";
import { VariantPackLucide } from "./variant-pack-lucide";
import { VariantPackPhosphor } from "./variant-pack-phosphor";
import { VariantPackMaterialSharp } from "./variant-pack-material-sharp";
import { VariantPackCarbon } from "./variant-pack-carbon";

const VARIANTS = [
  { key: "sonnet", label: "Sonnet 5.5", View: VariantSonnet },
  { key: "sol", label: "GPT-6.2 Sol", View: VariantSol },
  { key: "neon", label: "Gemini 4 Neon", View: VariantNeon },
  { key: "r2-vector", label: "Round 2: one vector, two renders (Sonnet 5.5)", View: VariantR2Vector },
  { key: "r2-font", label: "Round 2: icon font (GPT-6.2 Sol)", View: VariantR2Font },
  { key: "r2-ascii", label: "Round 2: small ASCII (Gemini 4 Neon)", View: VariantR2Ascii },
  { key: "r2-font-sonnet", label: "Round 2: icon font (Sonnet 5.5)", View: VariantR2FontSonnet },
  { key: "r2-font-neon", label: "Round 2: icon font (Gemini 4 Neon)", View: VariantR2FontNeon },
  { key: "pack-pixel", label: "Round 3: Pixelarticons (Gemini 4 Neon)", View: VariantPackPixel },
  { key: "pack-tabler", label: "Round 3: Tabler Icons (Gemini 4 Neon)", View: VariantPackTabler },
  { key: "pack-lucide", label: "Round 3: Lucide (Gemini 4 Neon)", View: VariantPackLucide },
  { key: "pack-phosphor", label: "Round 3: Phosphor (Gemini 4 Neon)", View: VariantPackPhosphor },
  { key: "pack-material-sharp", label: "Round 3: Material Symbols Sharp (Gemini 4 Neon)", View: VariantPackMaterialSharp },
  { key: "pack-carbon", label: "Round 3: Carbon (Gemini 4 Neon)", View: VariantPackCarbon },
] as const;

function initial(): number {
  const v = new URLSearchParams(location.search).get("variant");
  return Math.max(0, VARIANTS.findIndex((x) => x.key === v));
}

export function IconPrototypes() {
  const [i, setI] = useState(initial);
  const step = (d: number) => setI((n) => (n + d + VARIANTS.length) % VARIANTS.length);

  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set("variant", VARIANTS[i]!.key);
    history.replaceState(null, "", url);
  }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, [contenteditable]")) return;
      if (e.key === "ArrowLeft") step(-1);
      if (e.key === "ArrowRight") step(1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const { View, key, label } = VARIANTS[i]!;
  return (
    <>
      <View />
      {import.meta.env.DEV && (
        // oxlint-disable-next-line -- prototype switcher, deliberately outside the design system
        <div style={{ position: "fixed", bottom: 16, left: "50%", transform: "translateX(-50%)", zIndex: 100, display: "flex", gap: 12, alignItems: "center", padding: "6px 14px", background: "#ff0", color: "#000", fontFamily: "system-ui", fontSize: 13, borderRadius: 999, boxShadow: "0 2px 12px #0006" }}>
          <button onClick={() => step(-1)} aria-label="Previous variant">←</button>
          <span>{key} ({label})</span>
          <button onClick={() => step(1)} aria-label="Next variant">→</button>
        </div>
      )}
    </>
  );
}
