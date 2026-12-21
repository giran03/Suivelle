import { useEffect, useState } from "react";
import { Icon } from "../../../components/Icon";
import type { CanvasItem } from "../../../types";

interface QuestionMeta {
  options?: string[];
  multiSelect?: boolean;
  blocking?: boolean;
  status?: "open" | "resolved" | "dismissed";
  answer?: string | null;
}

function parseMeta(raw?: string): QuestionMeta {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as QuestionMeta;
  } catch {
    return {};
  }
}

export function CanvasQuestionNode({
  item,
  readOnly,
  onAnswer,
}: {
  item: CanvasItem;
  readOnly: boolean;
  onAnswer: (item: CanvasItem, answer: string, status: "open" | "resolved" | "dismissed") => Promise<void> | void;
}) {
  const meta = parseMeta(item.metaJson);
  const options = Array.isArray(meta.options) ? meta.options : [];
  const multi = !!meta.multiSelect;
  const resolved = meta.status === "resolved" || meta.status === "dismissed";
  const [draft, setDraft] = useState(meta.answer ?? "");
  const [picked, setPicked] = useState<string[]>(() =>
    meta.answer && multi ? meta.answer.split(",").map((s) => s.trim()).filter(Boolean) : meta.answer ? [meta.answer] : [],
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraft(meta.answer ?? "");
  }, [meta.answer]);

  const submit = async (val: string, status: "open" | "resolved" | "dismissed" = "resolved") => {
    if (readOnly || busy) return;
    setBusy(true);
    try {
      await onAnswer(item, val, status);
    } finally {
      setBusy(false);
    }
  };

  const toggleOption = (opt: string) => {
    if (readOnly || busy) return;
    if (!multi) {
      setPicked([opt]);
      setDraft(opt);
      void submit(opt, "resolved");
      return;
    }
    const next = picked.includes(opt) ? picked.filter((x) => x !== opt) : [...picked, opt];
    setPicked(next);
    setDraft(next.join(", "));
  };

  return (
    <div className={`cv-question${resolved ? " is-resolved" : ""}`}>
      <div className="cv-q-head" title="Drag to move">
        <span className="cv-item-grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
        <span className="cv-q-badge">
          <Icon name={item.authorKind === "agent" ? "agent" : "comment"} size={12} />
          {item.authorKind === "agent" && item.authorName ? item.authorName : "Question"}
        </span>
        {meta.blocking && !resolved && <span className="cv-q-flag">Blocking</span>}
        {resolved && <span className="cv-q-done">Resolved</span>}
      </div>
      <p className="cv-q-prompt">{item.text || "Question"}</p>
      {options.length > 0 && (
        <div className="cv-q-options" role="group" aria-label="Quick replies">
          {options.map((opt) => {
            const active = picked.includes(opt) || meta.answer === opt;
            return (
              <button
                key={opt}
                type="button"
                className={`cv-q-chip${active ? " on" : ""}`}
                disabled={readOnly || busy}
                onClick={() => toggleOption(opt)}
              >
                {opt}
              </button>
            );
          })}
        </div>
      )}
      {!readOnly && (
        <div className="cv-q-reply">
          <input
            type="text"
            value={draft}
            placeholder={resolved ? "Update answer…" : "Type a reply…"}
            aria-label="Answer question"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && draft.trim()) {
                e.preventDefault();
                void submit(draft.trim(), "resolved");
              }
            }}
          />
          <button
            type="button"
            className="btn cv-q-send"
            disabled={busy || !draft.trim()}
            onClick={() => void submit(draft.trim(), "resolved")}
          >
            {resolved ? "Update" : "Reply"}
          </button>
        </div>
      )}
      {readOnly && meta.answer && <p className="cv-q-answer">Answer: {meta.answer}</p>}
    </div>
  );
}
