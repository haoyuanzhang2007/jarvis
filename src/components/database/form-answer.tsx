"use client";

import { CalendarDays, Check, ChevronDown, Paperclip } from "lucide-react";
import { formChoiceIds, isChoiceQuestion, type FormField } from "@/lib/form-view";
import type { DBProperty } from "./database-types";
import { OptionChip } from "./status-cell";
import { Cell } from "./view-parts";

export type RespondentContext = {
  members?: { id: string; name: string }[];
  workspaceId?: string;
  viewerId?: string;
  preview?: boolean;
};

export function FormAnswer({
  field, property, value, editable, onChange, locale, builder = false,
  members, workspaceId, viewerId, preview,
}: RespondentContext & {
  field: FormField;
  property: DBProperty;
  value: unknown;
  editable: boolean;
  onChange: (value: unknown) => void;
  locale: string;
  builder?: boolean;
}) {
  const zh = locale.startsWith("zh");
  const type = property.type;
  const { label, required } = field;
  const multiple = type === "MULTI_SELECT";
  const choice = isChoiceQuestion(type);
  const prompt = builder ? (zh ? "填写者的回答" : "Respondent’s answer") : (zh ? "输入你的回答" : "Your answer");
  const options = property.config?.options ?? [];
  const selected = formChoiceIds(value, multiple);
  const record = value as { text?: string; number?: number; checked?: boolean } | null;
  const inputProps = { disabled: !editable, "aria-label": label, "aria-required": required };
  if (choice && (!field.dropdown || !options.length)) {
    const atLimit = multiple && field.maxSelections && selected.length >= field.maxSelections;
    return <div className="form-choices" role={multiple ? "group" : "radiogroup"} aria-label={label}>
      {options.map(option => {
        const checked = selected.includes(option.id);
        return <label key={option.id} data-checked={checked}>
          <input type={multiple ? "checkbox" : "radio"} name={field.propertyId} checked={checked}
            disabled={!editable || (!!atLimit && !checked)}
            onChange={() => onChange(multiple ? { optionIds: checked ?
              selected.filter(id => id !== option.id) : [...selected, option.id] } : { optionId: option.id })} />
          <span className="form-tick" aria-hidden>{multiple && checked && <Check />}</span>
          <OptionChip option={option} status={type === "STATUS"} />
        </label>;
      })}
      {!options.length && <span className="text-sm text-muted">{zh ? "暂无选项" : "No options"}</span>}
      {!multiple && !required && !!selected.length && editable &&
        <button type="button" className="form-clear" onClick={() => onChange(null)}>{zh ? "清除选择" : "Clear selection"}</button>}
    </div>;
  }
  if (type === "CHECKBOX") {
    return <label className="form-choice">
      <input type="checkbox" {...inputProps} checked={record?.checked === true}
        onChange={event => onChange({ checked: event.target.checked })} />
      <span className="form-tick" aria-hidden>{record?.checked && <Check />}</span>
      {zh ? "是" : "Yes"}
    </label>;
  }
  if (builder || (preview && type === "FILES")) {
    return <div className="form-field form-example" data-long={field.longAnswer && type === "TEXT" || undefined}>
      {type === "DATE" && <CalendarDays />}{type === "FILES" && <Paperclip />}{prompt}
      {(choice || type === "PEOPLE") && <ChevronDown className="ms-auto" />}
    </div>;
  }
  if (type === "TEXT" && field.longAnswer) {
    return <textarea {...inputProps} rows={4} className="form-field" placeholder={prompt}
      value={record?.text ?? ""} onChange={event => onChange({ text: event.target.value })} />;
  }
  if (["TEXT", "EMAIL", "PHONE", "URL", "NUMBER"].includes(type)) {
    const kind = type === "EMAIL" ? "email" : type === "PHONE" ? "tel" : type.toLowerCase();
    return <input {...inputProps} type={kind} step={kind === "number" ? "any" : undefined}
      placeholder={prompt} className="form-field" value={record?.number ?? record?.text ?? ""}
      onChange={event => {
        const text = event.target.value;
        if (text === "") onChange(null);
        else if (type === "NUMBER") onChange({ number: event.target.valueAsNumber });
        else onChange({ text });
      }} />;
  }
  return <div className="form-field form-cell">
    <Cell locale={locale} property={{ ...property, name: label }} value={value}
      peopleOptions={members} workspaceId={workspaceId} actingUserId={viewerId}
      editable={editable} onChange={onChange} />
    {choice && <ChevronDown className="ms-auto shrink-0 text-muted" aria-hidden />}
  </div>;
}

