import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, isIconName, type IconName } from "../../components/Icon";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { Page, TemplateInfo } from "../../types";
import { PageGlyph } from "../pages/PageGlyph";
import { applyPageStarter, applyPageTemplate, createFromPageTemplate, listPageTemplates } from "./pageTemplates";
import { syncDialog } from "../../lib/dialog";
import { useTemplateGallery } from "./store";
import { TemplatePreviewBody } from "./TemplatePreview";
import "./templates.css";

export { useTemplateGallery } from "./store";

type FilterTab = "all" | "mine" | TemplateInfo["category"];

const SHELVES: { id: TemplateInfo["category"]; label: string; hint: string }[] = [
  { id: "work", label: "Work", hint: "Databases, a dashboard and often a calendar, already linked together." },
  { id: "life", label: "Home and study", hint: "The same kind of setup, for everything outside work." },
  { id: "pages", label: "Pages", hint: "One page to write in, with the headings in place." },
];

const iconOf = (t: TemplateInfo): IconName => (isIconName(t.icon) ? t.icon : "page");
const toneOf = (t: TemplateInfo) => ({ "--tpl-tone": `var(--tone-${t.tone})` }) as React.CSSProperties;
/** What a starter makes, in the order the preview shows it. */
const partsOf = (t: TemplateInfo) => [...(t.dashboard ? ["Dashboard"] : []), ...t.databases, ...(t.calendar ? [t.calendar] : [])];

function GalleryBody() {
  const targetPageId = useTemplateGallery((s) => s.targetPageId);
  const workspaceId = useTemplateGallery((s) => s.workspaceId);
  const targetEditor = useTemplateGallery((s) => s.targetEditor);
  const [templates, setTemplates] = useState<TemplateInfo[] | null>(null);
  const [mine, setMine] = useState<Page[] | null>(null);
  const [sample, setSample] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<FilterTab>("all");
  const [chosen, setChosen] = useState<TemplateInfo | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrolledTo = useRef(0);
  const createFromTemplate = useWorkspace((s) => s.createFromTemplate);
  const hide = useTemplateGallery((s) => s.hide);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    ipc
      .templateList()
      .then((t) => !cancelled && setTemplates(t))
      .catch((e) => !cancelled && setError(toAppError(e).message));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    listPageTemplates()
      .then((t) => !cancelled && setMine(t))
      .catch(() => !cancelled && setMine([]));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (templates && mine) searchRef.current?.focus();
  }, [templates, mine]);

  const normalizedQuery = query.trim().toLowerCase();

  const filteredMine = useMemo(() => {
    if (!mine) return null;
    if (!normalizedQuery) return mine;
    return mine.filter((t) => (t.title || "Untitled").toLowerCase().includes(normalizedQuery));
  }, [mine, normalizedQuery]);

  const filteredStarters = useMemo(() => {
    if (!templates) return null;
    if (!normalizedQuery) return templates;
    return templates.filter(
      (t) =>
        t.name.toLowerCase().includes(normalizedQuery) ||
        t.blurb.toLowerCase().includes(normalizedQuery) ||
        partsOf(t).some((part) => part.toLowerCase().includes(normalizedQuery)),
    );
  }, [templates, normalizedQuery]);

  const pickMine = async (id: string) => {
    setBusy(id);
    setError(null);
    useTemplateGallery.getState().setBusy(true);
    const message =
      targetPageId && workspaceId
        ? await applyPageTemplate(id, targetPageId, workspaceId, targetEditor)
        : await createFromPageTemplate(id);
    useTemplateGallery.getState().setBusy(false);
    if (message) {
      setError(message);
      setBusy(null);
    } else {
      hide();
      if (targetEditor && !targetEditor.isDestroyed) {
        requestAnimationFrame(() => {
          if (!targetEditor.isDestroyed && targetEditor.isEditable) targetEditor.commands.focus("end");
        });
      }
    }
  };

  /** A page starter fills the page the gallery was opened for; everything else makes pages of its own. */
  const fills = (t: TemplateInfo) => t.pageOnly && !!targetPageId && !!workspaceId;

  const look = (t: TemplateInfo) => {
    scrolledTo.current = bodyRef.current?.scrollTop ?? 0;
    setError(null);
    setChosen(t);
  };
  const goBack = () => {
    const id = chosen?.id;
    setChosen(null);
    setError(null);
    // The list returns where it was, on the card that was open.
    requestAnimationFrame(() => {
      if (bodyRef.current) bodyRef.current.scrollTop = scrolledTo.current;
      document.getElementById(`tpl-card-${id}`)?.focus({ preventScroll: true });
    });
  };

  const pick = async (t: TemplateInfo) => {
    const id = t.id;
    setBusy(id);
    setError(null);
    useTemplateGallery.getState().setBusy(true);
    const message =
      workspaceId && useWorkspace.getState().workspace?.id !== workspaceId
        ? "The workspace changed. Open the template picker again."
        : fills(t)
          ? await applyPageStarter(id, targetPageId!, workspaceId!, targetEditor)
          : await createFromTemplate(id, sample);
    useTemplateGallery.getState().setBusy(false);
    if (message) {
      setError(message);
      setBusy(null);
    } else {
      hide();
    }
  };

  const mineCount = mine?.length ?? 0;
  const showMineSection = tab === "all" || tab === "mine";
  const shelves = SHELVES.filter((c) => tab === "all" || tab === c.id).map((c) => ({ ...c, items: filteredStarters?.filter((t) => t.category === c.id) ?? null }));
  // An empty page was opened to write in, so the pages that can fill it come first.
  if (targetPageId) shelves.sort((a, b) => Number(b.id === "pages") - Number(a.id === "pages"));
  const visibleMineCount = showMineSection ? (filteredMine?.length ?? 0) : 0;
  const visibleStarterCount = shelves.reduce((n, c) => n + (c.items?.length ?? 0), 0);
  const tabs: { id: FilterTab; label: string; count: number | null }[] = [
    { id: "all", label: "All", count: templates && mine ? templates.length + mineCount : null },
    { id: "mine", label: "Your templates", count: mine ? mineCount : null },
    ...SHELVES.map((c) => ({ id: c.id, label: c.label, count: templates ? templates.filter((t) => t.category === c.id).length : null })),
  ];
  const loaded = templates !== null && mine !== null;
  const noMatches = loaded && normalizedQuery.length > 0 && visibleMineCount === 0 && visibleStarterCount === 0;

  if (chosen) {
    return (
      <div className="tpl-gallery" style={toneOf(chosen)}>
        <header className="tpl-gallery-head">
          <div className="tpv-head">
            <button type="button" className="icon-btn" aria-label="Back to all templates" title="Back to all templates" disabled={!!busy} onClick={goBack}>
              <Icon name="back" />
            </button>
            <span className="tpl-icon-badge" aria-hidden="true">
              <Icon name={iconOf(chosen)} size={18} />
            </span>
            <div className="tpl-gallery-title-group">
              <h2>{chosen.name}</h2>
              <p className="tpl-gallery-subtitle">{chosen.blurb}</p>
            </div>
            <button type="button" className="icon-btn" aria-label="Close" disabled={!!busy} onClick={hide}>
              <Icon name="close" />
            </button>
          </div>
        </header>
        <TemplatePreviewBody key={chosen.id} info={chosen} />
        <footer className="tpl-gallery-foot">
          {error ? (
            <p className="field-error tpl-gallery-error" role="alert">
              {error}
            </p>
          ) : chosen.pageOnly ? (
            <span className="tpl-foot-hint">{fills(chosen) ? "Fills this page and keeps its title." : "Makes one new page."}</span>
          ) : (
            <label className="check-row">
              <input type="checkbox" checked={sample} disabled={!!busy} onChange={(e) => setSample(e.target.checked)} />
              <span>Include the example records{chosen.calendar ? " and events" : ""}</span>
            </label>
          )}
          {/* biome-ignore lint/a11y/noAutofocus: opening a template puts Enter on using it */}
          <button type="button" className="btn primary" autoFocus disabled={!!busy} onClick={() => void pick(chosen)}>
            {busy ? "Creating…" : fills(chosen) ? "Use on this page" : "Use template"}
          </button>
        </footer>
      </div>
    );
  }

  return (
    <div className="tpl-gallery">
      <header className="tpl-gallery-head">
        <div className="tpl-gallery-title-row">
          <div className="tpl-gallery-title-group">
            <h2>{targetPageId ? "Pick a template" : "New from template"}</h2>
            <p className="tpl-gallery-subtitle">
              {targetPageId
                ? "Fill this page from a template, or make a new setup beside it."
                : "Pick one to see it filled with examples. Nothing is made until you choose to use it."}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" disabled={!!busy} onClick={hide}>
            <Icon name="close" />
          </button>
        </div>

        <div className="tpl-gallery-controls">
          <div className="tpl-tabs" role="group" aria-label="Template categories">
            {tabs.map((t) => (
              <button key={t.id} type="button" className={`tpl-tab${tab === t.id ? " on" : ""}`} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
                <span>{t.label}</span>
                {t.count !== null && <span className="tpl-tab-count">{t.count}</span>}
              </button>
            ))}
          </div>

          <div className="tpl-search-wrap">
            <span className="tpl-search-icon" aria-hidden="true">
              <Icon name="search" size={14} />
            </span>
            <input
              ref={searchRef}
              type="search"
              className="tpl-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search templates…"
              aria-label="Search templates"
            />
            {query && (
              <button
                type="button"
                className="tpl-search-clear"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="tpl-gallery-body" ref={bodyRef}>
        {error && (
          <p className="field-error tpl-gallery-error" role="alert">
            {error}
          </p>
        )}

        {noMatches ? (
          <div className="tpl-no-results">
            <Icon name="search" size={20} />
            <p>No templates match “{query}”.</p>
            <button type="button" className="btn ghost" onClick={() => setQuery("")}>
              Clear search
            </button>
          </div>
        ) : (
          <>
            {showMineSection && (tab === "mine" || !normalizedQuery || (filteredMine?.length ?? 0) > 0) && (
              <section className="tpl-group" aria-label={targetPageId ? "Apply page template here" : "Your page templates"}>
                <div className="tpl-group-head">
                  <h3 className="tpl-group-title">{targetPageId ? "Apply page template here" : "Your page templates"}</h3>
                  {mine && mine.length > 0 && <span className="tpl-group-hint">{mine.length} saved</span>}
                </div>

                {mine && mine.length === 0 && (
                  <div className="tpl-mine-empty">
                    <Icon name="layers" size={15} />
                    <span>Save any page as a template from its menu in the sidebar, and it will appear here.</span>
                  </div>
                )}

                {filteredMine && filteredMine.length > 0 && (
                  <ul className="tpl-grid" aria-busy={!mine}>
                    {filteredMine.map((t) => (
                      <li key={t.id} className="tpl-grid-item">
                        <button
                          type="button"
                          className={`tpl-gcard tpl-gcard-mine${busy === t.id ? " is-busy" : ""}`}
                          disabled={busy !== null}
                          onClick={() => void pickMine(t.id)}
                        >
                          <div className="tpl-gcard-top">
                            <span className="tpl-icon-badge mine">
                              <PageGlyph page={t} size={18} />
                            </span>
                            {busy === t.id && <span className="tpl-busy-pill">Creating…</span>}
                          </div>
                          <div className="tpl-gcard-copy">
                            <span className="tpl-gcard-title">{t.title || "Untitled"}</span>
                            <span className="tpl-gcard-meta">{targetPageId ? "Apply to this page" : "Page template"}</span>
                          </div>
                        </button>
                        <button
                          type="button"
                          className="icon-btn tpl-edit-btn"
                          aria-label={`Edit the template ${t.title || "Untitled"}`}
                          title="Edit this template"
                          disabled={busy !== null}
                          onClick={() => {
                            hide();
                            void useWorkspace.getState().selectPage(t.id);
                          }}
                        >
                          <Icon name="edit" size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {shelves
              .filter((c) => !c.items || c.items.length > 0)
              .map((c) => (
                <section key={c.id} className="tpl-group" aria-label={c.label}>
                  <div className="tpl-group-head">
                    <h3 className="tpl-group-title">{c.label}</h3>
                    <p className="tpl-group-hint">{c.id === "pages" && targetPageId ? "Fills this page. Its title stays." : c.hint}</p>
                  </div>
                  <ul className="tpl-grid" aria-busy={!c.items}>
                    {!c.items && [0, 1, 2].map((i) => <li key={i} className="tpl-skeleton" aria-hidden="true" />)}
                    {c.items?.map((t) => (
                      <li key={t.id} className="tpl-grid-item">
                        <button type="button" id={`tpl-card-${t.id}`} className="tpl-gcard" style={toneOf(t)} disabled={busy !== null} onClick={() => look(t)}>
                          <span className="tpl-gcard-top">
                            <span className="tpl-icon-badge" aria-hidden="true">
                              <Icon name={iconOf(t)} size={18} />
                            </span>
                            <span className="tpl-gcard-title">{t.name}</span>
                          </span>
                          <span className="tpl-gcard-desc">{t.blurb}</span>
                          {!t.pageOnly && <span className="tpl-gcard-meta">{partsOf(t).join(" · ")}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
          </>
        )}
      </div>
    </div>
  );
}

export function TemplateGallery() {
  const open = useTemplateGallery((s) => s.open);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    syncDialog(d, open);
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="palette tpl-dialog tpl-gallery-dialog"
      aria-label="New from template"
      onClose={() => useTemplateGallery.getState().hide()}
      onCancel={(e) => {
        e.preventDefault();
        useTemplateGallery.getState().hide();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useTemplateGallery.getState().hide();
      }}
    >
      {open && <GalleryBody />}
    </dialog>
  );
}
