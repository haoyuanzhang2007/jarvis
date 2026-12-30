import {
  dedupeUsers,
  presenceLabel,
  stackPlan,
  type AvatarSize,
  type AvatarUser,
} from "@/lib/avatars";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * Topbar presence/avatar stack (§7 Avatars, docs/specs/realtime-collab.md
 * R9.19). This is the surface the avatar engine was written for: a row of tiny
 * faces with a `+N` overflow chip, right of the page-actions cluster.
 *
 * The component owns no avatar logic of its own — `src/lib/avatars.ts` decides
 * every pixel: which faces are visible (`stackPlan`), what each one paints
 * (`resolveAvatar`, including the density `srcSet` for photo avatars) and the
 * one-sentence description of the room (`presenceLabel`). Only here is that
 * model turned into markup, so the rules stay provable without a DOM.
 */

/** The member shape the topbar receives from the route. */
export type TopbarMember = {
  id: string;
  name: string;
  avatarUrl?: string | null;
  email?: string | null;
};

/** Shared empty list so a defaulted prop never invalidates a memo. */
export const NO_MEMBERS: readonly TopbarMember[] = [];

/**
 * Pure: narrow the route's member rows to {@link AvatarUser}s the engine
 * accepts. Blank ids cannot be keyed (dedupe/order would be unstable) and are
 * dropped; the id is trimmed so `"id"` and `" id "` collapse to one person.
 */
export function toAvatarUsers(
  members: readonly TopbarMember[] | null | undefined,
): AvatarUser[] {
  if (!Array.isArray(members)) return [];
  const users: AvatarUser[] = [];
  for (const member of members) {
    if (!member || typeof member !== "object") continue;
    if (typeof member.id !== "string" || member.id.trim() === "") continue;
    users.push({
      id: member.id.trim(),
      name: typeof member.name === "string" ? member.name : "",
      avatarUrl: member.avatarUrl ?? null,
      email: member.email ?? null,
    });
  }
  return users;
}

export type AvatarStackProps = {
  users: readonly AvatarUser[];
  /** The viewer's own id; dropped from the spoken label when present. */
  selfId?: string | null;
  /** Faces shown before the `+N` chip. Defaults to 5 (R9.19). */
  max?: number;
  /** Render size in CSS pixels. Defaults to 24 (R9.19). */
  size?: AvatarSize;
  /** UI locale for the unnamed-face fallback label; defaults to English. */
  locale?: string;
  className?: string;
};

/** Render the remaining faces only when opened. No directory lookup or
 * additional contact details are needed to explain the overflow count. */
function MemberNames({ members, locale }: { members: Map<string, AvatarUser>; locale: string }) {
  const { visible } = stackPlan([...members.values()], { max: members.size });
  return (
    <ul
      tabIndex={0}
      aria-label={t(locale, "members")}
      className="scrollbar-thin max-h-[min(16rem,50vh)] overflow-y-auto rounded-control outline-none"
    >
      {visible.map(entry => (
        <li key={entry.id} className="flex items-center gap-2 px-2 py-1">
          <Avatar user={members.get(entry.id)} size={24} aria-hidden alt={entry.name.trim() || t(locale, "anonymous")} />
          <span className="min-w-0 break-words">{entry.name.trim() || t(locale, "anonymous")}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Render the presence stack. Absent or all-blank input renders nothing, so a
 * page with no resolvable viewers leaves the topbar untouched.
 */
export function AvatarStack({
  users,
  selfId = null,
  max = 5,
  size = 24,
  locale = "en",
  className,
}: AvatarStackProps) {
  const plan = stackPlan(users, { max, size });
  const count = plan.visible.length + plan.overflow;
  if (!count) return null;
  const label = presenceLabel(users, { selfId });
  const members = new Map(dedupeUsers(users).map(user => [user.id.trim(), user]));

  return (
    <div
      role="group"
      aria-label={label}
      data-testid="topbar-avatar-stack"
      className={cn("flex items-center", className)}
    >
      <Popover>
        <PopoverTrigger
          aria-label={t(locale, "members")}
          className="focus-ring flex items-center rounded-full"
        >
          {plan.visible.map(entry => (
            <span key={entry.id} aria-hidden className="-ml-2 grid shrink-0 rounded-full border-2 border-bg first:ml-0">
              <Avatar user={members.get(entry.id)} size={size} alt={entry.name.trim() || t(locale, "anonymous")} />
            </span>
          ))}
          {plan.overflowLabel && (
            <span
              title={plan.overflowLabel}
              aria-hidden
              className="-ml-2 grid shrink-0 place-items-center rounded-full border-2 border-bg bg-surface-2 text-3xs font-medium text-muted first:ml-0"
              style={{ width: size, height: size }}
            >
              {plan.overflowLabel}
            </span>
          )}
        </PopoverTrigger>
        <PopoverContent
          aria-label={t(locale, "members")}
          className="w-60 max-w-[calc(100vw-1.5rem)] p-1.5"
          onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
        >
          <div className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted">
            {t(locale, "members")} <span className="tabular-nums">{count}</span>
          </div>
          <MemberNames members={members} locale={locale} />
        </PopoverContent>
      </Popover>
    </div>
  );
}
