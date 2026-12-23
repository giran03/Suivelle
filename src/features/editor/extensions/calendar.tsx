import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { CalendarSkeleton } from "../../calendar/CalendarSkeleton";
const CalendarBlock = lazy(() =>
  import("../../calendar/CalendarBlock").then((m) => ({
    default: m.CalendarBlock,
  })),
);
import { useCalendarComposer } from "../../calendar/store";
import { useWorkspace } from "../../../stores/workspace";
import { ipc, toAppError } from "../../../lib/ipc";
import type { CalendarEvent, CalendarSchedule } from "../../calendar/model";
import { Icon } from "../../../components/Icon";
import { DateTime } from "luxon";
import { useLiveData } from "../../../lib/liveData";
import { calendarConfig } from "../../calendar/model";
import { hostPageOf } from "../../database/create/inline";
import { docHas, useSidebarCare, type Placement } from "../useSidebarCare";
function readData(element: HTMLElement, key: string) {
  try {
    const value = JSON.parse(element.getAttribute(key) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};
  } catch {
    return {};
  }
}
const showsCalendar = (doc: Parameters<typeof docHas>[0], pageId: string) =>
  docHas(
    doc,
    (n) =>
      n.type.name === "calendar" &&
      calendarConfig(n.attrs.config ?? {}).sources.some((s) => s.pageId === pageId),
  );

/** Keeps the sidebar in step with one calendar this block shows. */
function CalendarCare({ editor, pageId }: { editor: NodeViewProps["editor"]; pageId: string }) {
  const live = useLiveData();
  const [state, setState] = useState<Placement | null>(null);
  useEffect(() => {
    let alive = true;
    ipc
      .calendarPlacement(pageId)
      .then((next) => alive && setState(next))
      // A calendar that is gone for good has nothing to hide or show.
      .catch(() => alive && setState(null));
    return () => {
      alive = false;
    };
  }, [pageId, live]);
  useSidebarCare({ editor, pageId, state, shows: showsCalendar, read: ipc.calendarPlacement });
  return null;
}

function CalendarNode({ node, updateAttributes, editor }: NodeViewProps) {
  const host = hostPageOf(editor);
  const calendars = calendarConfig(node.attrs.config ?? {}).sources.filter(
    // A calendar's own page lists itself; that block neither hides it nor brings it back.
    (s) => s.kind === "calendar" && s.pageId !== host,
  );
  const height =
    typeof node.attrs.config?.height === "number"
      ? node.attrs.config.height
      : 560;
  return (
    <NodeViewWrapper contentEditable={false}>
      <Suspense fallback={<CalendarSkeleton height={height} />}>
        <CalendarBlock
          raw={node.attrs.config ?? {}}
          update={(patch) =>
            updateAttributes({ config: { ...node.attrs.config, ...patch } })
          }
          editable={editor.isEditable}
          hostPageId={() => hostPageOf(editor)}
        />
      </Suspense>
      {calendars.map((s) => (
        <CalendarCare key={s.pageId} editor={editor} pageId={s.pageId} />
      ))}
    </NodeViewWrapper>
  );
}
function EventNode({ node, editor }: NodeViewProps) {
  const page = useWorkspace((s) => s.selectedPage);
  const data = node.attrs.schedule as CalendarSchedule;
  const [error, setError] = useState("");
  const [titles, setTitles] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    ipc
      .pageTitles((data.links ?? []).map((l) => l.pageId))
      .then(
        (rows) =>
          alive &&
          setTitles(
            Object.fromEntries(
              rows.map((r) => [
                r.id,
                r.deleted ? "Page in trash" : r.title || "Untitled",
              ]),
            ),
          ),
      )
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [data.links]);
  return (
    <NodeViewWrapper contentEditable={false} className="calendar-event-summary">
      <header>
        <Icon name="calendar" />
        <strong>Event schedule</strong>
        {editor.isEditable && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const pageId = editor.view.dom.dataset.contextPage ?? page?.id;
              if (!pageId) return;
              try {
                const owner = page?.id === pageId ? page : await ipc.pageGet(pageId);
                const b = (await ipc.blockList(pageId)).find(
                  (b) => b.id === node.attrs.blockId,
                );
                if (!b)
                  throw new Error(
                    "Save this page before editing its schedule.",
                  );
                useCalendarComposer.getState().show({
                  event: {
                    pageId,
                    blockId: b.id,
                    revision: b.revision,
                    title: owner?.title ?? "Untitled",
                    data: JSON.parse(b.dataJson),
                  } as CalendarEvent,
                });
              } catch (e) {
                setError(toAppError(e).message);
              }
            }}
          >
            Edit schedule
          </button>
        )}
      </header>
      <p>
        {DateTime.fromISO(data.start).toLocaleString(
          data.allDay ? DateTime.DATE_MED : DateTime.DATETIME_MED,
        )}{" "}
        <Icon name="arrowRight" />{" "}
        {DateTime.fromISO(data.end)
          .minus(data.allDay ? { days: 1 } : {})
          .toLocaleString(
            data.allDay ? DateTime.DATE_MED : DateTime.DATETIME_MED,
          )}
        {data.allDay ? " · All day" : ` · ${data.timezone}`}
        {data.recurrence ? ` · Repeats ${data.recurrence.frequency}` : ""}
        {data.completed ? " · Completed" : ""}
      </p>
      {data.location && <p>{data.location}</p>}
      {data.links?.map((l) => (
        <button
          type="button"
          className="link"
          key={`${l.pageId}:${l.blockId}`}
          onClick={() =>
            void useWorkspace.getState().openPage(l.pageId, l.blockId)
          }
        >
          {titles[l.pageId] ?? l.label ?? "Missing reference"}
          {l.blockId ? " · Block" : ""}
        </button>
      ))}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </NodeViewWrapper>
  );
}
export const CalendarNodeBlock = Node.create({
  name: "calendar",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      config: {
        default: {},
        rendered: false,
        parseHTML: (element: HTMLElement) =>
          readData(element, "data-calendar-config"),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="calendar"]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    return [
      "div",
      mergeAttributes(
        {
          "data-type": "calendar",
          "data-calendar-config": JSON.stringify(node.attrs.config),
        },
        HTMLAttributes,
      ),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(CalendarNode, {
      stopEvent: () => true,
      ignoreMutation: () => true,
    });
  },
});
export const CalendarEventBlock = Node.create({
  name: "calendarEvent",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      schedule: {
        default: {},
        rendered: false,
        parseHTML: (element: HTMLElement) =>
          readData(element, "data-calendar-schedule"),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'div[data-type="calendar-event"]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    return [
      "div",
      mergeAttributes(
        {
          "data-type": "calendar-event",
          "data-calendar-schedule": JSON.stringify(node.attrs.schedule),
        },
        HTMLAttributes,
      ),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(EventNode, {
      stopEvent: () => true,
      ignoreMutation: () => true,
    });
  },
});
