import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

// Trigger the first schema and view compilation while the launch screen
// is visible. Never mount to the workspace or read or persist a document.
export function prepareEditorView() {
  const editor = new Editor({
    editable: false,
    injectCSS: false,
    extensions: [StarterKit.configure({ codeBlock: false, link: { openOnClick: false } })],
    content: { type: "doc", content: [{ type: "paragraph" }] },
    element: document.createElement("div"),
  });
  editor.destroy();
}
