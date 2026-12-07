"use client";

import { useTranslations } from "next-intl";
import { useActionState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { DrawStatus, ExclusionRule } from "@/lib/draw/service";
import { MAX_EXCLUSIONS_PER_EVENT, MIN_PEOPLE } from "@/lib/limits";
import { addRuleAction, removeRuleAction, type RuleFormState } from "./draw-actions";

const idle: RuleFormState = { status: "idle" };

const KNOWN_ERRORS = ["samePerson", "alreadyExists", "ruleLimit", "afterDraw", "blocksDraw", "notFound"] as const;

const selectClass =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

type Props = {
  eventId: string;
  status: DrawStatus;
  rules: ExclusionRule[];
  people: { id: string; name: string }[];
  /** False once the draw is recorded: rules can no longer change. */
  canEdit: boolean;
  /** Rules can still be removed (not added) after the draw, until the exchange day. */
  canRemove: boolean;
  /** The draw time has passed but the event hasn't been drawn. */
  overdue: boolean;
  /** The draw time, already formatted in the event's time zone. */
  drawAtLabel: string;
};

export function DrawPanel({ eventId, status, rules, people, canEdit, canRemove, overdue, drawAtLabel }: Props) {
  const t = useTranslations("Draw");

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-sm" aria-live="polite">
          {status.state === "drawn" && t("statusDrawn", { people: status.people })}
          {status.state === "ready" && t("statusReady", { joined: status.joined })}
          {status.state === "tooFew" && t("statusTooFew", { joined: status.joined, min: MIN_PEOPLE })}
          {status.state === "impossible" && (
            <span className="text-destructive">{t("statusImpossible", { joined: status.joined })}</span>
          )}
        </p>
        {status.state !== "drawn" && !overdue && <p className="text-sm text-muted-foreground">{t("runsAt", { date: drawAtLabel })}</p>}
        {status.state !== "drawn" && overdue && <p className="text-sm text-destructive">{t("overdue")}</p>}
      </div>

      {(canEdit || rules.length > 0) && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="font-medium">{t("rulesTitle")}</h3>
            {canEdit && <p className="text-sm text-muted-foreground">{t("rulesHint")}</p>}
            {!canEdit && canRemove && <p className="text-sm text-muted-foreground">{t("rulesAfterDrawHint")}</p>}
          </div>

          {rules.length === 0 ? (
            <p className="rounded-xl border border-dashed px-4 py-4 text-center text-sm text-muted-foreground">{t("noRules")}</p>
          ) : (
            <>
              <ul className="divide-y rounded-xl border">
                {rules.map((rule) => (
                  <RuleRow key={rule.id} eventId={eventId} rule={rule} canRemove={canRemove} />
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">{t("ruleCount", { count: rules.length, max: MAX_EXCLUSIONS_PER_EVENT })}</p>
            </>
          )}

          {canEdit &&
            (people.length < 2 ? (
              <p className="text-sm text-muted-foreground">{t("needTwo")}</p>
            ) : (
              // A new key after each added or removed rule clears the old message and choices.
              <AddRuleForm key={rules.map((r) => r.id).join()} eventId={eventId} people={people} />
            ))}
        </div>
      )}
    </section>
  );
}

function RuleRow({ eventId, rule, canRemove }: { eventId: string; rule: ExclusionRule; canRemove: boolean }) {
  const t = useTranslations("Draw");
  const remove = useMemo(() => removeRuleAction.bind(null, eventId, rule.id), [eventId, rule.id]);
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-2">
      <span className="min-w-0 break-words text-sm">{t("ruleLabel", { a: rule.aName, b: rule.bName })}</span>
      {canRemove && (
        <form action={remove}>
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            className="text-destructive"
            aria-label={t("removeRuleLabel", { a: rule.aName, b: rule.bName })}
          >
            {t("removeRule")}
          </Button>
        </form>
      )}
    </li>
  );
}

function AddRuleForm({ eventId, people }: { eventId: string; people: { id: string; name: string }[] }) {
  const t = useTranslations("Draw");
  const action = useMemo(() => addRuleAction.bind(null, eventId), [eventId]);
  const [state, formAction, pending] = useActionState(action, idle);

  const code = state.status === "error" ? state.error : undefined;
  const message = code
    ? (KNOWN_ERRORS as readonly string[]).includes(code)
      ? t(`errors.${code as (typeof KNOWN_ERRORS)[number]}`, { max: MAX_EXCLUSIONS_PER_EVENT })
      : t("errors.generic")
    : null;

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rule-a">{t("personA")}</Label>
          <select id="rule-a" name="a" required key={`a-${state.values?.a ?? ""}`} defaultValue={state.values?.a ?? ""} className={selectClass}>
            <option value="" disabled>
              {t("choose")}
            </option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="rule-b">{t("personB")}</Label>
          <select id="rule-b" name="b" required key={`b-${state.values?.b ?? ""}`} defaultValue={state.values?.b ?? ""} className={selectClass}>
            <option value="" disabled>
              {t("choose")}
            </option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? t("adding") : t("addRule")}
        </Button>
      </div>
    </form>
  );
}
