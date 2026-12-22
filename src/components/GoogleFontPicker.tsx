import { useEffect, useMemo, useState } from "react";
import { Icon } from "./Icon";
import { ipc, toAppError } from "../lib/ipc";
import {
  GOOGLE_FONTS,
  GOOGLE_FONT_CATEGORIES,
  formatGoogleFontCss,
  isValidGoogleFontName,
  loadAllGoogleFontPreviews,
  loadGoogleFont,
  normalizeGoogleFontName,
} from "../lib/googleFonts";
import "./google-font-picker.css";

const GROUPED_GOOGLE_FONTS = GOOGLE_FONT_CATEGORIES.map((cat) => ({
  ...cat,
  items: GOOGLE_FONTS.filter((f) => f.category === cat.id),
})).filter((g) => g.items.length > 0);

export function GoogleFontPicker({
  value,
  onChange,
  disabled = false,
  compact = false,
  label = "Google Font",
  emptyLabel = "Built-in font",
  id,
}: {
  /** Currently selected Google Font family name (e.g. "Inter"), or null/"" for built-in. */
  value: string | null | undefined;
  /** Called with the normalized Google Font name, or null when cleared to built-in. */
  onChange: (family: string | null) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
  emptyLabel?: string;
  id?: string;
}) {
  const cleanValue = value && isValidGoogleFontName(value) ? normalizeGoogleFontName(value) : "";
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  useEffect(() => {
    if (cleanValue) loadGoogleFont(cleanValue);
    setSaveState("idle");
    setSaveMsg(null);
  }, [cleanValue]);

  const inCatalog = useMemo(
    () => (cleanValue ? GOOGLE_FONTS.some((f) => f.family.toLowerCase() === cleanValue.toLowerCase()) : true),
    [cleanValue],
  );

  const handleSaveToPc = async () => {
    if (!cleanValue || saveState === "saving") return;
    setSaveState("saving");
    setSaveMsg(null);
    try {
      const saved = await ipc.fontSaveGoogle(cleanValue);
      if (saved) {
        setSaveState("saved");
        setSaveMsg(`Saved ${cleanValue} to PC.`);
      } else {
        setSaveState("idle");
      }
    } catch (e) {
      setSaveState("error");
      setSaveMsg(toAppError(e).message || "Could not save font.");
    }
  };

  const handleSelectKeyDown = (e: React.KeyboardEvent<HTMLSelectElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length !== 1 || !/^[a-z0-9]$/i.test(e.key)) return;
    const ch = e.key.toLowerCase();
    const matches = GOOGLE_FONTS.filter((f) => f.family.toLowerCase().startsWith(ch));
    if (matches.length === 0) return;
    e.preventDefault();
    loadAllGoogleFontPreviews();
    const curIdx = matches.findIndex((f) => f.family.toLowerCase() === cleanValue.toLowerCase());
    const next = matches[(curIdx + 1) % matches.length];
    loadGoogleFont(next.family);
    onChange(next.family);
  };

  return (
    <div className={`gfont-picker${compact ? " is-compact" : ""}`}>
      <select
        id={id}
        className={compact ? "cv-insp-select gfont-select" : "gfont-select"}
        aria-label={label}
        disabled={disabled}
        value={cleanValue}
        style={cleanValue ? { fontFamily: formatGoogleFontCss(cleanValue) } : undefined}
        onFocus={loadAllGoogleFontPreviews}
        onPointerDown={loadAllGoogleFontPreviews}
        onKeyDown={handleSelectKeyDown}
        onChange={(e) => {
          const next = e.currentTarget.value;
          if (!next) {
            onChange(null);
          } else {
            const normalized = normalizeGoogleFontName(next);
            loadGoogleFont(normalized);
            onChange(normalized);
          }
        }}
      >
        <option value="">{emptyLabel}</option>
        {!inCatalog && cleanValue && (
          <option value={cleanValue} style={{ fontFamily: formatGoogleFontCss(cleanValue) }}>
            {cleanValue} (Custom)
          </option>
        )}
        {GROUPED_GOOGLE_FONTS.map((group) => (
          <optgroup key={group.id} label={group.label}>
            {group.items.map((font) => (
              <option
                key={font.family}
                value={font.family}
                style={{ fontFamily: formatGoogleFontCss(font.family) }}
              >
                {font.family}
              </option>
            ))}
          </optgroup>
        ))}
      </select>

      <div className="gfont-actions">
        <button
          type="button"
          className={`btn gfont-save-btn${saveState === "saved" ? " is-saved" : ""}`}
          disabled={disabled || !cleanValue || saveState === "saving"}
          title={
            cleanValue
              ? `Download ${cleanValue} (.ttf) to your PC so you can install it locally`
              : "Pick a Google Font to save it to your PC"
          }
          onClick={() => void handleSaveToPc()}
        >
          <Icon name={saveState === "saved" ? "check" : "download"} size={13} />
          <span>
            {saveState === "saving"
              ? "Saving…"
              : saveState === "saved"
                ? "Saved to PC"
                : "Save font to PC"}
          </span>
        </button>
        {saveMsg && (
          <span className={`gfont-status${saveState === "error" ? " is-error" : ""}`} role="status">
            {saveMsg}
          </span>
        )}
      </div>
    </div>
  );
}
