"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState, useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OrganizerEntry } from "@/lib/events/service";
import { INVITE_EMAILS_PER_DAY } from "@/lib/limits";
import {
  addCoOrganizerAction,
  deleteEventAction,
  leaveEventAction,
  publishEventAction,
  removeCoOrganizerAction,
  type SimpleState,
} from "../actions";

const idle: SimpleState = { status: "idle" };

export function PublishCard({ eventId }: { eventId: string }) {
  const t = useTranslations("EventPage");
  const action = useMemo(() => publishEventAction.bind(null, eventId), [eventId]);
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{t("publishTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("publishBody")}</p>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {state.error === "datesPassed" ? t("publishDatesPassed") : t("errorGeneric")}
        </p>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? t("publishing") : t("publish")}
      </Button>
    </form>
  );
}

const addErrorKey = {
  invalidEmail: "invalidEmail",
  alreadyOrganizer: "alreadyOrganizer",
  limitReached: "limitReached",
  inviteLimit: "inviteLimit",
  emailFailed: "emailFailed",
  forbidden: "forbidden",
} as const;

export function OrganizersPanel({
  eventId,
  organizers,
  canManage,
  max,
}: {
  eventId: string;
  organizers: OrganizerEntry[];
  canManage: boolean;
  max: number;
}) {
  const t = useTranslations("EventPage");
  const locale = useLocale();
  const action = useMemo(() => addCoOrganizerAction.bind(null, eventId, locale), [eventId, locale]);
  const [state, formAction, pending] = useActionState(action, idle);
  const coCount = organizers.filter((o) => o.role === "co_organizer").length;
  const errorKey = state.error && state.error in addErrorKey ? addErrorKey[state.error as keyof typeof addErrorKey] : null;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("organizersTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("organizersHint")}</p>
      </div>

      <ul className="divide-y rounded-xl border">
        {organizers.map((o) => (
          <li key={o.id} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium">
                {o.email}
                {o.isYou && <span className="font-normal text-muted-foreground"> ({t("you")})</span>}
              </span>
              {!o.accepted && <span className="text-xs text-muted-foreground">{t("pending")}</span>}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge variant={o.role === "owner" ? "default" : "secondary"}>
                {o.role === "owner" ? t("owner") : t("coOrganizer")}
              </Badge>
              {canManage && o.role === "co_organizer" && (
                <form action={removeCoOrganizerAction.bind(null, eventId, o.id)}>
                  <Button type="submit" variant="ghost" size="sm" aria-label={t("removeLabel", { email: o.email })}>
                    {t("remove")}
                  </Button>
                </form>
              )}
            </div>
          </li>
        ))}
      </ul>

      {canManage &&
        (coCount < max ? (
          <form action={formAction} className="flex flex-col gap-2" noValidate>
            <Label htmlFor="co-organizer-email">{t("addLabel")}</Label>
            <div className="flex gap-2">
              <Input
                id="co-organizer-email"
                name="email"
                type="email"
                autoComplete="off"
                placeholder="name@example.com"
                aria-invalid={errorKey ? true : undefined}
              />
              <Button type="submit" disabled={pending}>
                {pending ? t("adding") : t("add")}
              </Button>
            </div>
            <p aria-live="polite" className={state.status === "done" ? "text-sm text-emerald-600" : "text-sm text-destructive"}>
              {state.status === "done" && state.message && t("added", { email: state.message })}
              {state.status === "error" &&
                (errorKey ? t(errorKey, { max: errorKey === "inviteLimit" ? INVITE_EMAILS_PER_DAY : max }) : t("errorGeneric"))}
            </p>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">{t("limitReached", { max })}</p>
        ))}
    </section>
  );
}

export function LeaveEventButton({ eventId }: { eventId: string }) {
  const t = useTranslations("EventPage");
  const locale = useLocale();
  return (
    <form action={leaveEventAction.bind(null, eventId, locale)}>
      <Button type="submit" variant="outline">
        {t("leave")}
      </Button>
    </form>
  );
}

export function DangerZone({ eventId }: { eventId: string }) {
  const t = useTranslations("EventPage");
  const locale = useLocale();
  const action = useMemo(() => deleteEventAction.bind(null, eventId, locale), [eventId, locale]);
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-destructive/40 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold text-destructive">{t("dangerTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("dangerBody")}</p>
      </div>
      <form action={formAction} className="flex flex-col gap-2" noValidate>
        <Label htmlFor="confirmName">{t("confirmLabel")}</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id="confirmName" name="confirmName" autoComplete="off" aria-invalid={state.status === "error" ? true : undefined} />
          <Button type="submit" variant="destructive" disabled={pending}>
            {pending ? t("deleting") : t("delete")}
          </Button>
        </div>
        {state.status === "error" && (
          <p role="alert" className="text-sm text-destructive">
            {state.error === "nameMismatch" ? t("nameMismatch") : t("errorGeneric")}
          </p>
        )}
      </form>
    </section>
  );
}
