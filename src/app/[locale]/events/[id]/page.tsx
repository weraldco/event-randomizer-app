import { notFound } from "next/navigation";
import { useTranslations } from "next-intl";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PhaseBadge } from "@/components/phase-badge";
import { SignOutButton } from "@/components/sign-out-button";
import { SiteHeader } from "@/components/site-header";
import { Link } from "@/i18n/navigation";
import { requireOrganizer } from "@/lib/auth/session";
import { fractionDigits, listCurrencies } from "@/lib/events/money";
import { getDrawStatus, listExclusions } from "@/lib/draw/service";
import { getEditStage, getPhase, lockedFields, type SettingsField, toFormValues } from "@/lib/events/rules";
import { getEventAccess, listOrganizers, MAX_CO_ORGANIZERS } from "@/lib/events/service";
import { listTimeZones } from "@/lib/events/time";
import { DISPLAY_NAME_MAX, listInvitees } from "@/lib/participants/service";
import { env } from "@/env";
import { EventForm, type LockReason } from "../event-form";
import { DangerZone, LeaveEventButton, OrganizersPanel, PublishCard } from "./event-controls";
import { DrawCountdown } from "@/components/draw-countdown";
import { drawOnVisitAction } from "./draw-actions";
import { canRemoveRules } from "@/lib/draw/service";
import { DrawPanel } from "./draw-panel";
import { PeoplePanel } from "./people-panel";

type Props = { params: Promise<{ locale: string; id: string }> };

export default function EventPage({ params }: Props) {
  return (
    <>
      <SiteHeader>
        <SignOutButton />
      </SiteHeader>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-10 px-4 py-10">
        <BackLink />
        {/* The event id and the session are request-time data. */}
        <Suspense fallback={<Loading />}>
          <EventDetails params={params} />
        </Suspense>
      </main>
    </>
  );
}

function BackLink() {
  const t = useTranslations("EventPage");
  return (
    <Link href="/dashboard" className="-mb-6 text-sm text-muted-foreground hover:text-foreground">
      ← {t("back")}
    </Link>
  );
}

function Loading() {
  const t = useTranslations("EventPage");
  return <p className="text-muted-foreground">{t("loading")}</p>;
}

async function EventDetails({ params }: Props) {
  const { id } = await params;
  const org = await requireOrganizer();
  const access = await getEventAccess(org, id);
  if (!access) notFound();

  const { event, role } = access;
  const now = new Date();
  const phase = getPhase(event, now);
  const stage = getEditStage(event);
  const locked: Partial<Record<SettingsField, LockReason>> = {};
  for (const f of lockedFields(event, now)) {
    locked[f] = stage === "after_draw" ? "lockedAfterDraw" : f === "joiningOpensAt" ? "lockedAfterOpen" : "lockedAfterPublish";
  }
  const [organizers, people, drawStatus, rules] = await Promise.all([
    listOrganizers(org, access),
    listInvitees(access),
    getDrawStatus(access),
    listExclusions(access),
  ]);
  // After the draw, someone can still drop out until the exchange day.
  const canDropOut = event.status === "drawn" && (!event.exchangeAt || now.getTime() < event.exchangeAt.getTime());

  const [t, tForm, format] = await Promise.all([getTranslations("EventPage"), getTranslations("EventForm"), getFormatter()]);
  const when = (d: Date) => format.dateTime(d, { dateStyle: "medium", timeStyle: "short", timeZone: event.timezone });
  const budget = format.number(event.budgetMinor / 10 ** fractionDigits(event.currency), {
    style: "currency",
    currency: event.currency,
  });

  return (
    <>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <PhaseBadge phase={phase} />
          <span className="text-xs text-muted-foreground">
            {tForm(event.mode === "wishlist" ? "modeWishlist" : "modeSurprise")} · {role === "owner" ? t("owner") : t("coOrganizer")}
          </span>
        </div>
        <h1 className="text-2xl font-semibold break-words">{event.name}</h1>
        {event.description && <p className="whitespace-pre-line text-muted-foreground">{event.description}</p>}
        <dl className="grid gap-1 text-sm">
          <dd>{t("summaryJoining", { start: when(event.joiningOpensAt), end: when(event.joiningClosesAt) })}</dd>
          <dd>{t("summaryDraw", { date: when(event.drawAt) })}</dd>
          <dd>{t("summaryBudget", { amount: budget })}</dd>
        </dl>
      </header>

      {event.status === "draft" && <PublishCard eventId={event.id} />}

      <PeoplePanel
        eventId={event.id}
        people={people}
        baseUrl={env.BETTER_AUTH_URL}
        canChange={stage !== "after_draw"}
        canDropOut={canDropOut}
        isDraft={event.status === "draft"}
        maxName={DISPLAY_NAME_MAX}
        mode={event.mode}
      />

      {phase === "drawing" && (
        <DrawCountdown showCountdown={false} drawAt={event.drawAt.toISOString()} onDue={drawOnVisitAction.bind(null, event.id)} />
      )}

      {event.status !== "draft" && (
        <DrawPanel
          eventId={event.id}
          status={drawStatus}
          rules={rules}
          people={people.map((p) => ({ id: p.id, name: p.displayName }))}
          canEdit={stage !== "after_draw"}
          canRemove={canRemoveRules(event, now)}
          overdue={phase === "drawing"}
          drawAtLabel={when(event.drawAt)}
        />
      )}

      <section className="flex flex-col gap-6">
        <h2 className="text-lg font-semibold">{t("settingsTitle")}</h2>
        <EventForm
          eventId={event.id}
          initial={toFormValues(event)}
          locked={locked}
          timeZones={listTimeZones()}
          currencies={listCurrencies()}
        />
      </section>

      <OrganizersPanel eventId={event.id} organizers={organizers} canManage={role === "owner"} max={MAX_CO_ORGANIZERS} />

      {role === "owner" ? <DangerZone eventId={event.id} /> : <LeaveEventButton eventId={event.id} />}
    </>
  );
}
