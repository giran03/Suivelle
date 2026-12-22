import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { Page, TemplateInfo } from "../../types";
import { PageGlyph } from "../pages/PageGlyph";
import { applyPageTemplate, createFromPageTemplate, listPageTemplates } from "./pageTemplates";
import { syncDialog } from "../../lib/dialog";
import { useTemplateGallery } from "./store";
import "./templates.css";

export { useTemplateGallery } from "./store";

type FilterTab = "all" | "mine" | "starters";

const ICONS: Record<string, IconName> = {
  project_manager: "timeline",
  task_tracker: "todo",
  software_project: "code",
  reading_list: "bullet",
  crm: "mail",
  content_calendar: "calendar",
  expense_tracker: "chart",
  job_search: "todo",
  inventory: "layers",
  recipes: "image",
  meeting_notes: "clock",
  habit_tracker: "todo",
  goals_okrs: "timeline",
};

const TONES: Record<string, string> = {
  project_manager: "var(--tone-blue)",
  task_tracker: "var(--tone-green)",
  software_project: "var(--tone-violet)",
  reading_list: "var(--tone-orange)",
  crm: "var(--tone-blue)",
  content_calendar: "var(--tone-violet)",
  expense_tracker: "var(--tone-green)",
  job_search: "var(--tone-orange)",
  inventory: "var(--tone-gray)",
  recipes: "var(--tone-red)",
  meeting_notes: "var(--tone-blue)",
  habit_tracker: "var(--tone-green)",
  goals_okrs: "var(--tone-orange)",
};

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
        t.databases.some((db) => db.toLowerCase().includes(normalizedQuery)),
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

  const pick = async (id: string) => {
    setBusy(id);
    setError(null);
    useTemplateGallery.getState().setBusy(true);
    const message =
      workspaceId && useWorkspace.getState().workspace?.id !== workspaceId
        ? "The workspace changed. Open the template picker again."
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
  const starterCount = templates?.length ?? 0;
  const totalCount = mineCount + starterCount;
  const showMineSection = tab === "all" || tab === "mine";
  const showStarterSection = tab === "all" || tab === "starters";
  const visibleMineCount = showMineSection ? (filteredMine?.length ?? 0) : 0;
  const visibleStarterCount = showStarterSection ? (filteredStarters?.length ?? 0) : 0;
  const loaded = templates !== null && mine !== null;
  const noMatches = loaded && normalizedQuery.length > 0 && visibleMineCount === 0 && visibleStarterCount === 0;

  return (
    <div className="tpl-gallery">
      <header className="tpl-gallery-head">
        <div className="tpl-gallery-title-row">
          <div className="tpl-gallery-title-group">
            <h2>{targetPageId ? "Pick a template" : "New from template"}</h2>
            <p className="tpl-gallery-subtitle">
              {targetPageId
                ? "Apply one of your saved templates to this page, or start a new workspace setup from a starter."
                : "Start from a saved page template or spin up a ready-made setup with linked databases and views."}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" disabled={!!busy} onClick={hide}>
            <Icon name="close" />
          </button>
        </div>

        <div className="tpl-gallery-controls">
          <div className="tpl-tabs" role="tablist" aria-label="Template categories">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "all"}
              className={`tpl-tab${tab === "all" ? " on" : ""}`}
              onClick={() => setTab("all")}
            >
              <span>All</span>
              {loaded && <span className="tpl-tab-count">{totalCount}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "mine"}
              className={`tpl-tab${tab === "mine" ? " on" : ""}`}
              onClick={() => setTab("mine")}
            >
              <span>Your templates</span>
              {mine && <span className="tpl-tab-count">{mineCount}</span>}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "starters"}
              className={`tpl-tab${tab === "starters" ? " on" : ""}`}
              onClick={() => setTab("starters")}
            >
              <span>Starters</span>
              {templates && <span className="tpl-tab-count">{starterCount}</span>}
            </button>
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

      <div className="tpl-gallery-body">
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

            {showStarterSection && (!normalizedQuery || (filteredStarters?.length ?? 0) > 0) && (
              <section className="tpl-group" aria-label={targetPageId ? "Create from a starter" : "Starters"}>
                <div className="tpl-group-head">
                  <h3 className="tpl-group-title">{targetPageId ? "Create from a starter" : "Starters"}</h3>
                  <p className="tpl-group-hint">
                    {targetPageId
                      ? "Creates new pages and databases; your empty page stays where it is."
                      : "Each starter creates new pages and databases you can rename, extend, or delete."}
                  </p>
                </div>

                <ul className="tpl-grid" aria-busy={!templates}>
                  {!templates &&
                    [0, 1, 2, 3, 4, 5].map((i) => <li key={i} className="tpl-skeleton" aria-hidden="true" />)}
                  {filteredStarters?.map((t) => (
                    <li key={t.id} className="tpl-grid-item">
                      <button
                        type="button"
                        className={`tpl-gcard${busy === t.id ? " is-busy" : ""}`}
                        style={{ "--tpl-tone": TONES[t.id] ?? "var(--accent-ui)" } as React.CSSProperties}
                        disabled={busy !== null}
                        onClick={() => void pick(t.id)}
                      >
                        <div className="tpl-gcard-top">
                          <span className="tpl-icon-badge" aria-hidden="true">
                            <Icon name={ICONS[t.id] ?? "page"} size={18} />
                          </span>
                          {busy === t.id && <span className="tpl-busy-pill">Creating…</span>}
                        </div>
                        <div className="tpl-gcard-copy">
                          <span className="tpl-gcard-title">{t.name}</span>
                          <span className="tpl-gcard-desc">{t.blurb}</span>
                        </div>
                        {t.databases.length > 0 && (
                          <div className="tpl-pills" aria-label="Included databases">
                            {t.databases.map((db) => (
                              <span key={db} className="tpl-pill">
                                {db}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      <footer className="tpl-gallery-foot">
        <label className="check-row">
          <input type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} />
          <span>Add a few example records</span>
        </label>
        <span className="tpl-foot-hint">Esc to close</span>
      </footer>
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
