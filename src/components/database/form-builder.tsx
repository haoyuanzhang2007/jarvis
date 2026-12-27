"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowLeft, ClipboardList, Eye, GitBranch, Globe2, GripVertical, Image as Picture, LockKeyhole, Smile } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PageDecorationPicker } from "@/components/page-decoration-picker";
import { PageGlyph } from "@/components/page-glyph";
import { primaryColumn } from "@/lib/database-primary";
import { formatCell, type QueryProperty } from "@/lib/database-query";
import { createFormDraft, storeFormSchema } from "@/lib/form-builder";
import { placeQuestion, removeQuestion, showQuestion, type QuestionEdit } from "@/lib/form-questions";
import { isChoiceQuestion, type FormSchema, type FormField } from "@/lib/form-view";
import { useFlipList } from "@/lib/layout-shift";
import { editFormQuestionAction } from "@/server/actions/database";
import { useSlotMove } from "./use-pointer-move";
import { FormArt } from "./form-art";
import { FormAnswer } from "./form-answer";
import { AddQuestion, FormText, QuestionSettings } from "./form-question";
import { FormSettings, ShareForm, useFormSharing } from "./form-settings";
import type { DBProperty, DBRow } from "./database-types";

type Screen = "edit" | "preview" | "fill" | "responses";

type Props = {
  locale: string;
  workspaceId: string;
  workspaceSlug: string;
  viewId: string;
  databaseId: string;
  defaultTitle: string;
  config?: unknown;
  properties: DBProperty[];
  responseCount: number;
  responses: DBRow[];
  onOpen: (row: DBRow) => void;
  loadMore?: () => void;
  pending?: boolean;
  onOptions: (property: DBProperty) => void;
  onSave: (schema: FormSchema) => void;
  onStored: (schema: FormSchema) => void;
  render: (schema: FormSchema, preview: boolean) => ReactNode;
  toolbar: HTMLElement | null;
  canShare: boolean;
};

function Responses({ responses, responseCount, properties, onOpen, pending, loadMore, locale, schema }:
  Pick<Props,"responseCount"|"responses"|"onOpen"|"pending"|"loadMore"|"locale"|"properties"> & { schema: FormSchema }) {
  const zh = locale.startsWith("zh");
  const primary = primaryColumn(properties);
  const columns = schema.fields.filter(f => !f.hidden && f.propertyId !== primary?.id);
  const sorted = [...responses].sort((a,b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return <div className="form-responses form-in">
    <h2>{zh ? "答卷" : "Responses"} <span>{responseCount}</span></h2>
    {!responseCount ? <div className="form-end">
      <ClipboardList /><p>{zh ? "尚无答卷" : "No responses yet"}</p>
    </div> : <div className="overflow-x-auto">
      <table>
        <thead><tr>
          <th>{primary?.name || (zh ? "标题" : "Name")}</th><th>{zh ? "提交时间" : "Submitted"}</th>
          <th>{zh ? "填写者" : "Respondent"}</th>
          {columns.map(f => <th key={f.propertyId}>{f.label}</th>)}
        </tr></thead>
        <tbody>
          {sorted.map(row => <tr key={row.id} data-db-row={row.id} onClick={event => {
            if (!(event.target as Element).closest("button") && !event.defaultPrevented) onOpen(row);
          }}>
            <td><button type="button" className="focus-ring" onClick={() => onOpen(row)}>
              <PageGlyph icon={row.icon} />{row.title || (zh ? "无标题" : "Untitled")}
            </button></td>
            <td>{row.createdAt && new Date(row.createdAt).toLocaleString(locale,{ dateStyle:"medium", timeStyle:"short" })}</td>
            <td>{row.formResponse?.anonymous ? (zh ? "匿名" : "Anonymous") : row.createdByName || "—"}</td>
            {columns.map(f => {
              const property = properties.find(p => p.id === f.propertyId);
              const cell = row.propertyValues.find(v => v.propertyId === f.propertyId);
              return <td key={f.propertyId}>{property && cell && formatCell(cell.value, property as QueryProperty)}</td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>}
    {loadMore && responses.length < responseCount && <button type="button" disabled={pending} className="form-action" onClick={loadMore}>
      {zh ? "加载更多" : "Load more"} ({responses.length}/{responseCount})
    </button>}
  </div>;
}

export function FormBuilder(props: Props) {
  const { locale, workspaceId, workspaceSlug, viewId, databaseId, defaultTitle, config, properties, responseCount,
    onOptions, onSave, onStored, render, toolbar, canShare } = props;
  const zh = locale.startsWith("zh");
  const router = useRouter();
  const [screen, setScreen] = useState<Screen>(() => {
    if (typeof window === "undefined") return "edit";
    const query = new URLSearchParams(window.location.search);
    return query.get("v") === viewId && query.get("fill") === "1" ? "fill" : "edit";
  });
  const [help, setHelp] = useState("");
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const [art, setArt] = useState<"icon"|"cover"|null>(null);
  const list = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const schema = createFormDraft(properties, config, {id: viewId, databaseId, title: defaultTitle});
  // Always link to the open view, even after a form was duplicated.
  schema.id = viewId;
  schema.databaseId = databaseId;
  const fields = schema.fields.filter(f => !f.hidden);
  const ids = fields.map(f => f.propertyId);
  const primaryId = primaryColumn(properties)?.id;
  const byId = new Map(properties.map(p => [p.id, p]));
  const sharing = useFormSharing(viewId, canShare);
  const latest = useRef(schema);
  useLayoutEffect(() => { latest.current = schema; });
  const change = useCallback((screen: Screen) => {
    setScreen(screen);
    if (screen === "edit") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("fill")) {
        url.searchParams.delete("fill");
        window.history.replaceState(null,"",url.pathname + url.search + url.hash);
      }
    }
    surface.current?.scrollIntoView({block: "nearest"});
  }, []);
  useEffect(() => {
    if (screen === "edit") return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return;
      change("edit");
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [screen, change]);

  const save = (next: FormSchema) => {
    if (!next.fields.some(f => !f.hidden)) {
      toast.error(zh ? "表单至少需要一道问题。" : "Keep at least one question in this form.");
      return;
    }
    latest.current = next;
    onSave(storeFormSchema(next));
  };
  const patch = (changes: Partial<FormSchema>) => save({ ...latest.current, ...changes });
  const setQuestion = (id: string, changes: Partial<FormField>) => patch({
    fields: latest.current.fields.map(f => f.propertyId === id ? { ...f, ...changes } : f),
  });
  const edit = async (action: QuestionEdit) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await editFormQuestionAction(viewId, action);
      if ("error" in result) {
        toast.error(result.error);
        router.refresh();
        return;
      }
      onStored(result.form);
      if (action.kind === "add" || action.kind === "duplicate") setFocus(result.id);
      router.refresh();
    } catch { toast.error(zh ? "问题保存失败" : "Could not save the question."); }
    finally { setBusy(false); }
  };

  const move = (from: string, to: string) => {
    if (!to || from === to) return;
    const next = placeQuestion(latest.current, from, to);
    if (next) save(next);
    else toast.error(zh ? "请把条件题放在触发它的问题之后。" : "Place a follow-up after the question it depends on.");
  };
  const { drag, over, grab } = useSlotMove(list, ".form-question", ids, move);
  useFlipList(list, [ids.join(), screen]);
  const decoration = (kind: "icon" | "cover", name: string) =>
    <Popover open={art === kind} onOpenChange={open => setArt(open ? kind : null)}>
      <PopoverTrigger asChild>
        <button type="button" className="form-subtle">{kind === "icon" ? <Smile /> : <Picture />}{name}</button>
      </PopoverTrigger>
      <PopoverContent className="page-decoration-picker" data-kind={kind} aria-label={name}>
        <PageDecorationPicker kind={kind} workspaceId={workspaceId} locale={locale}
          value={schema[kind] || null} onSelect={value => { setArt(null); patch({ [kind]: value || undefined }); }} />
      </PopoverContent>
    </Popover>;
  const permission = !schema.accepting ? (zh ? "此表单已停止接收答卷。" : "This form is closed.")
    : sharing.url ? (zh ? "有链接的人均可填写此表单。" : "Anyone with the link can fill out this form.")
    : (zh ? "仅拥有编辑权限的成员可以填写此表单。" : "Only members with edit access can fill out this form.");
  return <div data-testid="form-builder-shell" className="form-shell" ref={surface}>
    {toolbar && createPortal(<>
      {screen !== "edit" ? <button type="button" className="form-action focus-ring" onClick={() => change("edit")}>
        <ArrowLeft />{zh ? "返回表单编辑器" : "Back to form builder"}
      </button> : <>
        <FormSettings schema={schema} count={responseCount} zh={zh} patch={patch}
          respond={() => change("fill")} responses={() => change("responses")} />
        <button type="button" className="form-action focus-ring" disabled={!fields.length} onClick={() => change("preview")}>
          <Eye />{zh ? "预览" : "Preview"}
        </button>
      </>}
      {canShare && <ShareForm schema={schema} properties={properties} workspaceSlug={workspaceSlug}
        sharing={sharing} patch={patch} zh={zh} />}
    </>, toolbar)}
    {screen === "responses" ? <Responses {...props} schema={schema} /> : screen !== "edit" ?
      <div className="form-in" key={screen}>
        {screen === "preview" && <p className="form-preview">{zh ? "预览 · 答卷不会保存" : "Preview · Responses won’t be saved"}</p>}
        {render(schema, screen === "preview")}
      </div> :
      <div className="form-paper form-edit form-in" aria-label={zh ? "表单编辑器" : "Form builder"}>
        <header className="form-head">
          <FormArt schema={schema} />
          <div className="form-decorations">
            {decoration("icon", zh ? "表单图标" : "Form icon")}{decoration("cover", zh ? "表单封面" : "Form cover")}
          </div>
          <FormText label={zh ? "表单标题" : "Form title"} placeholder={zh ? "无标题表单" : "Untitled form"}
            value={schema.title} className="form-title" save={title => patch({title})} />
          <FormText label={zh ? "表单说明" : "Form description"} placeholder={zh ? "说明（选填）" : "Description (optional)"}
            value={schema.description} className="form-description" max={500} multiline save={description => patch({description})} />
        </header>
        <div className="form-notice">{sharing.url && schema.accepting ? <Globe2 /> : <LockKeyhole />}{permission}
          {canShare && <button type="button" className="form-subtle ms-auto" onClick={() => sharing.setOpen(true)}>{zh ? "更改" : "Change"}</button>}
        </div>
        <div ref={list} className="form-questions" aria-busy={busy}>
          {fields.map((field,index) => {
            const id = field.propertyId;
            const p = byId.get(id);
            if (!p) return null;
            const synced = field.syncName ?? field.label === p.name;
            const showHelp = help === id || !!field.help;
            const rule = field.showIf;
            const trigger = rule && byId.get(rule.propertyId);
            const option = rule && trigger?.config?.options?.find(o => o.id === rule.optionId);
            return <section className="form-question" key={id} data-flip-id={id} data-drag={drag === id || undefined}
              data-drop={over === id && drag !== id ? (ids.indexOf(drag) < index ? "after" : "before") : undefined}>
              <button type="button" className="db-tool form-grip focus-ring" disabled={busy || ids.length < 2}
                aria-label={(zh ? "移动问题 " : "Move question ") + field.label}
                title={zh ? "拖动排序 · ⌥↑↓" : "Drag to reorder · ⌥↑↓"}
                onKeyDown={event => {
                  if (!event.altKey || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
                  event.preventDefault(); event.stopPropagation();
                  move(id, ids[index + (event.key === "ArrowDown" ? 1 : -1)]);
                }} onPointerDown={e => grab(e,id)}><GripVertical /></button>
              <QuestionSettings property={p} field={field} previous={fields.slice(0,index)} first={!index} last={index === ids.length-1}
                primary={primaryId === id} locale={locale} disabled={busy} edit={edit} move={delta => move(id,ids[index+delta])}
                options={() => onOptions(p)} remove={() => save(removeQuestion(latest.current, id))}
                patch={next => setQuestion(id,next)} hasHelp={showHelp}
                setHelp={show => { setHelp(show ? id : ""); if (!show) setQuestion(id, {help:undefined}); }} />
              {rule && <p className="form-branch"><GitBranch />{trigger && option ?
                `${trigger.name} → ${option.name}` : (zh ? "请更新显示条件" : "Update this question’s condition")}</p>}
              <div className="form-heading">
                <FormText label={(zh ? "问题 " : "Question ") + (index + 1)}
                  placeholder={zh ? "问题" : "Question"} className="form-label" focus={focus === id}
                  max={synced ? 80 : 200} value={field.label}
                  save={label => synced ? void edit({ kind: "rename", propertyId:id, label }) : setQuestion(id, {label})} />
                {field.required && <span className="form-required" aria-label={zh ? "必填" : "Required"}>*</span>}
              </div>
              {showHelp && <FormText label={(zh ? "问题说明 " : "Description for ") + field.label}
                placeholder={zh ? "添加说明" : "Add a description"} className="form-help" multiline max={500}
                focus={help === id} value={field.help} save={text => setQuestion(id,{help:text})} />}
              {["MULTI_SELECT","PEOPLE"].includes(p.type) && <p className="form-help">{field.maxSelections ?
                (zh ? `最多选择 ${field.maxSelections} 项` : `Select up to ${field.maxSelections}`) :
                (zh ? "填写者可以选择任意数量的选项" : "Respondents can select as many as they like")}</p>}
              <div className="form-answer">
                <FormAnswer field={field} property={p} locale={locale} value={undefined} editable={false} builder onChange={() => {}} />
              </div>
              {isChoiceQuestion(p.type) && <button className="form-subtle form-edit-options" type="button" onClick={() => onOptions(p)}>
                {p.config?.options?.length ? (zh ? "编辑选项" : "Edit options") : (zh ? "添加选项" : "Add options")}
              </button>}
            </section>;
          })}
        </div>
        <AddQuestion properties={properties} locale={locale} hidden={schema.fields.filter(f => f.hidden)}
          disabled={busy} show={id => save(showQuestion(latest.current, id))} add={edit} />
        <footer>
          <button type="button" className="form-submit focus-ring" data-color={schema.buttonColor || "blue"}
            disabled={!fields.length || !schema.accepting} onClick={() => change("fill")}>{zh ? "填写表单" : "Fill out form"}</button>
          <button type="button" className="form-subtle" onClick={() => change("responses")}><ClipboardList />
            {zh ? "答卷" : "Responses"} ({responseCount})</button>
        </footer>
      </div>}
  </div>;
}
