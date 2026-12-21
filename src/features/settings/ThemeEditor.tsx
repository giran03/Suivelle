import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ColorPicker } from "../../components/ColorPicker";
import { Icon } from "../../components/Icon";
import { ConfirmButton, SettingsSection } from "./SettingsSection";
import { ipc, toAppError } from "../../lib/ipc";
import { CHOICES, usePreferences } from "../../stores/preferences";
import { COLOR_ROLES, contrastWarnings, emptyTheme, normalizeThemeColor, supportsOpacity, parseThemeFile, readableText, resolvePalette, type ColorRole, type PaletteMode, type ThemeConfig } from "./theme";
import { useThemes } from "./themes";
import { radioKeys } from "./radioKeys";
import { PALETTE_PRESETS, withAccentPreset, type PalettePreset } from "./presets";

function ColorRow({ role, label, color, custom, onChange }: { role: ColorRole; label: string; color: string; custom: boolean; onChange: (color: string | null) => void }) {
  const [text, setText] = useState(color);
  const [picker, setPicker] = useState(false);
  useEffect(() => setText(color), [color]);
  const allowOpacity = supportsOpacity(role);
  const normalize = (value: string) => normalizeThemeColor(role, value);
  const invalid = normalize(text) === null;
  return <div className="theme-color-row">
    <div><label htmlFor={`color-${role}`}>{label}</label><span className="set-hint">{custom ? "Custom color" : "Automatic"}</span></div>
    <div className="theme-color-control">
      <button type="button" className="theme-swatch" aria-label={`Choose ${label.toLowerCase()}`} title={`Choose ${label.toLowerCase()}`} style={{ background: color }} onClick={() => setPicker(true)} />
      <input id={`color-${role}`} aria-label={`${label} hex color`} aria-invalid={invalid} aria-describedby={invalid ? `error-${role}` : undefined} spellCheck={false} maxLength={allowOpacity ? 9 : 7} value={text} onChange={(e) => { setText(e.target.value); const hex = normalize(e.target.value); if (hex && [7, 9].includes(e.target.value.length)) onChange(hex); }} onBlur={() => { const hex = normalize(text); if (hex) { setText(hex); onChange(hex); } }} />
      <button type="button" className="icon-btn" aria-label={`Reset ${label.toLowerCase()}`} title="Reset to automatic" disabled={!custom && !invalid} onClick={() => { onChange(null); setText(color); }}><Icon name="restore" /></button>
    </div>
    {invalid && <p id={`error-${role}`} className="field-error">Enter {allowOpacity ? "#RGB, #RGBA, #RRGGBB or #RRGGBBAA" : "#RGB or #RRGGBB"}. The last valid color stays active.</p>}
    {picker && <ColorPicker initial={color} allowOpacity={allowOpacity} title={label} hint="Use color applies it to your active palette." onClose={() => setPicker(false)} onUse={(hex) => { setText(hex); onChange(hex); }} />}
  </div>;
}

function PresetCard({ preset, mode, selected, onSelect }: { preset: PalettePreset; mode: PaletteMode; selected: boolean; onSelect: () => void }) {
  return (
    <button type="button" aria-pressed={selected} title={`${preset.name} (${mode})`} onClick={onSelect}>
      <span className="theme-thumb" aria-hidden="true" style={{ background: preset.colors.background, borderColor: preset.colors.border }}>
        <i style={{ background: preset.colors["editor-background"], borderColor: preset.colors["border-strong"] }}>
          <b style={{ background: preset.colors.accent }} />
          <u style={{ background: preset.colors["text-muted"] }} />
          <u style={{ background: preset.colors["text-muted"] }} />
        </i>
      </span>
      <span className="theme-thumb-name">{preset.name}{selected && <Icon name="check" />}</span>
    </button>
  );
}

export function ThemeEditor({ config, onChange }: { config: ThemeConfig; onChange: (config: ThemeConfig, mode?: PaletteMode) => void }) {
  const choices = usePreferences((s) => s);
  const profiles = useThemes((s) => s.profiles);
  const [mode, setMode] = useState<PaletteMode>(() => choices.theme === "light" || choices.theme === "dark" ? choices.theme : typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const [name, setName] = useState("");
  const [selectedProfile, setSelectedProfile] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const importBusy = useRef(false);
  const exportBusy = useRef(false);
  const file = useRef<HTMLInputElement>(null);
  const colors = resolvePalette(config, mode, choices);
  const warnings = contrastWarnings(colors);
  const customAccent = config.palettes.light.accent !== undefined || config.palettes.dark.accent !== undefined;

  useEffect(() => {
    if (choices.theme === "light" || choices.theme === "dark") setMode(choices.theme);
  }, [choices.theme]);

  // Switching between Light and Dark palette editors previews that mode unless global System mode is active.
  const selectMode = (next: PaletteMode) => {
    setMode(next);
    if (choices.theme !== "system") onChange(config, next);
  };

  const setColor = (role: ColorRole, color: string | null) => {
    const palette = { ...config.palettes[mode] };
    if (color) palette[role] = color; else delete palette[role];
    onChange({ ...config, palettes: { ...config.palettes, [mode]: palette } }, choices.theme === "system" ? undefined : mode);
  };

  const attempt = (action: () => void, success: string) => {
    try { action(); setMessage(success); } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save the theme. Export it and try again."); }
  };

  const exportTheme = async () => {
    if (exportBusy.current) return;
    exportBusy.current = true; setExporting(true); setMessage(null);
    try {
      const exportName = name.trim() || profiles.find(p => p.id === selectedProfile)?.name || "My theme";
      const saved = await ipc.exportTheme(JSON.stringify({ format: "suivelle-theme", version: 1, name: exportName, config }, null, 2));
      setMessage(saved ? "Theme exported." : "Export canceled.");
    } catch (error) { setMessage(`Could not export the theme: ${toAppError(error).message}`); }
    finally { exportBusy.current = false; setExporting(false); }
  };

  const importTheme = async (chosen: File) => {
    if (importBusy.current) return;
    importBusy.current = true; setImporting(true); setMessage(null);
    try {
      if (chosen.size > 128 * 1024) throw new Error("Choose a theme file smaller than 128 KB.");
      const imported = parseThemeFile(await chosen.text(), chosen.name);
      const id = useThemes.getState().saveProfile(imported.name, imported.config);
      setSelectedProfile(id); setName(""); onChange(imported.config);
      setMessage(`“${imported.name}” imported to your library and applied.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not read this theme file."); }
    finally { importBusy.current = false; setImporting(false); }
  };

  const modePresets = PALETTE_PRESETS[mode];
  const curatedPresets = modePresets.slice(0, 4);
  const morePresets = modePresets.slice(4);
  const isPresetSelected = (preset: PalettePreset) => COLOR_ROLES.every(([role]) => config.palettes[mode][role] === preset.colors[role]);
  const style = Object.fromEntries(Object.entries(colors).map(([key, value]) => [`--${key}`, value])) as CSSProperties;

  return <>
    <SettingsSection title="Accent" icon="palette" hint="One color for buttons, links, selection and focus.">
      <div className="set-row">
        <div className="set-text"><div className="set-title">Accent preset</div><div className="set-hint">Changes button, link, selection and focus colors in both palettes.</div></div>
        <div className="seg theme-presets" role="radiogroup" aria-label="Accent preset" onKeyDown={radioKeys}>{CHOICES.accent.options.map((option, i) => <button type="button" key={option.id} role="radio" tabIndex={customAccent ? i === 0 ? 0 : -1 : (config.accent ?? choices.accent) === option.id ? 0 : -1} aria-checked={!customAccent && (config.accent ?? choices.accent) === option.id} className={!customAccent && (config.accent ?? choices.accent) === option.id ? "on" : ""} onClick={() => onChange(withAccentPreset(config, option.id))}>{option.label}</button>)}</div>
      </div>
    </SettingsSection>
    <div className="theme-toolbar">
      <div><h4>Custom colors</h4><p className="set-hint">Saved on this device. Edit each palette independently.</p></div>
      <div className="seg" role="radiogroup" aria-label="Palette to edit" onKeyDown={radioKeys}>{(["light", "dark"] as const).map((id) => <button type="button" key={id} role="radio" tabIndex={mode === id ? 0 : -1} aria-checked={mode === id} className={mode === id ? "on" : ""} onClick={() => selectMode(id)}><Icon name={id === "light" ? "sun" : "moon"} />{id === "light" ? "Light" : "Dark"}</button>)}</div>
    </div>
    <div className="theme-gallery">
      <div className="theme-palette-presets" role="group" aria-label={`Curated ${mode} themes`}>
        {curatedPresets.map((preset) => (
          <PresetCard
            key={`${mode}:${preset.id}`}
            preset={preset}
            mode={mode}
            selected={isPresetSelected(preset)}
            onSelect={() => onChange({ ...config, palettes: { ...config.palettes, [mode]: { ...preset.colors } } }, choices.theme === "system" ? undefined : mode)}
          />
        ))}
      </div>
      {morePresets.length > 0 && (
        <details className="theme-more">
          <summary>More {mode} themes ({morePresets.length})</summary>
          <div className="theme-palette-presets" role="group" aria-label={`More ${mode} themes`}>
            {morePresets.map((preset) => (
              <PresetCard
                key={`${mode}:${preset.id}`}
                preset={preset}
                mode={mode}
                selected={isPresetSelected(preset)}
                onSelect={() => onChange({ ...config, palettes: { ...config.palettes, [mode]: { ...preset.colors } } }, choices.theme === "system" ? undefined : mode)}
              />
            ))}
          </div>
        </details>
      )}
    </div>
    <div className="theme-preview" style={style} role="group" aria-label={`${mode} theme preview`}>
      <aside><strong>Suivelle</strong><span>My workspace</span><span className="theme-preview-selected"><Icon name="page" />Daily notes</span><span><Icon name="page" />Ideas</span></aside>
      <div className="theme-preview-main"><div className="theme-preview-top">Daily notes <span>Preview</span></div><article><strong>A space for your thoughts</strong><p>Write a little. Make room for what matters.</p><div className="theme-preview-field">Search your notes…</div><span className="theme-preview-button">Add a note</span></article></div>
    </div>
    <div className="theme-preview-options">
      <ConfirmButton
        label={`Reset ${mode} palette`}
        confirmLabel={`Reset ${mode}`}
        className="btn ghost small"
        onConfirm={() => onChange({ ...config, palettes: { ...config.palettes, [mode]: {} } })}
      />
    </div>
    <details className="theme-group theme-fine-tune">
      <summary>Fine-tune individual colors</summary>
      {(["Backgrounds", "Text", "Accent", "Advanced"] as const).map((group) => {
        const rows = <div>{COLOR_ROLES.filter(([, , category]) => category === group).map(([role, label]) => <ColorRow key={`${mode}:${role}`} role={role} label={label} color={colors[role]} custom={config.palettes[mode][role] !== undefined} onChange={(hex) => setColor(role, hex)} />)}</div>;
        return group === "Advanced" ? <details key={group} className="theme-group"><summary>Advanced colors and states</summary>{rows}</details> : <section key={group} className="theme-group"><h5>{group}</h5>{rows}</section>;
      })}
    </details>
    {warnings.length > 0 && <details className="theme-contrast"><summary><Icon name="warning" />{warnings.length} contrast {warnings.length === 1 ? "warning" : "warnings"} in the {mode} palette</summary><p className="set-hint">Colors stay exactly as chosen. Consider adjusting low-contrast pairs for readability.</p><ul>{warnings.map(({ fg, bg, minimum, ratio }) => <li key={`${fg}:${bg}`}><span>{COLOR_ROLES.find(([key]) => key === fg)![1]} on {COLOR_ROLES.find(([key]) => key === bg)![1].toLowerCase()}: {ratio.toFixed(2)}:1 (aim for {minimum}:1)</span><button type="button" className="btn ghost" onClick={() => setColor(fg, readableText(colors[bg]))}>Use readable text</button></li>)}</ul></details>}
    <section className="theme-library"><h4>Saved themes</h4>
      <label className="set-hint" htmlFor="saved-theme">Choose a saved theme</label>
      <div className="theme-library-row"><select id="saved-theme" value={selectedProfile} disabled={importing} onChange={(e) => { const profile = profiles.find((p) => p.id === e.target.value); setSelectedProfile(e.target.value); setName(""); if (profile) onChange(profile.config); }}><option value="">{profiles.length ? "Select a theme…" : "No saved themes yet"}</option>{profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select><button type="button" className="btn ghost" disabled={!selectedProfile || importing} onClick={() => attempt(() => { useThemes.getState().deleteProfile(selectedProfile); setSelectedProfile(""); }, "Theme removed from your library.")}>Remove</button></div>
      <label className="set-hint" htmlFor="theme-name">Save a new theme or duplicate the selected theme</label>
      <div className="theme-library-row"><input id="theme-name" value={name} maxLength={80} placeholder="My theme" onChange={(e) => setName(e.target.value)} /><button type="button" className="btn" disabled={!name.trim() || importing} onClick={() => attempt(() => { const id = useThemes.getState().saveProfile(name, config); setSelectedProfile(id); setName(""); }, "Theme saved to your library.")}>Save theme</button></div>
      <div className="theme-library-actions"><button type="button" className="btn" disabled={importing} onClick={() => file.current?.click()}>{importing ? "Importing…" : "Import theme…"}</button><button type="button" className="btn" disabled={exporting || importing} onClick={() => void exportTheme()}>{exporting ? "Exporting…" : "Export theme…"}</button><ConfirmButton label="Reset all custom colors" confirmLabel="Reset all" className="btn ghost" onConfirm={() => { setSelectedProfile(""); onChange(emptyTheme()); }} /></div>
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ""; if (chosen) void importTheme(chosen); }} />
      {message && <p className="set-hint" role="status">{message}</p>}
    </section>
  </>;
}
