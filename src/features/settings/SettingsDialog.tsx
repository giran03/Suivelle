import { BackupMirror, HealthSection } from "./HealthSection";
import { DevSection } from "./DevSection";
import { DiagnosticsButton } from "../../components/DiagnosticsButton";
import { ShortcutSettings } from "../shortcuts/ShortcutSettings";
import { AgentsSettings, MirrorSection, type AgentSettingsTab } from "../agents/AgentsSettings";
import { useEffect, useMemo, useRef, useState } from "react";
import { ipc, toAppError } from "../../lib/ipc";
import { BrandMark } from "../../components/BrandMark";
import { GoogleFontPicker } from "../../components/GoogleFontPicker";
import { Icon, type IconName } from "../../components/Icon";
import { CHOICES, parseUiScale, UI_SCALE_MIN, UI_SCALE_MAX, usePreferences, type ChoiceKey, type DateFormatPreference, type OpenLinksInPreference, type ShellChoices, type TimeFormatPreference, type WeekStartPreference } from "../../stores/preferences";
import { useWorkspace } from "../../stores/workspace";
import { useWorkspaceDialog } from "../workspaces/store";
import type { ThemeSetting } from "../../types";
import { useBackupsDialog } from "../backup/store";
import { useNodeMap } from "../node-map/store";
import { useFilesDialog } from "../files/store";
import { syncDialog } from "../../lib/dialog";
import { installDragScroll } from "../../lib/dragScroll";
import { useSlidingIndicator } from "../../lib/useSlidingIndicator";
import "./settings.css";
import { UpdatesSection } from "../updates/Updates";
import { useUpdates } from "../updates/store";
import { ThemeEditor } from "./ThemeEditor";
import { useThemes } from "./themes";
import { radioKeys } from "./radioKeys";
import { READ_ONLY } from "../../lib/access";
import { seedGettingStarted } from "../onboarding/gettingStarted";
import { useStartupWizard } from "../onboarding/wizardStore";
import { ConfirmButton, PageNote, SettingsSection, Switch } from "./SettingsSection";
import { normalizeSettingsPage, useSettingsDialog, type CanonicalSettingsPageId } from "./store";
import { searchSettings, type SettingsSearchItem } from "./searchIndex";

export { useSettingsDialog } from "./store";

const PAGES: { id: CanonicalSettingsPageId; title: string; icon: IconName; groupStart?: boolean }[] = [
  { id: "general", title: "General", icon: "monitor" },
  { id: "appearance", title: "Appearance", icon: "sun" },
  { id: "interface", title: "Interface", icon: "dashboard" },
  { id: "editor", title: "Editor & Canvas", icon: "text" },
  { id: "keyboard", title: "Shortcuts & Input", icon: "keyboard" },
  { id: "data", title: "Data & Backups", icon: "layers", groupStart: true },
  { id: "agents", title: "Agents", icon: "agent" },
  { id: "updates", title: "Updates & About", icon: "download", groupStart: true },
  ...(import.meta.env.DEV ? [{ id: "dev" as const, title: "Developer", icon: "code" as IconName, groupStart: true }] : []),
];

function SettingsPage({ id, active, children }: { id: string; active: string; children: React.ReactNode }) {
  return <section className="set-panel" data-settings-page={id} id={`settings-panel-${id}`} role="tabpanel" aria-labelledby={`settings-tab-${id}`} hidden={id !== active} tabIndex={0}>{children}</section>;
}

declare const __APP_VERSION__: string;
const VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "";

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string, IconName?][]; onChange: (v: T) => void }) {
  const tabStop = options.some(([id]) => id === value) ? value : options[0]?.[0];
  return (
    <div className="seg" role="radiogroup" aria-label={label} onKeyDown={radioKeys}>
      {options.map(([id, text, icon]) => (
        <button type="button" key={id} role="radio" tabIndex={tabStop === id ? 0 : -1} aria-checked={value === id} className={value === id ? "on" : ""} onClick={() => onChange(id)}>
          {icon && <Icon name={icon} />}{text}
        </button>
      ))}
    </div>
  );
}

function Row({ title, hint, badge, children }: { title: string; hint?: string; badge?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <div className="set-title">{title}{badge && <span className="set-scope-badge">{badge}</span>}</div>
        {hint && <div className="set-hint">{hint}</div>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

/** One reading or layout preference, drawn from the table in the preferences store. */
function ChoiceRow({ k }: { k: ChoiceKey }) {
  const value = usePreferences((s) => s[k]);
  const set = usePreferences((s) => s.set);
  const c = CHOICES[k];
  return (
    <Row title={c.title} hint={c.hint}>
      <Segmented<string> label={c.title} value={value} options={c.options.map((o) => [o.id, o.label])} onChange={(id) => set(k, id)} />
    </Row>
  );
}

function InterfaceSizeRow() {
  const value = usePreferences((s) => s.uiScale);
  const set = usePreferences((s) => s.set);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState(false);
  useEffect(() => { setDraft(value); setError(false); }, [value]);
  const c = CHOICES.uiScale;
  return <Row title={c.title} hint={c.hint}>
    <div className="set-scale">
      <Segmented<string> label={c.title} value={value} options={c.options.map((o) => [o.id, o.label])} onChange={(id) => set("uiScale", id)} />
      <form className="set-scale-custom" noValidate onSubmit={(e) => {
        e.preventDefault();
        const scale = parseUiScale(draft);
        setError(scale === null);
        if (scale !== null) { set("uiScale", scale); setDraft(scale); }
      }}>
        <label htmlFor="custom-ui-scale">Custom</label>
        <div className="set-scale-field">
          <input id="custom-ui-scale" type="number" inputMode="numeric" min={UI_SCALE_MIN} max={UI_SCALE_MAX} step={1}
            aria-label="Custom interface size" aria-invalid={error} aria-describedby="custom-ui-scale-hint" value={draft}
            onChange={(e) => { setDraft(e.target.value); setError(false); }} />
          <span aria-hidden="true">%</span>
        </div>
        <button type="submit" className="btn">Apply size</button>
      </form>
      <p id="custom-ui-scale-hint" className={error ? "field-error" : "set-hint"} role={error ? "alert" : undefined}>
        {error ? `Enter a whole number from ${UI_SCALE_MIN} to ${UI_SCALE_MAX}.` : `${UI_SCALE_MIN}–${UI_SCALE_MAX}%. Press Enter or Apply size.`}
      </p>
    </div>
  </Row>;
}

function WindowCornersRow() {
  const style = usePreferences((s) => s.windowCorners);
  const setStyle = usePreferences((s) => s.setWindowCorners);
  return <Row title="Window corners" hint="Choose square, subtle or full rounding. Windows 11 only; maximized and snapped windows stay square.">
    <div className="set-window-corners"><Segmented label="Window corners" value={style} options={[["sharp", "Sharp", "corner-sharp"], ["soft", "Soft", "corner-soft"], ["round", "Round", "corner-round"]]} onChange={setStyle} /></div>
  </Row>;
}

function WindowButtonsRow() {
  const style = usePreferences((s) => s.windowControls);
  const setStyle = usePreferences((s) => s.setWindowControls);
  return <Row title="Window buttons" hint="Switch between macOS traffic lights and Windows titlebar buttons">
    <Segmented label="Window buttons" value={style} options={[["macos", "macOS"], ["windows", "Windows"]]} onChange={setStyle} />
  </Row>;
}

function TrafficLightPositionRow() {
  const style = usePreferences((s) => s.windowControls);
  const side = usePreferences((s) => s.windowControlsSide);
  const setSide = usePreferences((s) => s.setWindowControlsSide);
  if (style !== "macos") return null;
  return <Row title="Traffic light position" hint="Place the macOS buttons on the left or right of the titlebar">
    <Segmented label="Traffic light position" value={side} options={[["left", "Left"], ["right", "Right"]]} onChange={setSide} />
  </Row>;
}

/** Starting with the computer, the tray icon, and what closing or minimizing the window does. */
function StartupAndTraySections() {
  const shell = usePreferences((s) => s.shell);
  const setShell = usePreferences((s) => s.setShell);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Start-with-computer can be changed outside the app, so ask the system.
    ipc.shellGetBehavior().then((b) => setShell(b)).catch(() => undefined);
  }, [setShell]);

  const change = (patch: Partial<ShellChoices>) => {
    const next = { ...shell, ...patch };
    setError(null);
    ipc
      .shellSetBehavior(next)
      .then(() => setShell(next))
      .catch((err) => setError(toAppError(err).message));
  };
  const trayForced = shell.closeToTray || shell.minimizeToTray;

  return (
    <>
      <SettingsSection title="Startup" icon="play" hint="Opening with your computer.">
        <Row title="Start with Windows" hint="Open Suivelle when you sign in.">
          <Switch label="Start with Windows" checked={shell.launchAtStartup} onChange={(on) => change({ launchAtStartup: on })} />
        </Row>
        <Row title="Start minimized to the tray" hint="When it starts with Windows, stay out of the way until you open it.">
          <Switch label="Start minimized to the tray" checked={shell.startMinimized} disabled={!shell.launchAtStartup} onChange={(on) => change({ startMinimized: on })} />
        </Row>
      </SettingsSection>
      <SettingsSection title="Tray" icon="download" hint="Keeping Suivelle running out of the way.">
        <Row title="Show a tray icon" hint={trayForced ? "Always shown while closing or minimizing to the tray is on." : "Keep an icon in the notification area."}>
          <Switch label="Show a tray icon" checked={shell.showTray || trayForced} disabled={trayForced} onChange={(on) => change({ showTray: on })} />
        </Row>
        <Row title="Close to the tray" hint="The close button hides the window and keeps Suivelle running. Quit from the tray menu.">
          <Switch label="Close to the tray" checked={shell.closeToTray} onChange={(on) => change({ closeToTray: on })} />
        </Row>
        <Row title="Minimize to the tray" hint="Minimizing hides the window instead of leaving it on the taskbar.">
          <Switch label="Minimize to the tray" checked={shell.minimizeToTray} onChange={(on) => change({ minimizeToTray: on })} />
        </Row>
      </SettingsSection>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

function SettingsBody() {
  const workspace = useWorkspace((s) => s.workspace);
  const workspaceId = workspace?.id;
  const [creatingStarter, setCreatingStarter] = useState(false);
  const [starterError, setStarterError] = useState<string | null>(null);
  const legacyTheme = useWorkspace((s) => s.settings.theme);
  const theme = usePreferences((s) => s.theme) ?? legacyTheme;
  const autoBackup = useWorkspace((s) => s.settings.autoBackup);
  const setTheme = usePreferences((s) => s.setTheme);
  const setAutoBackup = useWorkspace((s) => s.setAutoBackup);
  const spellcheck = usePreferences((s) => s.spellcheck);
  const weekStart = usePreferences((s) => s.weekStart);
  const dateFormat = usePreferences((s) => s.dateFormat);
  const timeFormat = usePreferences((s) => s.timeFormat);
  const openLinksIn = usePreferences((s) => s.openLinksIn);
  const initialSection = useSettingsDialog((s) => s.section);
  const [page, setPage] = useState<CanonicalSettingsPageId>(() => normalizeSettingsPage(initialSection));
  const [agentSubtab, setAgentSubtab] = useState<AgentSettingsTab | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [activeResult, setActiveResult] = useState(0);
  const committed = useThemes((s) => s.config);
  const initialAppearanceRef = useRef({ config: committed, theme });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [revertNotice, setRevertNotice] = useState<string | null>(null);
  const updateAvailable = useUpdates((s) => Boolean(s.snapshot?.ready || s.snapshot?.available));
  const content = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLDivElement>(null);
  const [horizontalTabs, setHorizontalTabs] = useState(false);
  const tabIndicator = useSlidingIndicator(nav, '[role="tab"][aria-selected="true"]', [page, horizontalTabs], horizontalTabs);

  const results = useMemo(() => searchSettings(query), [query]);
  useEffect(() => { setActiveResult(0); }, [query]);

  const close = (after?: () => void) => useSettingsDialog.getState().requestClose(after);

  const appearanceChanged =
    JSON.stringify(committed) !== JSON.stringify(initialAppearanceRef.current.config) ||
    theme !== initialAppearanceRef.current.theme;

  const commitAppearance = (nextConfig: typeof committed, nextMode?: ThemeSetting) => {
    setRevertNotice(null);
    try {
      useThemes.getState().apply(nextConfig);
      if (nextMode) setTheme(nextMode);
      setSaveError(null);
    } catch {
      setSaveError("Could not save the theme on this device. Export your theme, or try again.");
    }
  };

  const revertAppearance = () => {
    try {
      useThemes.getState().apply(initialAppearanceRef.current.config);
      setTheme(initialAppearanceRef.current.theme);
      setSaveError(null);
      setRevertNotice("Reverted theme changes from this session.");
    } catch {
      setSaveError("Could not revert the theme on this device.");
    }
  };

  const addGettingStarted = async () => {
    if (!workspaceId || READ_ONLY || creatingStarter) return;
    setCreatingStarter(true);
    setStarterError(null);
    try {
      const created = await seedGettingStarted(workspaceId);
      if (useWorkspace.getState().workspace?.id !== workspaceId) return;
      await useWorkspace.getState().reloadTree();
      close(() => {
        if (useWorkspace.getState().workspace?.id === workspaceId) void useWorkspace.getState().selectPage(created.id);
      });
    } catch (e) {
      setStarterError(toAppError(e).message);
    } finally {
      setCreatingStarter(false);
    }
  };

  useEffect(() => {
    if (initialSection) setPage(normalizeSettingsPage(initialSection));
  }, [initialSection]);

  useEffect(() => {
    const shell = nav.current?.closest(".set-shell");
    if (!shell || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setHorizontalTabs(entry.contentRect.width <= 700));
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const jumpToResult = (result: SettingsSearchItem) => {
    setPage(result.page);
    if (result.subtab) setAgentSubtab(result.subtab);
    setQuery("");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const panel = content.current?.querySelector<HTMLElement>(`[data-settings-page="${result.page}"]`);
        const target = result.selector ? panel?.querySelector<HTMLElement>(result.selector) ?? panel : panel;
        if (!target) return;
        const details = target.closest("details");
        if (details) details.open = true;
        if (content.current) {
          const scrollerRect = content.current.getBoundingClientRect();
          const targetRect = target.getBoundingClientRect();
          content.current.scrollTop += targetRect.top - scrollerRect.top - Math.max(0, (scrollerRect.height - targetRect.height) / 2);
        }
        const dialog = target.closest<HTMLDialogElement>("dialog");
        if (dialog) dialog.scrollTop = 0;
        target.classList.add("set-search-flash");
        window.setTimeout(() => target.classList.remove("set-search-flash"), 1400);
        const focusable = target.matches("input, button, select, [tabindex]") ? target : target.querySelector<HTMLElement>("input, button, select, [tabindex]");
        focusable?.focus();
      });
    });
  };

  return (
    <>
      <div className="set-head">
        <h2>Settings</h2>
        <div className="set-head-actions">
          {workspace && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => close(() => useWorkspaceDialog.getState().show("manage"))}
            >
              Workspace settings ({workspace.name}) →
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Close settings" onClick={() => close()}>
            <Icon name="close" />
          </button>
        </div>
      </div>
      <div className="set-shell">
        <aside className="set-nav">
          <div className="set-search">
            <Icon name="search" />
            <input
              aria-label="Search settings"
              placeholder="Search settings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (!query.trim()) return;
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                } else if (e.key === "ArrowDown" && results.length) {
                  e.preventDefault();
                  setActiveResult((i) => (i + 1) % results.length);
                } else if (e.key === "ArrowUp" && results.length) {
                  e.preventDefault();
                  setActiveResult((i) => (i - 1 + results.length) % results.length);
                } else if (e.key === "Enter" && results[activeResult]) {
                  e.preventDefault();
                  jumpToResult(results[activeResult]);
                }
              }}
            />
            {query && (
              <button type="button" className="set-search-clear" aria-label="Clear search" onClick={() => setQuery("")}>
                <Icon name="close" size={13} />
              </button>
            )}
          </div>
          <div ref={nav} role="tablist" aria-label="Settings pages" aria-orientation={horizontalTabs ? "horizontal" : "vertical"} onKeyDown={(e) => {
            const keys = ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"];
            if (!keys.includes(e.key)) return;
            e.preventDefault();
            const index = PAGES.findIndex((item) => item.id === page);
            const next = e.key === "Home" ? 0 : e.key === "End" ? PAGES.length - 1 : (index + (["ArrowDown", "ArrowRight"].includes(e.key) ? 1 : -1) + PAGES.length) % PAGES.length;
            setPage(PAGES[next].id); document.getElementById(`settings-tab-${PAGES[next].id}`)?.focus();
          }}>
            <span className={`set-nav-indicator${tabIndicator.animate ? " anim" : ""}`} aria-hidden="true" style={tabIndicator.style} />
            {PAGES.map((item) => (
              <button
                type="button"
                role="tab"
                id={`settings-tab-${item.id}`}
                aria-controls={`settings-panel-${item.id}`}
                aria-selected={page === item.id}
                tabIndex={page === item.id ? 0 : -1}
                key={item.id}
                className={item.groupStart ? "set-tab-group-start" : undefined}
                onClick={() => { setPage(item.id); setQuery(""); }}
              >
                <Icon name={item.icon} />
                <span>{item.title}</span>
                {item.id === "updates" && updateAvailable && <span className="set-tab-dot" aria-label="Update available" />}
              </button>
            ))}
          </div>
        </aside>
        <div className="set-body" ref={content}>
          {query.trim() && (
            <div className="set-search-results" role="region" aria-label="Settings search results">
              <h3>Search results</h3>
              <p className="set-hint" role="status">
                {results.length ? `${results.length} matching settings` : "No settings match. Try theme, font, tray, mirror, or backup."}
              </p>
              {results.map((result, i) => (
                <button
                  type="button"
                  className={`set-search-result${i === activeResult ? " active" : ""}`}
                  key={result.id}
                  onMouseEnter={() => setActiveResult(i)}
                  onClick={() => jumpToResult(result)}
                >
                  <span>
                    <strong>{result.title}</strong>
                    <span className="set-search-result-hint">{result.hint}</span>
                  </span>
                  <small>
                    {result.scope === "workspace" ? "This workspace · " : ""}
                    {PAGES.find((item) => item.id === result.page)?.title}
                  </small>
                </button>
              ))}
            </div>
          )}

          <SettingsPage id="general" active={query.trim() ? "search" : page}>
            <h3>General</h3>
            <PageNote>Startup, system tray, date and time formatting, and default navigation.</PageNote>
            <StartupAndTraySections />
            <SettingsSection title="Date and time" icon="calendar" hint="How dates, timestamps, and new calendars display across your workspace.">
              <Row title="Start of week" hint="Default first day of the week for new calendar blocks.">
                <Segmented<WeekStartPreference>
                  label="Start of week"
                  value={weekStart}
                  options={[["sunday", "Sunday"], ["monday", "Monday"], ["saturday", "Saturday"]]}
                  onChange={(v) => usePreferences.getState().setWeekStart(v)}
                />
              </Row>
              <Row title="Date format" hint="Used in database date properties and timestamps.">
                <Segmented<DateFormatPreference>
                  label="Date format"
                  value={dateFormat}
                  options={[["short", "Oct 7, 2026"], ["iso", "2026-10-07"]]}
                  onChange={(v) => usePreferences.getState().setDateFormat(v)}
                />
              </Row>
              <Row title="Time format" hint="Used in database timestamps and scheduled times.">
                <Segmented<TimeFormatPreference>
                  label="Time format"
                  value={timeFormat}
                  options={[["24h", "24-hour"], ["12h", "12-hour"]]}
                  onChange={(v) => usePreferences.getState().setTimeFormat(v)}
                />
              </Row>
            </SettingsSection>
            <SettingsSection title="Navigation" icon="forward" hint="How internal page links behave when clicked.">
              <Row title="Internal page links" hint="Hold Shift while clicking to use the opposite mode.">
                <Segmented<OpenLinksInPreference>
                  label="Internal page links"
                  value={openLinksIn}
                  options={[["current", "Current view"], ["peek", "Peek preview"]]}
                  onChange={(v) => usePreferences.getState().setOpenLinksIn(v)}
                />
              </Row>
            </SettingsSection>
            <div className="set-reset">
              <ConfirmButton
                label="Restore default general settings"
                confirmLabel="Restore defaults"
                onConfirm={() => {
                  usePreferences.getState().setWeekStart("monday");
                  usePreferences.getState().setDateFormat("short");
                  usePreferences.getState().setTimeFormat("24h");
                  usePreferences.getState().setOpenLinksIn("current");
                }}
              />
            </div>
          </SettingsPage>

          <SettingsPage id="appearance" active={query.trim() ? "search" : page}>
            <div className="set-page-head">
              <div>
                <h3>Appearance</h3>
                <PageNote>Colors and themes for the whole app. Changes apply and save immediately.</PageNote>
              </div>
              {appearanceChanged && (
                <button type="button" className="btn ghost small" onClick={revertAppearance}>
                  Revert changes
                </button>
              )}
            </div>
            {saveError && <p className="field-error" role="alert">{saveError}</p>}
            {revertNotice && <p className="set-hint" role="status">{revertNotice}</p>}
            <SettingsSection title="Mode" icon="sun" hint="Light, dark, or follow Windows.">
              <Row title="Theme mode" hint="For the whole application. System follows your Windows setting.">
                <Segmented<ThemeSetting>
                  label="Theme"
                  value={theme}
                  options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]}
                  onChange={(nextMode) => commitAppearance(committed, nextMode)}
                />
              </Row>
            </SettingsSection>
            <ThemeEditor config={committed} onChange={(nextConfig, nextMode) => commitAppearance(nextConfig, nextMode)} />
          </SettingsPage>

          <SettingsPage id="interface" active={query.trim() ? "search" : page}>
            <h3>Interface</h3>
            <PageNote>How the app is shaped, sized, animated, and framed.</PageNote>
            <SettingsSection title="Shape and lines" icon="corner-soft" hint="How round things are and how visible borders are.">
              <ChoiceRow k="corners" />
              <ChoiceRow k="lines" />
            </SettingsSection>
            <SettingsSection title="Icons" icon="star" hint="The symbols used on every button and menu.">
              <ChoiceRow k="iconStyle" />
              <ChoiceRow k="iconWeight" />
              <ChoiceRow k="iconFill" />
            </SettingsSection>
            <SettingsSection title="Size and spacing" icon="densityNormal" hint="How much room things take.">
              <ChoiceRow k="density" />
              <InterfaceSizeRow />
            </SettingsSection>
            <SettingsSection title="Motion" icon="bolt" hint="Animations follow your Windows setting unless you change it here.">
              <ChoiceRow k="motion" />
            </SettingsSection>
            <SettingsSection title="Window frame" icon="monitor" hint="The window itself and its titlebar buttons.">
              <WindowCornersRow />
              <WindowButtonsRow />
              <TrafficLightPositionRow />
            </SettingsSection>
            <div className="set-reset">
              <ConfirmButton
                label="Restore default interface"
                confirmLabel="Restore defaults"
                onConfirm={() => {
                  for (const key of ["corners", "lines", "iconStyle", "iconWeight", "iconFill", "density", "uiScale", "motion"] as const) {
                    usePreferences.getState().set(key, CHOICES[key].fallback);
                  }
                  usePreferences.getState().setWindowCorners("soft");
                  usePreferences.getState().setWindowControls("macos");
                  usePreferences.getState().setWindowControlsSide("right");
                }}
              />
            </div>
          </SettingsPage>

          <SettingsPage id="editor" active={query.trim() ? "search" : page}>
            <h3>Editor &amp; Canvas</h3>
            <PageNote>How pages read and behave. The sample follows every typography and layout change.</PageNote>
            <div className="set-preview doc-sample" aria-hidden="true">
              <strong>A page reads like this</strong>
              <p>Notes, plans and wikis share one calm column. Change the size, width, spacing or typeface below and this sample follows.</p>
              <p>A second paragraph shows the space between blocks.</p>
            </div>
            <SettingsSection title="Text" icon="text" hint="The size and typeface of page text.">
              <ChoiceRow k="textSize" />
              <ChoiceRow k="pageFont" />
              <Row title="Google Font" hint="Load a typeface from Google Fonts for page text. You can also save the font file to your PC.">
                <GoogleFontPicker
                  value={usePreferences((s) => s.pageGoogleFont)}
                  emptyLabel="Use built-in page font"
                  onChange={(family) => usePreferences.getState().setPageGoogleFont(family)}
                />
              </Row>
            </SettingsSection>
            <SettingsSection title="Page layout" icon="alignLeft" hint="How wide the column is and how airy it feels.">
              <ChoiceRow k="pageWidth" />
              <ChoiceRow k="pageSpacing" />
            </SettingsSection>
            <SettingsSection title="Writing" icon="edit" hint="Checks and editing aids while you write.">
              <Row title="Spellcheck" hint="Highlight misspelled words in pages and synced blocks.">
                <Switch
                  label="Spellcheck"
                  checked={spellcheck}
                  onChange={(on) => usePreferences.getState().setSpellcheck(on)}
                />
              </Row>
            </SettingsSection>
            <SettingsSection title="Canvas" icon="canvas" hint="How freeform canvas boards look and respond.">
              <Row title="Double-click to create a sticky note" hint="Create a new sticky note when double-clicking empty space on a canvas board.">
                <Switch
                  label="Double-click to create a sticky note"
                  checked={usePreferences((s) => s.canvasDoubleClickNote)}
                  onChange={(on) => usePreferences.getState().setCanvasDoubleClickNote(on)}
                />
              </Row>
              <Row title="Zoom-out skeletons and placeholders" hint="Simplify distant canvas items into placeholders and text skeletons when zoomed far out.">
                <Switch
                  label="Zoom-out skeletons and placeholders"
                  checked={usePreferences((s) => s.canvasZoomPlaceholders)}
                  onChange={(on) => usePreferences.getState().setCanvasZoomPlaceholders(on)}
                />
              </Row>
              <Row title="Show text labels in canvas outline" hint="Use text badges like Frame, Page, and Note instead of icons in the canvas outline.">
                <Switch
                  label="Show text labels in canvas outline"
                  checked={usePreferences((s) => s.canvasOutlineTextLabels)}
                  onChange={(on) => usePreferences.getState().setCanvasOutlineTextLabels(on)}
                />
              </Row>
            </SettingsSection>
            <SettingsSection title="Node Map" icon="layers" hint="How page focus neighborhoods behave in the Node Map.">
              <Row title="Neighborhood depth (hops)" hint="How many connection steps away from a focused page stay lit.">
                <Segmented
                  label="Neighborhood depth"
                  value={String(useNodeMap((s) => s.defaultHops)) as "1" | "2" | "3"}
                  options={[["1", "1 hop"], ["2", "2 hops"], ["3", "3 hops"]]}
                  onChange={(v) => useNodeMap.getState().configure({ defaultHops: Number(v) })}
                />
              </Row>
              <Row title="Prevent overlapping workspaces" hint="Dynamically space workspace galaxies apart so their nodes and rings do not overlap.">
                <Switch
                  label="Prevent overlapping workspaces"
                  checked={useNodeMap((s) => s.avoidWorkspaceOverlap)}
                  onChange={(on) => useNodeMap.getState().configure({ avoidWorkspaceOverlap: on })}
                />
              </Row>
            </SettingsSection>
            <div className="set-reset">
              <ConfirmButton
                label="Restore default reading settings"
                confirmLabel="Restore defaults"
                onConfirm={() => {
                  for (const key of ["textSize", "pageWidth", "pageSpacing", "pageFont"] as const) {
                    usePreferences.getState().set(key, CHOICES[key].fallback);
                  }
                  usePreferences.getState().setPageGoogleFont(null);
                  usePreferences.getState().setSpellcheck(true);
                  usePreferences.getState().setCanvasDoubleClickNote(false);
                  usePreferences.getState().setCanvasZoomPlaceholders(false);
                  usePreferences.getState().setCanvasOutlineTextLabels(false);
                  useNodeMap.getState().configure({ defaultHops: 1, avoidWorkspaceOverlap: true });
                }}
              />
            </div>
          </SettingsPage>

          <SettingsPage id="keyboard" active={query.trim() ? "search" : page}>
            <h3>Shortcuts &amp; Input</h3>
            <ShortcutSettings active={page === "keyboard" && !query.trim()} />
          </SettingsPage>

          <SettingsPage id="data" active={query.trim() ? "search" : page}>
            <h3>Data &amp; Backups</h3>
            <PageNote>Where your data lives and how it is kept safe. Everything stays on this computer.</PageNote>
            <SettingsSection
              title="This workspace"
              icon="layers"
              badge={workspace ? `Workspace: ${workspace.name}` : "No workspace open"}
              hint="Backups, attachments, and Markdown sync for the currently open workspace."
            >
              <Row title="Back up automatically" hint="A verified copy is kept every day.">
                <Switch label="Back up automatically" checked={autoBackup} onChange={(on) => void setAutoBackup(on)} />
              </Row>
              <Row title="Files" hint="See every file in this workspace and clear out the ones nothing uses.">
                <button type="button" className="btn" data-search-id="manage-files" onClick={() => { close(() => useFilesDialog.getState().show()); }}>Manage files…</button>
              </Row>
              <MirrorSection />
            </SettingsSection>
            <SettingsSection title="This device" icon="restore" badge="All workspaces" hint="Backup mirror, restore points, and local storage health.">
              <Row title="Second copy" hint="Also save each automatic backup to another folder, such as an external drive. If it is unavailable, backups continue here.">
                <BackupMirror />
              </Row>
              <Row title="Backups" hint="Create, check or restore a backup.">
                <button type="button" className="btn" data-search-id="open-backups" onClick={() => { close(() => useBackupsDialog.getState().show()); }}>Open backups…</button>
              </Row>
              <Row title="Network & privacy" hint="Your notes and databases stay offline on this computer. Only update checks (GitHub) and the optional Jev memory filter (api.typesafe.ai) use the network.">
                <span className="set-value" data-search-id="network-privacy">Offline-first</span>
              </Row>
            </SettingsSection>
            <section className="set-section">
              <header className="set-section-head">
                <div className="set-section-title-row">
                  <h4 className="set-section-title"><Icon name="chart" size={15} /><span>Storage health</span></h4>
                  <span className="set-scope-badge">All workspaces</span>
                </div>
                <p className="set-section-hint">Everything stored on this computer, plus maintenance tools.</p>
              </header>
              <div className="set-rows set-rows-padded">
                <HealthSection active={page === "data" && !query.trim()} />
              </div>
            </section>
          </SettingsPage>

          <SettingsPage id="agents" active={query.trim() ? "search" : page}>
            <h3>Agents</h3>
            <AgentsSettings
              active={page === "agents" && !query.trim()}
              requestedTab={agentSubtab}
              onOpenData={() => setPage("data")}
            />
          </SettingsPage>

          <SettingsPage id="updates" active={query.trim() ? "search" : page}>
            <h3>Updates &amp; About</h3>
            <div className="set-about">
              <BrandMark size={56} />
              <div>
                <div className="set-about-name">Suivelle</div>
                <div className="set-about-tag">A universe for your thoughts.</div>
                <div className="set-hint">{VERSION ? `Version ${VERSION}. ` : ""}Your notes and data stay on this computer.</div>
              </div>
            </div>
            <UpdatesSection />
            <SettingsSection title="Help" icon="note" hint="A starting point, and what to send if something breaks.">
              <Row title="Startup wizard" hint="Walk through appearance, key shortcuts, and optional local agent setup again.">
                <button
                  type="button"
                  className="btn"
                  data-search-id="startup-wizard"
                  onClick={() => close(() => useStartupWizard.getState().show({ firstRun: false }))}
                >
                  Run startup wizard
                </button>
              </Row>
              <Row
                title="Getting started"
                badge={workspace ? `Workspace: ${workspace.name}` : undefined}
                hint="Add a fresh copy of the introductory checklist to your current workspace."
              >
                <button
                  type="button"
                  className="btn"
                  data-search-id="getting-started"
                  disabled={!workspaceId || READ_ONLY || creatingStarter}
                  onClick={() => void addGettingStarted()}
                >
                  {creatingStarter ? "Creating…" : "Add Getting started page"}
                </button>
              </Row>
              <Row title="Diagnostic report" hint="Versions, storage sizes and the recent log, to attach to a bug report. It never includes your notes.">
                <span data-search-id="diagnostics"><DiagnosticsButton /></span>
              </Row>
            </SettingsSection>
            {starterError && <p className="field-error" role="alert">{starterError}</p>}
          </SettingsPage>

          {import.meta.env.DEV && (
            <SettingsPage id="dev" active={query.trim() ? "search" : page}>
              <h3>Developer</h3>
              <DevSection version={VERSION} />
            </SettingsPage>
          )}
        </div>
      </div>
    </>
  );
}

/** Preferences, one dialog. Opened from the sidebar, the palette, or Ctrl/Cmd+,. */
export function SettingsDialog() {
  const open = useSettingsDialog((s) => s.open);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    syncDialog(d, open);
  }, [open]);
  // Hold and drag empty space to scroll, with easing and momentum, as in Octopolis.
  useEffect(() => (ref.current ? installDragScroll(ref.current) : undefined), []);

  return (
    <dialog
      ref={ref}
      className="palette settings"
      aria-label="Settings"
      onClose={(e) => { if (e.target === e.currentTarget) useSettingsDialog.getState().hide(); }}
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); useSettingsDialog.getState().requestClose(); }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useSettingsDialog.getState().requestClose();
      }}
    >
      {open && <SettingsBody />}
    </dialog>
  );
}
