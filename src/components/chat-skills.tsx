"use client";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { restoreChatFocus } from "./chat-focus";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CheckCheck,
  CornerDownLeft,
  FileText,
  Languages,
  ListChecks,
  ListCollapse,
  MessageCircleQuestion,
  PenLine,
  Search,
  SpellCheck,
  Table,
  TextAlignStart,
  TextQuote,
  WrapText,
  Zap,
} from "lucide-react";
import { nextSlashItem } from "@/lib/slash-trigger";
import {
  chatCommands,
  type ChatBuiltin,
  type ChatCommand,
  type ChatSlash,
} from "@/lib/chat-skills";
import { renderPrompt, type PromptTemplate } from "@/lib/ai-prompt-library";
import { listPromptsAction } from "@/server/actions/prompts";
import { safeAction } from "@/lib/actions-client";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";
import { useSkills } from "./skill-context";
import { PageGlyph } from "./page-glyph";

const icons: Record<ChatBuiltin, typeof Zap> = {
  improve: PenLine,
  proofread: SpellCheck,
  explain: MessageCircleQuestion,
  reformat: TextAlignStart,
  summary: ListCollapse,
  tasks: ListChecks,
  translate: Languages,
  brief: WrapText,
  table: Table,
  continue: TextQuote,
};
type LinkAction = { kind: "go"; label: string; id: string; href: string };
type Choice = ChatCommand | LinkAction;

export function ChatSkills({
  locale,
  workspaceId,
  slug,
  textarea,
  open,
  setOpen,
  slash,
  dismiss,
  insert,
  onNavigate,
}: {
  locale: string;
  workspaceId: string;
  slug: string;
  textarea: RefObject<HTMLTextAreaElement | null>;
  open: boolean;
  setOpen: (open: boolean) => void;
  slash: ChatSlash | null;
  dismiss: () => void;
  insert: (text: string, pageId?: string) => void;
  onNavigate: () => void;
}) {
  const zh = locale.startsWith("zh");
  const { available, skills } = useSkills();
  const router = useRouter();
  const [filter, setFilter] = useState("");
  const [index, setIndex] = useState(0);
  const [saved, setSaved] = useState<PromptTemplate[]>([]);
  const [failed, setFailed] = useState(false);
  const [template, setTemplate] = useState<PromptTemplate | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const search = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const visible = open || !!slash;
  const query = slash?.query ?? filter;
  const name = zh ? "技能" : "Skills";
  const label = zh ? "保存的提示词" : "Saved prompts";
  const builtin = zh ? "内置技能" : "Built-in skills";
  const selectedId = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void safeAction(() => listPromptsAction({ workspaceId })).then((res) => {
      if (cancelled) return;
      if (res.ok && res.value.ok) {
        setSaved(res.value.prompts);
        setFailed(false);
      } else {
        setSaved([]);
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, workspaceId]);

  const choices = useMemo<Choice[]>(() => {
    const items: Choice[] = chatCommands(skills, saved, query, zh);
    const link = (id: string, label: string, route: string) =>
      items.push({ kind: "go", label, id, href: `/w/${slug}/${route}` });
    if (
      !query.trim() ||
      /^(?:library|skill[s]?|技能|资料库|库)$/i.test(query.trim())
    ) {
      if (available)
        link(
          "skills",
          zh ? "在资料库中查看全部技能" : "See all skills in Library",
          "library?tab=skills",
        );
      link(
        "prompts",
        zh ? "管理提示词" : "Manage prompt library",
        "settings/prompts",
      );
    }
    return items;
  }, [skills, saved, query, zh, slug, available]);
  const active = Math.max(0, Math.min(index, choices.length - 1));
  const close = () => {
    setOpen(false);
    setFilter("");
    setTemplate(null);
    setValues({});
    setIndex(0);
    selectedId.current = null;
    dismiss();
  };
  const complete = (body: string, id?: string) => {
    restore.current = true;
    insert(body, id);
    close();
  };
  const apply = (choice: Choice) => {
    if (choice.kind === "go") {
      restore.current = false;
      if (slash) insert("");
      close();
      onNavigate();
      router.push(choice.href);
      return;
    }
    if (choice.kind === "skill") complete("", choice.skill.pageId);
    else if (choice.kind === "builtin") complete(choice.body);
    else if (choice.prompt.variables.length) {
      setTemplate(choice.prompt);
      setValues({});
    } else complete(renderPrompt(choice.prompt));
  };
  const highlight = (n: number) => {
    selectedId.current = choices[n]?.id ?? null;
    setIndex(n);
  };
  useLayoutEffect(() => {
    selectedId.current = null;
    setIndex(0);
  }, [query]);
  useLayoutEffect(() => {
    // A late response containing saved prompts cannot move the highlighted item.
    if (selectedId.current) {
      const n = choices.findIndex((c) => c.id === selectedId.current);
      if (n >= 0 && n !== active) {
        setIndex(n);
        return;
      }
    }
    const button = activeRef.current;
    if (!button) return;
    const frame = button.parentElement!;
    if (active === 0) frame.scrollTop = 0;
    else if (button.offsetTop < frame.scrollTop)
      frame.scrollTop = button.offsetTop;
    else if (
      button.offsetTop + button.offsetHeight >
      frame.scrollTop + frame.clientHeight
    ) {
      frame.scrollTop =
        button.offsetTop + button.offsetHeight - frame.clientHeight;
    }
  }, [active, choices, visible, template]);
  useLayoutEffect(() => {
    if (!visible || template) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.keyCode === 229 ||
        event.defaultPrevented ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.target !== (slash ? textarea.current : search.current)
      )
        return;
      if (event.key === "Home" || event.key === "End") return;
      const next = nextSlashItem(event.key, active, choices.length);
      if (next === null && !["Escape", "Enter", "Tab"].includes(event.key))
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (next !== null) highlight(next);
      else if (event.key === "Escape" || !choices.length) {
        restore.current = true;
        close();
      } else apply(choices[active]);
    };
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  });

  const group = (option: Choice) =>
    option.kind === "skill"
      ? name
      : option.kind === "builtin"
        ? builtin
        : option.kind === "prompt"
          ? label
          : "";
  const row = (option: Choice, n: number) => {
    const Icon =
      option.kind === "builtin"
        ? icons[option.key]
        : option.kind === "skill"
          ? Zap
          : option.kind === "prompt"
            ? FileText
            : option.id === "skills"
              ? BookOpen
              : CheckCheck;
    const current = active === n;
    const section =
      (!n || group(option) !== group(choices[n - 1])) &&
      (!query || option.kind === "go");
    return (
      <Fragment key={option.id}>
        {section &&
          (group(option) ? (
            <div className="skill-section" role="presentation">
              {group(option)}
            </div>
          ) : (
            <hr />
          ))}
        <button
          type="button"
          role="option"
          aria-selected={current}
          className="skill-option"
          ref={current ? activeRef : undefined}
          onPointerMove={() => {
            if (!current) highlight(n);
          }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => apply(option)}
          title={
            option.kind === "go" ? option.label : option.hint || option.label
          }
          data-link={option.kind === "go" || undefined}
        >
          {option.kind === "skill" && option.skill.icon ? (
            <PageGlyph icon={option.skill.icon} type="PAGE" />
          ) : (
            <Icon aria-hidden />
          )}
          <span className="truncate">{option.label}</span>
          {option.kind === "prompt" && <small>{option.hint}</small>}
          {option.kind === "go" ? (
            <ArrowUpRight aria-hidden />
          ) : current ? (
            <CornerDownLeft aria-hidden />
          ) : null}
        </button>
      </Fragment>
    );
  };
  const back = () => {
    setTemplate(null);
    requestAnimationFrame(() => (slash ? textarea : search).current?.focus());
  };
  return (
    <Popover
      open={visible}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else close();
      }}
    >
      <PopoverAnchor virtualRef={textarea} />
      <PopoverContent
        data-testid="chat-prompt-picker"
        align="start"
        side="top"
        sideOffset={slash ? 12 : 6}
        className="chat-skill-picker"
        aria-label={name}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          restore.current = true;
          if (!slash) search.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          if (!restore.current) return;
          restore.current = false;
          e.preventDefault();
          restoreChatFocus(textarea.current);
        }}
        onInteractOutside={(e) => {
          if (slash && e.target === textarea.current) e.preventDefault();
          else restore.current = false;
        }}
        onEscapeKeyDown={(e) => {
          e.stopPropagation();
          if (template) {
            e.preventDefault();
            back();
          }
        }}
      >
        {template ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              complete(renderPrompt(template, values));
            }}
          >
            <header>
              <button
                className="shell-icon focus-ring"
                type="button"
                aria-label={zh ? "返回" : "Back"}
                onClick={back}
              >
                <ArrowLeft />
              </button>
              <span className="truncate">{template.name}</span>
            </header>
            <div className="skill-variable-list scrollbar-thin">
              {template.variables.map((key, i) => (
                <label key={key}>
                  {key}
                  <input
                    autoFocus={i === 0}
                    required
                    value={Object.hasOwn(values, key) ? values[key] : ""}
                    onChange={(e) =>
                      setValues({ ...values, [key]: e.target.value })
                    }
                    className="focus-ring"
                  />
                </label>
              ))}
            </div>
            <button type="submit" className="focus-ring">
              {zh ? "插入提示词" : "Insert prompt"}
            </button>
          </form>
        ) : (
          <>
            {!slash && (
              <label className="skill-query">
                <Search />
                <input
                  ref={search}
                  autoComplete="off"
                  aria-label={zh ? "搜索技能" : "Search skills"}
                  placeholder={
                    zh ? "搜索技能和提示词…" : "Search skills and prompts…"
                  }
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
            )}
            <div
              role="listbox"
              aria-label={name}
              className="skill-options scrollbar-thin"
            >
              {choices.map(row)}
              {failed && (
                <p role="alert">
                  {zh ? "无法加载保存的提示词" : "Could not load saved prompts"}
                </p>
              )}
              {!choices.length && (
                <p>{zh ? "没有找到匹配的技能" : "No matching skills"}</p>
              )}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
