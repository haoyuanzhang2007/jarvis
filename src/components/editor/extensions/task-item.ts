import TaskItem from "@tiptap/extension-task-item";
import { t } from "@/lib/i18n";

export function taskItem(locale: string) {
  const language = locale.startsWith("zh") ? "zh" : locale;
  const label = t(language, "statusGroupTodo");
  const empty = t(language, "untitled");
  return TaskItem.configure({
    nested: true,
    // A parent checkbox should not read out every nested task. The native
    // checkbox already announces checked/unchecked independently of its name.
    a11y: { checkboxLabel: node => label + " " + (node.firstChild?.textContent.trim() || empty) },
  });
}
