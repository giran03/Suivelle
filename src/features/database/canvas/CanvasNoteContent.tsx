import type { ReactNode } from "react";

function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("`")) {
      out.push(<code key={`${keyPrefix}-c${idx++}`}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("**")) {
      out.push(<strong key={`${keyPrefix}-b${idx++}`}>{tok.slice(2, -2)}</strong>);
    } else {
      out.push(<em key={`${keyPrefix}-i${idx++}`}>{tok.slice(1, -1)}</em>);
    }
    last = re.lastIndex;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

/** Safe, lightweight Markdown renderer for canvas notes (pure React elements, no HTML injection). */
export function CanvasNoteContent({
  text,
  authorName,
  authorKind,
  isLabel = false,
}: {
  text: string;
  authorName?: string;
  authorKind?: string;
  isLabel?: boolean;
}) {
  const lines = text.split(/\r?\n/);
  return (
    <div className={`cv-note-rich${isLabel ? " is-label" : ""}`}>
      {!isLabel && authorKind === "agent" && authorName && (
        <span className="cv-author-pill" title={`Added by ${authorName}`}>
          {authorName}
        </span>
      )}
      {text ? (
        <div className="cv-note-lines">
          {lines.map((line, i) => {
            if (line.startsWith("### ")) return <h4 key={i}>{renderInline(line.slice(4), `h3-${i}`)}</h4>;
            if (line.startsWith("## ")) return <h3 key={i}>{renderInline(line.slice(3), `h2-${i}`)}</h3>;
            if (line.startsWith("# ")) return <h2 key={i}>{renderInline(line.slice(2), `h1-${i}`)}</h2>;
            if (/^[-*]\s+\[[ xX]\]\s+/.test(line)) {
              const checked = /^[-*]\s+\[[xX]\]/.test(line);
              return (
                <div key={i} className="cv-md-check">
                  <span aria-hidden="true">{checked ? "☑" : "☐"}</span>
                  <span>{renderInline(line.replace(/^[-*]\s+\[[ xX]\]\s+/, ""), `chk-${i}`)}</span>
                </div>
              );
            }
            if (/^[-*]\s+/.test(line)) {
              return (
                <div key={i} className="cv-md-li">
                  <span aria-hidden="true">•</span>
                  <span>{renderInline(line.slice(2), `li-${i}`)}</span>
                </div>
              );
            }
            return (
              <p key={i} className="cv-md-p">
                {line ? renderInline(line, `p-${i}`) : "\u00A0"}
              </p>
            );
          })}
        </div>
      ) : (
        <p className="cv-note-text">
          <span className="cell-placeholder">Double-click to write</span>
        </p>
      )}
    </div>
  );
}
