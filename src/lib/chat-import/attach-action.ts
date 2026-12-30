import { Decoration } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { toast } from "sonner";
import { chatTable } from "./media";
import { uploadFile } from "../upload-client";

// Recognise only the attachment notice and its matching source link. This also
// works for existing notes without changing their schema or indexing offsets.
export function missingAttachment(node: PMNode, source: unknown) {
  if (
    node.type.name !== "paragraph" ||
    node.childCount !== 2 ||
    typeof source !== "string" ||
    !node.lastChild?.marks.some(
      (mark) => mark.type.name === "link" && mark.attrs.href === source,
    )
  )
    return;
  const match =
    /^(图片|Image|交互表格|Interactive table)(?: × (\d+))?(?:暂无法预览| · Preview unavailable)$/.exec(
      node.firstChild?.text ?? "",
    );
  if (!match) return;
  return {
    kind: /^(图片|Image)$/.test(match[1])
      ? ("image" as const)
      : ("table" as const),
    count: Number(match[2] ?? 1),
  };
}

export function attachAction(
  end: number,
  workspace: string,
  zh: boolean,
  kind: "image" | "table",
) {
  const image = kind === "image";
  return Decoration.widget(
    end,
    (view, getPos) => {
      const button = view.dom.ownerDocument.createElement("button");
      button.type = "button";
      button.className = "chat-share-attach focus-ring";
      button.textContent = image
        ? zh
          ? "补入图片"
          : "Add image"
        : zh
          ? "导入 CSV / TSV"
          : "Import CSV / TSV";
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => {
        if (!view.editable || view.isDestroyed) return;
        const getTarget = () => {
          const pos = getPos();
          if (typeof pos !== "number" || view.isDestroyed || !view.editable)
            return;
          const at = view.state.doc.resolve(pos);
          if (at.depth < 2 || at.node(-1).type.name !== "chatShare") return;
          return at;
        };
        const start = getTarget();
        if (!start) return;
        const notice = missingAttachment(
          start.parent,
          start.node(-1).attrs.url,
        );
        if (!notice || notice.kind !== kind) return;
        const picker = button.ownerDocument.createElement("input");
        picker.type = "file";
        picker.accept = image
          ? "image/png,image/jpeg,image/webp,image/gif"
          : ".csv,.tsv";
        picker.onchange = async () => {
          const file = picker.files?.[0];
          if (!file) return;
          button.disabled = true;
          try {
            if (!image && file.size > 720000) throw Error();
            const data = image
              ? {
                  type: "image",
                  attrs: {
                    src: (await uploadFile(file, workspace)).url,
                    mediaType: "image",
                    align: "right",
                    alt: file.name,
                  },
                }
              : chatTable(await file.text(), /\.tsv$/i.test(file.name));
            const at = getTarget();
            if (
              !at ||
              !at.parent.eq(start.parent) ||
              at.node(-1).attrs.url !== start.node(-1).attrs.url
            )
              throw Error();
            const { schema, tr } = view.state;
            const nodes = [schema.nodeFromJSON(data)];
            nodes[0].check();
            if (notice.count > 1) {
              const text = at.parent.firstChild!.text!.replace(
                / × \d+/,
                notice.count === 2 ? "" : " × " + (notice.count - 1),
              );
              nodes.push(
                at.parent.type.create(at.parent.attrs, [
                  schema.text(text),
                  at.parent.lastChild!,
                ]),
              );
            }
            const attrs = at.node(-1).attrs;
            tr.replaceWith(at.before(), at.after(), nodes);
            tr.setNodeMarkup(at.before(-1), undefined, {
              ...attrs,
              missing: Math.max(0, attrs.missing - 1),
            });
            view.dispatch(tr);
          } catch {
            toast.error(
              zh
                ? "未能补入附件，请检查文件和原消息。"
                : "Could not add the attachment. Check the file and message.",
            );
          } finally {
            button.disabled = false;
          }
        };
        picker.click();
      };
      return button;
    },
    {
      key: "chat-local-" + kind + zh,
      side: -1,
      ignoreSelection: true,
      stopEvent: () => true,
    },
  );
}
