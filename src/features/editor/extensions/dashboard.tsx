import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { lazy, Suspense } from "react";
import { Loading } from "../../../components/Loading";
import "../embeds.css";

const DashboardBlock = lazy(() => import("../../dashboard/DashboardBlock").then((m) => ({ default: m.DashboardBlock })));

function DashboardNode({ node, updateAttributes, deleteNode, editor, selected }: NodeViewProps) {
  return (
    <NodeViewWrapper className={`dbv${selected ? " is-selected" : ""}`} contentEditable={false}>
      <Suspense fallback={<p className="dbv-none" aria-busy="true"><Loading /></p>}>
        <DashboardBlock
          editor={editor}
          pageId={(node.attrs.pageId as string | null) ?? null}
          height={typeof node.attrs.height === "number" ? (node.attrs.height as number) : null}
          onPick={(pageId) => updateAttributes({ pageId })}
          onHeight={(height) => updateAttributes({ height })}
          onRemove={deleteNode}
        />
      </Suspense>
    </NodeViewWrapper>
  );
}

export const DashboardNodeBlock = Node.create({
  name: "dashboard",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    const attr = { default: null };
    return { pageId: attr, height: attr };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="dashboard"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "dashboard" }, HTMLAttributes)];
  },

  addNodeView() {
    // Widgets, filters and drags handle their own keys and pointers; the editor must not.
    return ReactNodeViewRenderer(DashboardNode, { stopEvent: () => true, ignoreMutation: () => true });
  },
});
