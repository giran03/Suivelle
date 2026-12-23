import { useState, type ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { toAppError } from "../../lib/ipc";
import { openExternalLink } from "../../lib/links";
import { useWorkspace } from "../../stores/workspace";
import type { Widget } from "../../types";
import { useDashboardInfo } from "./context";
import { openFrom } from "./openFrom";
import { usePage } from "./usePage";

const PAGE_LINK = /^suivelle:\/\/page\/([\w-]+)$/;
const INLINE = /(`[^`\n]+`)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|(?<![\w])_([^_\n]+)_(?![\w])|\[([^\]\n]*)\]\(([^)\s]+)\)|((?:https?:\/\/|mailto:|suivelle:\/\/page\/)[^\s<>()\]]*[^\s<>()\].,;:!?'"])/g;

/** Web, mail and page links only; anything else stays as the text that was written. */
export const safeHref = (href: string) => PAGE_LINK.test(href) || /^(https?:\/\/|mailto:)[^\s]+$/i.test(href);

/** A link to a page under its own title, for a bare page address. */
function PageName({ id }: { id: string }) {
  const { page } = usePage(id);
  return <>{page ? page.title || "Untitled" : page === null ? "Missing page" : "Page"}</>;
}

function Link({ href, children }: { href: string; children: ReactNode }) {
  const page = PAGE_LINK.exec(href)?.[1];
  return (
    <a
      className="link"
      href={href}
      onClick={(e) => {
        e.preventDefault();
        if (page) openFrom(page, e);
        else void openExternalLink(href).catch((err) => useWorkspace.getState().setError(toAppError(err).message));
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {children}
    </a>
  );
}

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const [all, code, bold, star, under, label, href, bare] = m;
    const key = m.index;
    let node: ReactNode = null;
    if (code) node = <code key={key}>{code.slice(1, -1)}</code>;
    else if (bold) node = <strong key={key}>{inline(bold)}</strong>;
    else if (star || under) node = <em key={key}>{inline(star || under)}</em>;
    else if (href !== undefined && safeHref(href))
      node = (
        <Link key={key} href={href}>
          {label || href}
        </Link>
      );
    else if (bare && safeHref(bare)) {
      const page = PAGE_LINK.exec(bare)?.[1];
      node = (
        <Link key={key} href={bare}>
          {page ? <PageName id={page} /> : bare}
        </Link>
      );
    }
    if (node === null) continue;
    out.push(text.slice(last, m.index), node);
    last = m.index + all.length;
  }
  out.push(text.slice(last));
  return out;
}

type Item = { text: string; checked: boolean | null };
type Block = { kind: "heading"; level: number; text: string } | { kind: "ul" | "ol"; items: Item[] } | { kind: "p"; lines: string[] };

export function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let open = false;
  for (const line of source.split(/\r?\n/)) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
    const number = /^\s*\d{1,3}[.)]\s+(.*)$/.exec(line);
    const last = open ? blocks[blocks.length - 1] : undefined;
    open = true;
    if (heading) blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
    else if (bullet || number) {
      const kind = bullet ? "ul" : "ol";
      const item = { text: bullet ? bullet[2] : number![1], checked: bullet?.[1] === undefined ? null : bullet[1] !== " " };
      if (last?.kind === kind) last.items.push(item);
      else blocks.push({ kind, items: [item] });
    } else if (!line.trim()) open = false;
    else if (last?.kind === "p") last.lines.push(line);
    else blocks.push({ kind: "p", lines: [line] });
  }
  return blocks;
}

/** Written text, built as elements: nothing in it is ever read as HTML. */
export function RichText({ source }: { source: string }) {
  return (
    <>
      {parseBlocks(source).map((b, i) => {
        if (b.kind === "heading") {
          // Under the widget's own heading (h3).
          const Tag = (["h4", "h5", "h6"] as const)[b.level - 1];
          return <Tag key={i}>{inline(b.text)}</Tag>;
        }
        if (b.kind === "p")
          return (
            <p key={i}>
              {b.lines.flatMap((l, n) => (n ? [<br key={`br${n}`} />, ...inline(l)] : inline(l)))}
            </p>
          );
        const List = b.kind;
        return (
          <List key={i}>
            {b.items.map((item, n) => (
              <li key={n} className={item.checked === null ? undefined : "dw-check"}>
                {item.checked !== null && (
                  <>
                    <span className={`check${item.checked ? " on" : ""}`} aria-hidden="true">
                      {item.checked && <Icon name="check" size={10} />}
                    </span>
                    <span className="sr-only">{item.checked ? "Done: " : "Not done: "}</span>
                  </>
                )}
                <span>{inline(item.text)}</span>
              </li>
            ))}
          </List>
        );
      })}
    </>
  );
}

/** A text widget: read as written, edited in place with a double click or Enter. */
export function TextBody({ widget }: { widget: Widget }) {
  const info = useDashboardInfo();
  const editable = !!info?.editable;
  const [draft, setDraft] = useState<string | null>(null);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const text = widget.text?.trim() ?? "";
  const start = () => editable && setDraft(widget.text ?? "");

  if (draft !== null && editable) {
    return (
      <textarea
        className="dw-text-edit"
        aria-label="Widget text"
        // biome-ignore lint/a11y/noAutofocus: the reader just asked to write here
        autoFocus
        maxLength={5000}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          info.patch(widget.id, { text: e.target.value });
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          setDraft(null);
          requestAnimationFrame(() => area?.focus());
        }}
      />
    );
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it is focusable and named only when it can be edited
    <div
      ref={setArea}
      className="dw-text"
      tabIndex={editable ? 0 : undefined}
      role={editable ? "group" : undefined}
      aria-label={editable ? "Text. Press Enter to edit." : undefined}
      onDoubleClick={start}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.target !== e.currentTarget) return;
        e.preventDefault();
        start();
      }}
    >
      {text ? <RichText source={text} /> : editable ? <p className="picker-muted">Empty text. Double-click or press Enter to write.</p> : null}
    </div>
  );
}
