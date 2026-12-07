"use client";

import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useActionState, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Link } from "@/i18n/navigation";
import type { FieldError, FormValues, SettingsField } from "@/lib/events/rules";
import { MAX_UPCOMING_EVENTS } from "@/lib/limits";
import { cn } from "@/lib/utils";
import { createEventAction, type SettingsFormState, updateEventAction } from "./actions";

export type LockReason = "lockedAfterPublish" | "lockedAfterOpen" | "lockedAfterDraw";

type Props = {
  /** Omit to create a new event. */
  eventId?: string;
  initial: FormValues;
  locked?: Partial<Record<SettingsField, LockReason>>;
  timeZones: string[];
  currencies: string[];
};

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive md:text-sm dark:bg-input/30";

export function EventForm({ eventId, initial, locked = {}, timeZones, currencies }: Props) {
  const t = useTranslations("EventForm");
  const locale = useLocale();
  const action = useMemo(
    () => (eventId ? updateEventAction.bind(null, eventId) : createEventAction.bind(null, locale)),
    [eventId, locale],
  );
  const [state, formAction, pending] = useActionState<SettingsFormState, FormData>(action, { status: "idle" });
  const values: FormValues = { ...initial, ...state.values };
  const errors = state.fieldErrors ?? {};
  const [revealOn, setRevealOn] = useState(initial.revealEnabled === "on");
  // Times as typed (YYYY-MM-DDTHH:mm sorts as text), to warn about a reveal that comes first.
  const [exchangeTyped, setExchangeTyped] = useState(values.exchangeAt ?? "");
  const [revealTyped, setRevealTyped] = useState(values.revealAt ?? "");
  const revealFirst = revealOn && exchangeTyped !== "" && revealTyped !== "" && revealTyped < exchangeTyped;

  const fieldProps = (name: SettingsField) => ({
    id: name,
    name,
    defaultValue: values[name],
    disabled: Boolean(locked[name]),
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${name}-error` : undefined,
  });

  const field = (name: SettingsField, label: string, control: ReactNode, hint?: string) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      {control}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {locked[name] && <p className="text-xs text-muted-foreground">{t(locked[name])}</p>}
      {errors[name] && <ErrorText id={`${name}-error`} code={errors[name]} />}
    </div>
  );

  const zones = timeZones.includes(values.timezone) ? timeZones : [values.timezone, ...timeZones];
  const moneyList = currencies.includes(values.currency) ? currencies : [values.currency, ...currencies];

  return (
    <form action={formAction} className="flex flex-col gap-8" noValidate>
      <Section title={t("basics")}>
        {field("name", t("name"), <Input {...fieldProps("name")} maxLength={120} placeholder={t("namePlaceholder")} />)}
        {field(
          "description",
          t("description"),
          <Textarea {...fieldProps("description")} maxLength={1000} rows={3} placeholder={t("descriptionPlaceholder")} />,
        )}
        <fieldset className="flex flex-col gap-1.5" disabled={Boolean(locked.mode)}>
          <legend className="mb-1.5 text-sm font-medium">{t("mode")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["wishlist", "surprise"] as const).map((mode) => (
              <label
                key={mode}
                className="flex cursor-pointer gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-primary/5 has-disabled:cursor-not-allowed has-disabled:opacity-60"
              >
                <input
                  type="radio"
                  name="mode"
                  value={mode}
                  defaultChecked={values.mode === mode}
                  className="mt-1 accent-primary"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">{t(mode === "wishlist" ? "modeWishlist" : "modeSurprise")}</span>
                  <span className="text-xs text-muted-foreground">
                    {t(mode === "wishlist" ? "modeWishlistHint" : "modeSurpriseHint")}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {locked.mode && <p className="text-xs text-muted-foreground">{t(locked.mode)}</p>}
          {errors.mode && <ErrorText id="mode-error" code={errors.mode} />}
        </fieldset>
      </Section>

      <Section title={t("budgetSection")}>
        <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
          {field("budget", t("budget"), <Input {...fieldProps("budget")} inputMode="decimal" autoComplete="off" />)}
          {field(
            "currency",
            t("currency"),
            <select {...fieldProps("currency")} className={selectClass}>
              {moneyList.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>,
          )}
        </div>
      </Section>

      <Section title={t("schedule")}>
        {field(
          "timezone",
          t("timezone"),
          <select {...fieldProps("timezone")} className={selectClass}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replaceAll("_", " ")}
              </option>
            ))}
          </select>,
          t("timezoneHint"),
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {field("joiningOpensAt", t("joiningOpensAt"), <Input type="datetime-local" {...fieldProps("joiningOpensAt")} />)}
          {field("joiningClosesAt", t("joiningClosesAt"), <Input type="datetime-local" {...fieldProps("joiningClosesAt")} />)}
        </div>
        {field("drawAt", t("drawAt"), <Input type="datetime-local" {...fieldProps("drawAt")} />, t("drawHint"))}
      </Section>

      <Section title={t("extras")}>
        {field(
          "exchangeAt",
          t("exchangeAt"),
          <Input type="datetime-local" {...fieldProps("exchangeAt")} onChange={(e) => setExchangeTyped(e.target.value)} />,
        )}
        <div className="flex items-center gap-2">
          <Checkbox id="revealEnabled" name="revealEnabled" value="on" checked={revealOn} onCheckedChange={setRevealOn} />
          <Label htmlFor="revealEnabled">{t("revealEnabled")}</Label>
        </div>
        {revealOn &&
          field(
            "revealAt",
            t("revealAt"),
            <Input type="datetime-local" {...fieldProps("revealAt")} onChange={(e) => setRevealTyped(e.target.value)} />,
          )}
        {revealFirst && (
          <p role="status" className="text-sm text-amber-700 dark:text-amber-400">
            {t("revealBeforeExchange")}
          </p>
        )}
      </Section>

      <div className="flex flex-col gap-3">
        <p aria-live="polite" className={cn("text-sm", state.status === "saved" ? "text-emerald-600" : "text-destructive")}>
          {state.status === "invalid" && t("formError")}
          {state.status === "error" &&
            (state.error === "eventLimit" ? t("eventLimit", { max: MAX_UPCOMING_EVENTS }) : t("errorGeneric"))}
          {state.status === "saved" && !pending && t("saved")}
        </p>
        <div className="flex gap-2">
          <Button type="submit" disabled={pending}>
            {eventId ? (pending ? t("saving") : t("save")) : pending ? t("creating") : t("create")}
          </Button>
          {!eventId && (
            <Link href="/dashboard" className="inline-flex h-8 items-center px-3 text-sm text-muted-foreground hover:text-foreground">
              {t("cancel")}
            </Link>
          )}
        </div>
      </div>
    </form>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  );
}

function ErrorText({ id, code }: { id: string; code: FieldError }) {
  const t = useTranslations("EventForm.errors");
  return (
    <p id={id} className="text-xs text-destructive">
      {t(code)}
    </p>
  );
}
