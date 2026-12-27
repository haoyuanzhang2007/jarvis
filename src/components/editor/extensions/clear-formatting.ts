import { Extension } from "@tiptap/core";

/**
 * Clear formatting (🧭 MISSING_FEATURES §2 "Text formatting").
 *
 * Strips **every** mark off the selected range in one action — bold,
 * italic, underline, strike, code, link, text colour and highlight — via
 * the stock `unsetAllMarks` command, which also honours marks that opt out
 * with `clearable: false`. Node-level formatting (headings, lists) is left
 * alone: this is the text-mark reset, not a block reset.
 *
 * The selection toolbar and the editor's Mod+Alt+Backslash handler
 * share this command. Mod+Shift+C remains available as an alias.
 *
 * With a collapsed cursor the shortcut instead clears the marks the next
 * typed character would inherit, mirroring Google Docs / Word.
 */
export const ClearFormatting = Extension.create({
  name: "clearFormatting",

  addCommands() {
    return {
      clearFormatting: () => ({ tr, dispatch, commands }) => {
        if (tr.selection.empty) {
          if (dispatch) tr.setStoredMarks([]);
          return true;
        }
        return commands.unsetAllMarks();
      },
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-c": () => this.editor.chain().focus().clearFormatting().run(),
    };
  },
});

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    clearFormatting: {
      /** Remove every clearable mark from the selection. */
      clearFormatting: () => ReturnType;
    };
  }
}
