"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Popover, PopoverAnchor, PopoverTrigger } from "@/components/ui/popover";
import { initials } from "@/lib/utils";
import { tagStyle } from "@/lib/design-tokens";
import { t } from "@/lib/i18n";
import { avatarHue } from "./database-types";
import { ChoiceMenu } from "./status-cell";

function Person({ name }: { name: string }) {
  return (
    <span className="db-person" title={name}>
      <span aria-hidden style={tagStyle(avatarHue(name))}>{initials(name)}</span>
      <span className="truncate">{name}</span>
    </span>
  );
}

/** PEOPLE values are stored by name. Keep absent members removable, without
 * silently adding them to the workspace options, and deduplicate on write. */
export function PeopleCell({
  propertyName, value, editable, locale, members, onChange,
}: {
  propertyName: string;
  value: unknown;
  editable: boolean;
  locale: string;
  members: readonly { id: string; name: string }[];
  onChange: (value: { names: string[] }) => void;
}) {
  const raw = (value as { names?: unknown } | null)?.names;
  const saved = Array.from(new Set<string>(Array.isArray(raw)
    ? raw.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim())) : []));
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [draft, setDraft] = useState<string[] | null>(null);
  const names = draft ?? saved;
  const choose = (name: string) => {
    const next = names.includes(name) ? names.filter(entry => entry !== name) : [...names, name];
    if (open) setDraft(next);
    onChange({ names: next });
  };
  const choices = (values: string[]) => values.map(name => ({ name, id: name }));
  const selected = names.map(name => (
    <span key={name} className="db-person-value">
      <Person name={name} />
      {editable && (
        <button type="button" className="focus-ring" aria-label={t(locale, "remove") + ": " + name}
          onClick={event => { event.stopPropagation(); choose(name); }}>
          <X aria-hidden />
        </button>
      )}
    </span>
  ));
  if (!editable) return (
    <div className="db-people" role="group" aria-label={propertyName}>
      {selected.length ? selected : <span className="text-muted">—</span>}
    </div>
  );

  const showChoices = () => { setMounted(true); setOpen(true); };
  const trigger = (
    <button type="button" aria-label={t(locale, "addPersonAria")} aria-haspopup="dialog"
      className="db-people-add focus-ring"
      {...(!mounted && { "aria-expanded": false, onClick: showChoices })}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          showChoices();
        }
      }}>
      <Plus aria-hidden />
    </button>
  );
  const cell = (
    <div className="db-people" data-picker-open={open || undefined} role="group" aria-label={propertyName}>
      {selected}
      {mounted ? <PopoverTrigger asChild>{trigger}</PopoverTrigger> : trigger}
    </div>
  );
  // Build the member choices and position the popup only on first use.
  if (!mounted) return cell;
  return (
    <Popover open={open} onOpenChange={next => { setDraft(null); setOpen(next); }}>
      <PopoverAnchor asChild>{cell}</PopoverAnchor>
      <ChoiceMenu open={open} propertyName={propertyName} locale={locale} multiple
        options={choices(Array.from(new Set(members.map(member => member.name).filter(Boolean))))}
        selectedOptions={choices(names)} choose={choose} render={option => <Person name={option.name} />}
        emptyKey="noMembersYet" />
    </Popover>
  );
}
