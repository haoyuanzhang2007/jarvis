/**
 * Form layout for the database surface.
 *
 * Extracted from ./view-renderers; the public import path stays stable through
 * that module's re-export. The resolved plan is pure; the renderer only maps
 * accepted answers back to the row-creation seam.
 */
"use client";

import { useRef, useState } from "react";
import { Check, Inbox, LockKeyhole } from "lucide-react";
import { t } from "@/lib/i18n";
import {
  buildFormSchema, defaultAnswers, describeForm, publicFormFields, parseFormSchema,
  toRowValues, validateSubmission, visibleAnswerFields, isAnswerablePropertyType,
  type FormDescription, type FormField, type FormIssue, type FormSchema,
} from "@/lib/form-view";
import type { DBProperty } from "./database-types";
import { skeletonCount } from "./view-renderers-helpers";
import { FormAnswer, type RespondentContext } from "./form-answer";
import { FormArt } from "./form-art";

export * from "./view-renderers-helpers";

export type FormPlan = {
  /** Stored form schema with each field enriched from the live property. */
  schema: FormSchema;
  /** The visible (non-hidden) questions, in order. */
  fields: FormField[];
  /** Display metadata: title, description, submit label, success message. */
  meta: FormDescription;
};

export function resolveFormPlan(
  properties: DBProperty[],
  config: unknown,
  options: { publicMode?: boolean } = {},
): FormPlan {
  const parsed = parseFormSchema(config);
  const propertyById = new Map(properties.map((property) => [property.id, property]));
  const resolvedFields =
    parsed.fields.length > 0 ? parsed.fields : buildFormSchema(properties, config);
  const fields = resolvedFields.filter(field => isAnswerablePropertyType(propertyById.get(field.propertyId)?.type)).map((field) => {
    const property = propertyById.get(field.propertyId);
    if (!property) return field;
    return {
      ...field,
      label: field.syncName === true ? property.name : field.label,
      type: property.type,
      config: (property.config ?? {}) as Record<string, unknown>,
    };
  });
  const schema: FormSchema = {
    ...parsed,
    fields: options.publicMode === true ? publicFormFields(fields) : fields,
  };
  return {
    schema,
    fields: schema.fields.filter((field) => field.hidden !== true),
    meta: describeForm(schema),
  };
}

/** Preview follows the same validation and confirmation path, with no writes. */
export function FormView({
  locale,
  properties,
  config,
  onSubmit,
  loading = false,
  publicMode = false,
  preview, members, viewerId, workspaceId,
}: RespondentContext & {
  locale: string;
  properties: DBProperty[];
  /** Stored form configuration (`config.form`); every value is untrusted JSON. */
  config?: unknown;
  /**
   * Persist an accepted submission: receives the mapped property values for a
   * new row, in field order. Absent → the form renders read-only.
   */
  onSubmit?: (
    values: { propertyId: string; value: unknown }[],
  ) => void | Promise<{ ok: true } | { error: string }>;
  /** Render the loading skeleton (matching the final layout) instead of fields. */
  loading?: boolean;
  /** Anonymous public link: hide pickers/uploads that need a signed-in user. */
  publicMode?: boolean;
}) {
  const { schema, meta } = resolveFormPlan(properties, config, {
    publicMode,
  });
  const propertyById = new Map(properties.map((property) => [property.id, property]));
  // Pre-fill any stored field defaults so a fresh respondent starts where the
  // form config says; a form with no defaults is exactly as empty as before.
  const [answers, setAnswers] = useState<Record<string, unknown>>(() =>
    defaultAnswers(schema),
  );
  const [issues, setIssues] = useState<FormIssue[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const editable = (onSubmit !== undefined || !!preview) && !pending;
  const fields = visibleAnswerFields(schema, answers);
  const zh = locale.startsWith("zh");

  if (loading) {
    return (
      <div
        data-testid="form-skeleton"
        aria-busy="true"
        className="mx-auto max-w-xl space-y-4 rounded-lg border border-border p-4"
      >
        {Array.from({ length: skeletonCount("form") }).map((_, index) => (
          <div key={index} className="space-y-2">
            <span className="notion-skeleton block h-3 w-24 rounded-sm" />
            <span className="notion-skeleton block h-9 w-full rounded-sm" />
          </div>
        ))}
      </div>
    );
  }

  if (!meta.accepting && !preview) {
    return <div role="status" className="form-paper form-end" data-testid="form-closed">
      <LockKeyhole />
      <h2>{meta.title}</h2>
      <p>{zh ? "此表单已停止接收答卷。" : "This form is no longer accepting responses."}</p>
    </div>;
  }

  if (fields.length === 0) {
    return (
      <div
        className="notion-empty mx-auto max-w-xl rounded-lg border border-dashed border-border"
        data-testid="form-empty"
      >
        <span className="notion-empty-icon" aria-hidden="true">
          <Inbox className="h-5 w-5" />
        </span>
        <p className="text-sm font-medium text-fg">{t(locale, "dbNoRows")}</p>
        <p className="text-xs">{t(locale, "dbNoRowsHint")}</p>
      </div>
    );
  }

  const setAnswer = (propertyId: string, value: unknown) => {
    setAnswers((current) => {
      const next = { ...current };
      // A cleared editor (empty text/number) writes nothing, mirroring an
      // unanswered optional question; objects like `{ checked: false }` stay.
      if (value === undefined || value === null) {
        if (fields.find(f => f.propertyId === propertyId)?.default === undefined) delete next[propertyId];
        else next[propertyId] = null;
      }
      else next[propertyId] = value;
      return next;
    });
    // Editing a field clears its previous error so the form can be resubmitted.
    setIssues((current) =>
      current.some((issue) => issue.propertyId === propertyId)
        ? current.filter((issue) => issue.propertyId !== propertyId)
        : current,
    );
    setSubmitError(null);
  };

  const submit = () => {
    if (!editable) return;
    // Client-side validation through the same engine the server action uses,
    // so only an acceptable submission is handed to the create-row seam.
    const validation = validateSubmission(schema, answers);
    if (!validation.ok) {
      setIssues(validation.issues);
      requestAnimationFrame(() => {
        const item = form.current?.querySelector<HTMLElement>('[data-invalid="true"]');
        item?.scrollIntoView({ block: "center" });
        item?.querySelector<HTMLElement>("input:not(:disabled),textarea,button")?.focus({preventScroll: true});
      });
      return;
    }
    setIssues([]);
    setSubmitError(null);
    const values = toRowValues(schema, answers);
    if (preview) {
      setSubmitted(true);
      return;
    }
    if (!onSubmit) return;
    const submitValues = onSubmit;
    // Promise.resolve() also turns a synchronous throw from an older parent
    // into the same error path, so the form never gets stuck in `pending`.
    setPending(true);
    void Promise.resolve()
      .then(async () => submitValues(values))
      .then((result) => {
        if (result && "error" in result) {
          setSubmitError(result.error);
          return;
        }
        setAnswers(defaultAnswers(schema));
        setSubmitted(true);
      })
      .catch(() => setSubmitError("Could not submit the form. Try again."))
      .finally(() => setPending(false));
  };


  if (submitted) {
    return <div data-testid="form-success" role="status" className="form-paper form-end">
      <span className="form-success-icon"><Check /></span>
      <h2>{schema.confirmationTitle || (zh ? "感谢填写！" : "Thank you!")}</h2>
      {(!preview || schema.successMessage) && <p>{meta.successMessage}</p>}
      {preview && <small>{zh ? "这是预览，未保存答卷。" : "Preview only. No response was saved."}</small>}
      {(schema.allowAnother !== false || preview) && <button type="button" className="form-link focus-ring"
        data-testid="form-add-another" onClick={() => { setSubmitted(false); setAnswers(defaultAnswers(schema)); }}>
        {zh ? "再提交一份答卷" : "Submit another response"}
      </button>}
    </div>;
  }

  return (
    <form className="form-paper" data-testid="form-view" ref={form} noValidate
      onSubmit={event => { event.preventDefault(); submit(); }}>
      <header className="form-head">
        <FormArt schema={schema} publicMode={publicMode} />
        {meta.title && <h2 data-testid="form-title">{meta.title}</h2>}
        {meta.description && <p>{meta.description}</p>}
      </header>
      {fields.map(field => {
        const id = field.propertyId;
        const property = propertyById.get(id);
        if (!property) return null;
        const issue = issues.find(candidate => candidate.propertyId === id);
        return <section key={id} className="form-question" data-invalid={!!issue}
          role="group" aria-label={field.label} aria-describedby={issue ? "issue-" + id : undefined}>
          <h3>{field.label}{field.required && <span className="form-required" aria-hidden>*</span>}</h3>
          {field.help && <p className="form-help">{field.help}</p>}
          {field.maxSelections && (field.type === "MULTI_SELECT" || field.type === "PEOPLE") &&
            <p className="form-help">{zh ? `最多选择 ${field.maxSelections} 项` : `Select up to ${field.maxSelections}`}</p>}
          <div className="form-answer focus-within:shadow-[var(--shadow-focus)]">
            <FormAnswer field={field} locale={locale} property={property}
              value={Object.hasOwn(answers, id) ? answers[id] : field.default}
              editable={editable} members={members} workspaceId={workspaceId} viewerId={viewerId}
              preview={preview} onChange={value => setAnswer(id, value)} />
          </div>
          {issue && <ul role="alert" id={"issue-" + id} data-testid={`form-issue-${id}`} className="text-sm text-danger">
            {issue.errors.map(error => <li key={error.code}>{error.message}</li>)}
          </ul>}
        </section>;
      })}
      {submitError && <p role="alert" data-testid="form-submit-error" className="text-sm text-danger">{submitError}</p>}
      {(onSubmit || preview) && <button className="form-submit focus-ring" data-color={schema.buttonColor ?? "blue"}
        type="submit" data-testid="form-submit" aria-label={meta.submitLabel} disabled={pending} aria-busy={pending}>
        {pending ? t(locale, "saving") : meta.submitLabel}
      </button>}
    </form>
  );
}

