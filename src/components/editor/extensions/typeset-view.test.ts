import { expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import type { NodeViewRendererProps } from "@tiptap/core";
import { typesetView } from "./typeset-view";

const schema = new Schema({ nodes: { doc: {}, text: {}, math: { attrs: { latex: {} } } } });

// No editor DOM is available. Each of these must reach the existing React
// surface for native compilation, validation errors, or editing prompts.
it.each([
  "",
  "   ",
  "\\frac{",
  "\\input{file}",
  "\\begin{document}x\\end{document}",
  "a".repeat(2049),
])("leaves non-static math on the interactive view %#", (latex) => {
  const props = { node: schema.node("math", { latex }) } as NodeViewRendererProps;
  expect(typesetView(props, "inline", "zh")).toBeUndefined();
});
