import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { SignOutButton } from "@/components/sign-out-button";
import { SiteHeader } from "@/components/site-header";
import { requireOrganizer } from "@/lib/auth/session";
import { listCurrencies } from "@/lib/events/money";
import { defaultFormValues } from "@/lib/events/rules";
import { listTimeZones } from "@/lib/events/time";
import { EventForm } from "../event-form";

export default async function NewEventPage() {
  const t = await getTranslations("EventForm");

  return (
    <>
      <SiteHeader>
        <SignOutButton />
      </SiteHeader>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-10">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{t("createTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("createDescription")}</p>
        </div>
        {/* Needs the session cookie and the current time, so it renders at request time. */}
        <Suspense fallback={null}>
          <NewEventForm />
        </Suspense>
      </main>
    </>
  );
}

async function NewEventForm() {
  await requireOrganizer();
  return <EventForm initial={defaultFormValues(new Date())} timeZones={listTimeZones()} currencies={listCurrencies()} />;
}
