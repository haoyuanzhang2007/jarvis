import type { Plugin } from "prettier";
import type { BlockParser } from "./code-format";

async function pluginsFor(parser:BlockParser):Promise<Plugin[]> {
  switch(parser){
    case "babel":
    case "json":
      return Promise.all([import("prettier/plugins/babel"),import("prettier/plugins/estree")]);
    case "typescript":
      return Promise.all([import("prettier/plugins/typescript"),import("prettier/plugins/estree")]);
    case "css":
    case "scss":
    case "less":
      return [await import("prettier/plugins/postcss")];
    case "markdown":return [await import("prettier/plugins/markdown")];
    case "graphql":return [await import("prettier/plugins/graphql")];
    case "html":return [await import("prettier/plugins/html")];
    case "yaml":return [await import("prettier/plugins/yaml")];
  }
}

export async function formatSource(text:string, parser:BlockParser){
  const [{format},plugins]=await Promise.all([import("prettier/standalone"),pluginsFor(parser)]);
  const result=await format(text,{parser,plugins,embeddedLanguageFormatting:"off",endOfLine:"lf"});
  // Code nodes already supply a final line box. Keep an explicit terminal
  // newline only when the writer provided one.
  return text.endsWith("\n")?result:result.replace(/\n$/u,"");
}
