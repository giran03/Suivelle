import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { ContextMenu, type MenuItem } from "../../components/ContextMenu";
import { copyText, editingItems } from "../../components/editingMenu";
import { blockItems } from "./BlockHandle";
import { currentBlock, selectBlockAt } from "./commands";
import { editorDom } from "./editorDom";
import { MEDIA_KINDS } from "./extensions/media";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { selectedPlainText, pastePlainText } from "./plainText";
import { referenceText } from "./smartPaste";
import { imageItems } from "./imageActions";
import { BlockRangeSelection, blockRange } from "./blockSelection";
import { selectedBlockItems } from "./blockSelectionActions";
import { openEditorLink } from "./extensions/linkNavigation";
import { convertSmartReference } from "./smartPaste";

export function EditorContextMenu({ editor }: { editor: Editor }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  useEffect(() => {
    const open = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      const point = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
      const imagePos = (event as MouseEvent & { imageBlockPos?: number }).imageBlockPos;
      const selection = editor.state.selection;
      if (selection instanceof BlockRangeSelection) {
        const target = event.target instanceof Element ? event.target : null;
        const inside = blockRange(editor.state.doc, selection.from, selection.to).some(({ pos }) => {
          const dom = editor.view.nodeDOM(pos);
          return dom instanceof Element && !!target && dom.contains(target);
        });
        if (inside || (point && point.pos >= selection.from && point.pos < selection.to)) {
          setMenu({ x: event.clientX, y: event.clientY, items: selectedBlockItems(editor) });
          return;
        }
      }
      if (typeof imagePos === "number") selectBlockAt(editor,imagePos);
      else if (point && (point.pos < selection.from || point.pos > selection.to || selection.empty)) {
        const node = editor.state.doc.nodeAt(point.pos);
        if (node?.isAtom) selectBlockAt(editor, point.pos);
        else editor.commands.setTextSelection(point.pos);
      }
      const block = currentBlock(editor);
      const imageActions = block ? imageItems(editor, block.pos, block.node) : [];
      const bookmark = editor.state.selection.getBookmark();
      const restore = () => { editor.view.dispatch(editor.state.tr.setSelection(bookmark.resolve(editor.state.doc))); editor.view.focus(); };
      const items = editingItems(editor.view.dom, {
        undo: () => { restore(); editor.commands.undo(); },
        redo: () => { restore(); editor.commands.redo(); },
        paste: (text) => { restore(); editor.view.pasteText(text); },
        selectAll: () => { editor.chain().focus().selectAll().run(); },
      });
      // ProseMirror's selection is authoritative even before the DOM selection catches up.
      const selectedText = editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, "\n");
      const copy = items.find((item) => item.label === "Copy");
      if (copy) { copy.disabled = !selectedText; copy.onSelect = () => { restore(); if (!document.execCommand("copy")) void copyText(selectedText); }; }
      const cut = items.find((item) => item.label === "Cut");
      if (cut) { cut.disabled = !selectedText; cut.onSelect = () => { restore(); if (!document.execCommand("cut")) useWorkspace.getState().setError("Could not cut to the clipboard. Use Ctrl+X (or Command+X)."); }; }
      const copyAt = items.findIndex((item) => item.label === "Copy");
      const plainText = selectedPlainText(editor) || (block ? referenceText([block.node.toJSON()]) : "");
      if (copyAt >= 0) items.splice(copyAt + 1, 0, { label: "Copy text", shortcut: "copy-plain", disabled: !plainText, onSelect: () => void copyText(plainText) });
      const pasteAt = items.findIndex((item) => item.label === "Paste text");
      if (pasteAt >= 0) items.splice(pasteAt + 1, 0, { label: "Paste as plain text", shortcut: "paste-plain", onSelect: () => { restore(); pastePlainText(editor); } });
      if (editor.isEditable) {
        const undo = items.find((item) => item.label === "Undo"); if (undo) undo.disabled = !editor.can().undo();
        const redo = items.find((item) => item.label === "Redo"); if (redo) redo.disabled = !editor.can().redo();
      }
      const target = event.target instanceof Element ? event.target : null;
      const reference = target?.closest<HTMLElement>("[data-smart-kind]");
      if (reference) {
        const value = reference.dataset.smartValue ?? "";
        const referencePos = editor.view.posAtDOM(reference, 0);
        if (reference.dataset.smartKind === "file") {
          items.push({ label: "Open file", separated: true, onSelect: () => void ipc.localFileOpen(value).catch(e => useWorkspace.getState().setError(toAppError(e).message)) });
          items.push({ label: "Copy path", onSelect: () => void copyText(value) });
        } else if (reference.dataset.smartKind === "color") {
          items.push({ label: "Copy color", separated: true, onSelect: () => void copyText(value) });
        }
        if (editor.isEditable) items.push({ label: "Convert to text", separated: true, onSelect: () => {
          restore();
          convertSmartReference(editor, referencePos);
        } });
      }
      const link = target?.closest<HTMLAnchorElement>("a[href]");
      if (link) {
        items.push({ label: "Open link", separated: true, onSelect: () => void openEditorLink(link.getAttribute("href")!) });
        items.push({ label: "Copy link address", onSelect: () => void copyText(link.href) });
        if (editor.isEditable) items.push({ label: "Remove link", onSelect: () => { restore(); editor.chain().focus().extendMarkRange("link").unsetLink().run(); } });
      }
      if (block && editor.isEditable && block.node.type.name !== "file" && MEDIA_KINDS.some((kind) => kind === block.node.type.name) && block.node.attrs.attachmentId) {
        const shown = block.node.attrs.showName === true;
        items.push({ label: shown ? "Hide name (show as tooltip)" : "Show name below", separated: true, onSelect: () => { editor.view.dispatch(editor.state.tr.setNodeAttribute(block.pos, "showName", !shown)); } });
      }
      if (block && MEDIA_KINDS.some((kind) => kind === block.node.type.name) && (block.node.attrs.attachmentId || block.node.attrs.hash)) {
        items.push({
          label: "Save a copy…",
          separated: block.node.type.name === "file",
          onSelect: () => {
            const id = block.node.attrs.attachmentId as string | undefined;
            const hash = block.node.attrs.hash as string | undefined;
            const name = (block.node.attrs.name as string | undefined) ?? block.node.type.name;
            const req = id ? ipc.attachmentSaveAs(id) : ipc.attachmentSaveHashAs(hash!, name);
            void req.catch((error) => useWorkspace.getState().setError(toAppError(error).message));
          },
        });
      }
      if (block && editor.isEditable) {
        const actions = blockItems(editor, block).filter(action => !items.some(item => item.label === action.label));
        if (actions.length) {
          actions[0].separated = true;
          items.push(...actions);
        }
      }
      items.push(...imageActions.filter(action => !items.some(item => item.label === action.label)));
      setMenu({ x: event.clientX, y: event.clientY, items });
    };
    // TipTap throws when the view is read before it mounts; attach once it exists.
    let dom: HTMLElement | null = null;
    const attach = () => {
      dom = editorDom(editor);
      dom?.addEventListener("contextmenu", open);
    };
    attach();
    if (!dom) editor.on("create", attach);
    return () => {
      editor.off("create", attach);
      dom?.removeEventListener("contextmenu", open);
    };
  }, [editor]);
  return menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />;
}
