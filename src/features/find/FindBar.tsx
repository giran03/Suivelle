import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { useActiveEditor } from "../../stores/activeEditor";
import { useWorkspace } from "../../stores/workspace";
import { clearFind, getFind, replaceAll, replaceCurrent, setFind, stepFind, revealCurrent } from "../editor/extensions/find";
import { findTextMatches } from "../find/match";
import "./find.css";

import { useFindBar } from "./store";
export { useFindBar } from "./store";

/** Find (and replace) inside the open page. Ctrl/Cmd+F opens it, Ctrl/Cmd+H opens it with replace. */
export function FindBar() {
  const open = useFindBar((s) => s.open);
  const editor = useActiveEditor((s) => s.editor);
  // The bar belongs to one page's editor: when the page changes or closes it closes.
  useEffect(() => {
    if (open && !editor) useFindBar.getState().hide();
  }, [open, editor]);
  if (!open || !editor) return null;
  return <FindBarBody />;
}

function clearTitleHighlight() {
  for (const el of document.querySelectorAll<HTMLElement>(".page-title[data-find-title]")) {
    delete el.dataset.findTitle;
  }
}

function FindBarBody() {
  const editor = useActiveEditor((s) => s.editor)!;
  const pageTitle = useWorkspace((s) => s.selectedPage?.title ?? "");
  const pageId = useWorkspace((s) => s.selectedPageId);
  const showReplace = useFindBar((s) => s.replace);
  const nonce = useFindBar((s) => s.nonce);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [fuzzy, setFuzzy] = useState(false);
  const [titleIndex, setTitleIndex] = useState<number | null>(null);
  const [, tick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const debounceTimer = useRef(0);
  const locked = useWorkspace((s) => !!s.selectedPage?.locked);
  const editable = editor.isEditable && !locked;

  const titleMatches = useMemo(
    () => (query ? findTextMatches(pageTitle, query, { caseSensitive, wholeWord, fuzzy }) : []),
    [pageTitle, query, caseSensitive, wholeWord, fuzzy],
  );

  // Start from whatever text is selected, as people expect.
  useEffect(() => {
    window.clearTimeout(debounceTimer.current);
    const { from, to, empty } = editor.state.selection;
    const picked = !empty && to - from < 200 ? editor.state.doc.textBetween(from, to, " ") : "";
    if (picked && !picked.includes("\n")) {
      setQuery(picked);
      applyOptions({ query: picked });
    } else if (query) {
      applyOptions({ query });
    }
    input.current?.focus();
    input.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);

  useEffect(() => () => window.clearTimeout(debounceTimer.current), []);

  // Re-render when the document's find state changes so the count stays right while typing in the page.
  useEffect(() => {
    let prev = getFind(editor);
    const on = () => {
      const next = getFind(editor);
      if (next !== prev) {
        prev = next;
        tick((n) => n + 1);
      }
    };
    editor.on("transaction", on);
    return () => {
      editor.off("transaction", on);
    };
  }, [editor]);

  // Reset active title index when page changes.
  useEffect(() => {
    setTitleIndex(null);
    clearTitleHighlight();
  }, [pageId]);

  // Closing leaves the page clean: no highlights, and the caret where it was.
  useEffect(
    () => () => {
      clearFind(editor);
      clearTitleHighlight();
    },
    [editor],
  );

  const state = getFind(editor);
  const editorTotal = state.matches.length;
  const total = titleMatches.length + editorTotal;
  const none = query.length > 0 && total === 0;

  // Keep titleIndex valid when matches change.
  const activeTitleIdx =
    titleIndex !== null && titleIndex < titleMatches.length ? titleIndex : null;
  const currentNumber =
    activeTitleIdx !== null
      ? activeTitleIdx + 1
      : editorTotal > 0 && state.index >= 0
        ? titleMatches.length + state.index + 1
        : 0;

  // Reflect title match highlight on .page-title without stealing focus.
  useEffect(() => {
    clearTitleHighlight();
    if (!query || titleMatches.length === 0) return;
    const el = document.querySelector<HTMLElement>(".page-title");
    if (!el) return;
    el.dataset.findTitle = activeTitleIdx !== null ? "current" : "match";
    if (activeTitleIdx !== null) {
      const reduced =
        document.documentElement.dataset.motion === "reduced" ||
        !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      el.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    }
  }, [query, titleMatches.length, activeTitleIdx]);

  const applyOptions = (patch: { query?: string; caseSensitive?: boolean; wholeWord?: boolean; fuzzy?: boolean }) => {
    const nextQ = patch.query ?? query;
    const nextCs = patch.caseSensitive ?? caseSensitive;
    const nextWw = patch.wholeWord ?? wholeWord;
    const nextFz = patch.fuzzy ?? fuzzy;
    const nextTitle = nextQ ? findTextMatches(pageTitle, nextQ, { caseSensitive: nextCs, wholeWord: nextWw, fuzzy: nextFz }) : [];
    if (nextTitle.length > 0) {
      setTitleIndex(0);
      setFind(editor, { ...patch, index: -1 });
    } else {
      setTitleIndex(null);
      setFind(editor, patch);
      revealCurrent(editor);
    }
  };

  const step = useCallback(
    (dir: 1 | -1) => {
      if (total === 0) return;
      if (titleMatches.length === 0) {
        setTitleIndex(null);
        stepFind(editor, dir);
        return;
      }
      if (editorTotal === 0) {
        const cur = activeTitleIdx ?? 0;
        const next = (cur + dir + titleMatches.length) % titleMatches.length;
        setTitleIndex(next);
        return;
      }
      // Combined sequence: [0..titleMatches.length-1] are title, [titleMatches.length..total-1] are editor.
      const currentGlobal =
        activeTitleIdx !== null
          ? activeTitleIdx
          : titleMatches.length + Math.max(0, state.index);
      const nextGlobal = (currentGlobal + dir + total) % total;
      if (nextGlobal < titleMatches.length) {
        setTitleIndex(nextGlobal);
        setFind(editor, { index: -1 });
      } else {
        setTitleIndex(null);
        setFind(editor, { index: nextGlobal - titleMatches.length });
        revealCurrent(editor);
      }
    },
    [total, titleMatches.length, editorTotal, activeTitleIdx, state.index, editor],
  );

  const close = useCallback(() => {
    useFindBar.getState().hide();
    if (!editor.isDestroyed) editor.commands.focus();
  }, [editor]);

  // Support F3 / Shift+F3 anywhere on the page while FindBar is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F3" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        step(e.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [step]);

  return (
    <div className="find-bar" role="search" aria-label="Find in page">
      <div className="find-row">
        <Icon name="search" size={14} />
        <input
          ref={input}
          value={query}
          placeholder="Find in page"
          aria-label="Find in page"
          aria-invalid={none}
          spellCheck={false}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            window.clearTimeout(debounceTimer.current);
            debounceTimer.current = window.setTimeout(() => {
              applyOptions({ query: val });
            }, 90);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (debounceTimer.current) {
                window.clearTimeout(debounceTimer.current);
                debounceTimer.current = 0;
                applyOptions({ query });
              }
              step(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
        />
        <span className={`find-count${none ? " none" : ""}`} aria-live="polite">
          {query ? (total ? `${currentNumber} of ${total}` : "No matches") : ""}
        </span>
        <span className="find-sep" aria-hidden="true" />
        <button
          type="button"
          className={`icon-btn${caseSensitive ? " on" : ""}`}
          aria-label="Match case"
          aria-pressed={caseSensitive}
          title="Match case"
          onClick={() => {
            const next = !caseSensitive;
            setCaseSensitive(next);
            applyOptions({ caseSensitive: next });
          }}
        >
          <span className="find-aa">Aa</span>
        </button>
        <button
          type="button"
          className={`icon-btn${wholeWord ? " on" : ""}`}
          aria-label="Whole word"
          aria-pressed={wholeWord}
          title="Whole word"
          onClick={() => {
            const next = !wholeWord;
            setWholeWord(next);
            applyOptions({ wholeWord: next });
          }}
        >
          <span className="find-aa find-word">ab</span>
        </button>
        <button
          type="button"
          className={`icon-btn${fuzzy ? " on" : ""}`}
          aria-label="Fuzzy search"
          aria-pressed={fuzzy}
          title="Fuzzy search"
          onClick={() => {
            const next = !fuzzy;
            setFuzzy(next);
            applyOptions({ fuzzy: next });
          }}
        >
          <svg className="find-fuzzy-icon" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <path d="M2 5.2C3.2 3.5 4.8 3.5 6 5.2C7.2 6.9 8.8 6.9 10 5.2C10.7 4.2 11.4 3.8 12 3.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M2 9.4C3.2 7.7 4.8 7.7 6 9.4C7.2 11.1 8.8 11.1 10 9.4C10.7 8.4 11.4 8 12 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
        <span className="find-sep" aria-hidden="true" />
        <button
          type="button"
          className="icon-btn"
          aria-label="Previous match"
          title="Previous (Shift+Enter / Shift+F3)"
          disabled={!total}
          onClick={() => step(-1)}
        >
          <Icon name="arrowUp" size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Next match"
          title="Next (Enter / F3)"
          disabled={!total}
          onClick={() => step(1)}
        >
          <Icon name="arrowDown" size={14} />
        </button>
        {editable && (
          <button
            type="button"
            className={`icon-btn${showReplace ? " on" : ""}`}
            aria-label="Show replace"
            aria-pressed={showReplace}
            title="Replace (Ctrl+H)"
            onClick={() => useFindBar.setState({ replace: !showReplace })}
          >
            <Icon name="edit" size={14} />
          </button>
        )}
        <button type="button" className="icon-btn" aria-label="Close find" title="Close (Esc)" onClick={close}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {showReplace && editable && (
        <div className="find-row">
          <Icon name="edit" size={14} />
          <input
            value={replacement}
            placeholder="Replace with"
            aria-label="Replace with"
            spellCheck={false}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !fuzzy) {
                e.preventDefault();
                replaceCurrent(editor, replacement);
              } else if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
            }}
          />
          <button
            type="button"
            className="btn"
            disabled={!editorTotal || fuzzy}
            title={fuzzy ? "Replace is unavailable in fuzzy mode" : "Replace current match"}
            onClick={() => replaceCurrent(editor, replacement)}
          >
            Replace
          </button>
          <button
            type="button"
            className="btn"
            disabled={!editorTotal || fuzzy}
            title={fuzzy ? "Replace is unavailable in fuzzy mode" : "Replace all matches"}
            onClick={() => {
              const n = replaceAll(editor, replacement);
              if (n) useWorkspace.getState().notify(`Replaced ${n} ${n === 1 ? "match" : "matches"}`);
            }}
          >
            All
          </button>
        </div>
      )}
    </div>
  );
}
