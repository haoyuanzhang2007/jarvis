import { parseDateValue } from "./date-range";
import { isValidEmail } from "./email-validation";
import { parseGeo } from "./geo";
import { classifyLink } from "./link-check";
import { isValidPhone } from "./phone-format";
import type { FormField } from "./form-view";
import type { CellError } from "./cell-validation";

const typed = (message: string): CellError => ({ code: "PATTERN", message });
const strings = (raw: unknown): raw is string[] =>
  Array.isArray(raw) && raw.every(id => typeof id === "string" && id.trim().length > 0);

/** A form submits untrusted answers, not the values of our own cell editor.
 * Validate the shape too. A wrong JSON key cannot satisfy a required field. */
export function answerIssue(field: FormField, value: unknown): CellError | undefined {
  if (value == null) return;
  const raw = value as Record<string, unknown>;
  const text = typeof value === "string" ? value : raw.text;
  const wrong = typed("Enter a valid answer for " + field.label + ".");
  switch (field.type) {
    case "TEXT":
    case "EMAIL":
    case "PHONE":
    case "URL": {
      if (typeof text !== "string" || (field.required && !text.trim())) return wrong;
      if (!text.trim()) return;
      if (field.type === "EMAIL" && !isValidEmail(text)) return typed("Enter a valid email address.");
      if (field.type === "PHONE" && !isValidPhone(text)) return typed("Enter a valid phone number.");
      if (field.type === "URL" && ["invalid", "unsafe"].includes(classifyLink(text))) return typed("Enter a valid link.");
      return;
    }
    case "NUMBER":
      if (!Number.isFinite(typeof value === "number" ? value : raw.number)) return wrong;
      return;
    case "DATE":
      if (!parseDateValue(value).ok) return { code: "DATE_RANGE", message: "Enter a valid date or range." };
      return;
    case "CHECKBOX":
      if (typeof value !== "boolean" && typeof raw.checked !== "boolean") return wrong;
      return;
    case "MULTI_SELECT":
    case "SELECT":
    case "STATUS":
    case "PEOPLE": {
      const multi = field.type === "MULTI_SELECT" || field.type === "PEOPLE";
      const ids = multi ? (Array.isArray(value) ? value : field.type === "PEOPLE" ? raw.names : raw.optionIds)
        : [typeof value === "string" ? value : raw.optionId];
      if (!strings(ids) || (field.required && !ids.length) || ids.length !== new Set(ids).size)
        return { code: "SELECT_OPTION", message: "Select a valid option." };
      if (field.maxSelections && ids.length > field.maxSelections)
        return { code: "SELECT_OPTION", message: "Choose at most " + field.maxSelections + "." };
      const options = field.config?.options;
      if (field.type !== "PEOPLE" && Array.isArray(options)) {
        const allowed = new Set(options.map(item => item?.id));
        if (ids.some(id => !allowed.has(id))) return { code: "SELECT_OPTION", message: "Select an available option." };
      }
      return;
    }
    case "FILES":
      if (!Array.isArray(raw.files) || (field.required && !raw.files.length) ||
          !raw.files.every(item => typeof item?.name === "string" && typeof item?.url === "string")) return wrong;
      return;
    case "PLACE":
      if (!parseGeo(value).ok) return wrong;
      return;
  }
}

