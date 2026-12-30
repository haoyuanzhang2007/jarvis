"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ClipboardList, Copy, FileInput, Globe2, Link2, LockKeyhole, Settings2, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { TAG_PALETTE } from "@/lib/design-tokens";
import { publicQuestionAvailability } from "@/lib/form-builder";
import { DEFAULT_SUCCESS_MESSAGE, type FormSchema } from "@/lib/form-view";
import { createFormShareLinkAction, getFormShareLinkStateAction, revokeFormShareLinkAction } from "@/server/actions/share";
import type { DBProperty } from "./database-types";

export type FormSettingsProps = {
  schema: FormSchema;
  zh: boolean;
  patch: (patch: Partial<FormSchema>) => void;
};

export function FormSettings({ schema, zh, patch, count, respond, responses }: FormSettingsProps & {
  count: number; respond: () => void; responses: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState(false);
  const title = zh ? "表单设置" : "Form settings";
  const submitLabel = zh ? "提交页面" : "Submit screen";
  const color = schema.buttonColor || "blue";
  return <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setScreen(false); }}>
    <PopoverTrigger asChild>
      <button type="button" className="db-tool focus-ring" aria-label={title} title={title}><Settings2 /></button>
    </PopoverTrigger>
    <PopoverContent aria-label={title} className="form-panel" align="end">
      <header>
        {screen && <button type="button" className="db-tool" aria-label={zh ? "返回" : "Back"} onClick={() => setScreen(false)}><ChevronLeft /></button>}
        {screen ? submitLabel : title}
        <button type="button" className="db-tool ms-auto" aria-label={zh ? "关闭" : "Close"} onClick={() => setOpen(false)}><X /></button>
      </header>
      {screen ? <div className="form-options form-in">
        <label>{zh ? "按钮文本" : "Button text"}
          <input key={schema.submitLabel} type="text" maxLength={40} defaultValue={schema.submitLabel}
            placeholder={zh ? "提交" : "Submit"} onBlur={e => patch({submitLabel: e.target.value})} />
        </label>
        <span>{zh ? "按钮颜色" : "Button color"}</span>
        <div className="form-colors">
          {TAG_PALETTE.map(hue => <button key={hue} type="button" aria-label={hue} title={hue}
            aria-pressed={hue === color} data-color={hue} onClick={() => patch({ buttonColor: hue })}>
            {hue === color && <Check />}
          </button>)}
        </div>
        <hr />
        <label>{zh ? "确认标题" : "Confirmation title"}
          <input type="text" defaultValue={schema.confirmationTitle} maxLength={200}
            placeholder={zh ? "感谢填写！" : "Thank you!"} onBlur={e => patch({confirmationTitle: e.target.value})}/>
        </label>
        <label>{zh ? "确认信息" : "Confirmation message"}
          <textarea rows={3} defaultValue={schema.successMessage} maxLength={200} placeholder={DEFAULT_SUCCESS_MESSAGE}
            onBlur={e => patch({successMessage: e.target.value})} />
        </label>
        <Switch size="sm" label={zh ? "允许再次提交" : "Allow another response"}
          checked={schema.allowAnother !== false} onCheckedChange={allowAnother => patch({allowAnother})} />
      </div> : <div className="form-in">
        <button type="button" className="db-settings-link" onClick={() => setScreen(true)}>
          <FileInput />{submitLabel}<ChevronRight className="ms-auto" />
        </button>
        <button type="button" className="db-settings-link" onClick={() => { setOpen(false); responses(); }}>
          <ClipboardList />{zh ? "答卷" : "Responses"}<span className="ms-auto text-muted">{count}</span>
        </button>
        <button type="button" className="db-settings-link" disabled={!schema.accepting}
          onClick={() => { setOpen(false); respond(); }}>
          <FileInput />{zh ? "填写表单" : "Fill out form"}
        </button>
        <hr />
        <Switch size="sm" label={zh ? "接收答卷" : "Accepting responses"}
          checked={schema.accepting} onCheckedChange={accepting => patch({accepting})} />
      </div>}
    </PopoverContent>
  </Popover>;
}

export function useFormSharing(viewId: string, enabled: boolean) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const version = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const seq = ++version.current;
    let current = true;
    setError("");
    void getFormShareLinkStateAction(viewId).then(link => {
      if (current && seq === version.current) setUrl(link.published ? link.url : null);
    }).catch(() => {
      if (current && seq === version.current) setError("Could not load sharing settings.");
    });
    return () => { current = false; };
  }, [open, enabled, viewId]);
  const change = async (publish: boolean) => {
    ++version.current;
    setBusy(true);
    setError("");
    try {
      const result = publish ? await createFormShareLinkAction(viewId) : await revokeFormShareLinkAction(viewId);
      if ("error" in result) setError(result.error);
      else setUrl("url" in result ? result.url : null);
    } catch { setError("Could not update sharing settings."); }
    finally { setBusy(false); }
  };
  return { open, setOpen, url, busy, change, error, setError };
}

export function ShareForm({ schema, zh, patch, properties, sharing, workspaceSlug }: FormSettingsProps & {
  properties: DBProperty[]; sharing: ReturnType<typeof useFormSharing>; workspaceSlug: string;
}) {
  const { open, setOpen, url, change, busy, error, setError } = sharing;
  const [copied, setCopied] = useState(false);
  const { unsupported, hasPublic } = publicQuestionAvailability(schema.fields, properties);
  const share = zh ? "分享表单" : "Share form";
  const local = typeof window !== "undefined" && ["127.0.0.1","localhost","[::1]"].includes(window.location.hostname);
  const internal = "/w/" + encodeURIComponent(workspaceSlug) + "/" + encodeURIComponent(schema.databaseId)
    + "?v=" + encodeURIComponent(schema.id) + "&fill=1";
  const address = typeof window !== "undefined" ? new URL(url || internal, window.location.origin).href : "";
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); }
    catch { setError(zh ? "请选中链接并复制。" : "Select and copy the form link."); }
  };
  return <Popover open={open} onOpenChange={next => { setCopied(false); setOpen(next); }}>
    <PopoverTrigger asChild>
      <button type="button" className="form-action focus-ring" data-blue>{share}</button>
    </PopoverTrigger>
    <PopoverContent align="end" className="form-panel form-sharing" aria-label={share} data-testid="form-builder-public">
      <header>{share}
        <button type="button" className="db-tool ms-auto" aria-label={zh ? "关闭" : "Close"} onClick={() => setOpen(false)}><X /></button>
      </header>
      <div className="form-options">
        <Switch size="sm" label={zh ? "接收答卷" : "Accepting responses"} checked={schema.accepting}
          onCheckedChange={accepting => patch({accepting})} />
        <p className="form-who">{!url ? <LockKeyhole /> : <Globe2 />}
          {!schema.accepting ? (zh ? "已关闭" : "No access") : url ? (zh ? "拥有链接的任何人" : "Anyone with the link") :
            (zh ? "有编辑权限的工作区成员" : "Workspace members with edit access")}
        </p>
        {local && <p>{zh ? "当前服务仅在这台电脑上可用。" : "This local link works only on this computer."}</p>}
        {!!unsupported && <p>{zh ? `${unsupported} 道题需要登录，公开表单将自动隐藏。` :
          `${unsupported} question(s) require sign-in and stay hidden on the public form.`}</p>}
        <button type="button" className="db-settings-link" disabled={busy || url === undefined || (!url && (!hasPublic || !schema.accepting))}
          onClick={() => { setCopied(false); void change(!url); }}>
          <Link2 />{url ? (zh ? "移除公开链接" : "Remove public link") : (zh ? "创建公开链接" : "Create public link")}
        </button>
        {schema.accepting && <div className="form-copy">
          <input type="text" readOnly aria-label={zh ? "表单链接" : "Form link"} value={address} onClick={e => e.currentTarget.select()} />
          <button className="form-action" type="button" onClick={() => void copy()} disabled={busy}>
            {copied ? <Check /> : <Copy />}{copied ? (zh ? "已复制" : "Copied") : (zh ? "复制链接" : "Copy link")}
          </button>
        </div>}
        {error && <p role="alert">{error}</p>}
      </div>
    </PopoverContent>
  </Popover>;
}

