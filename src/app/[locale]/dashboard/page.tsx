import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { PhaseBadge } from "@/components/phase-badge";
import { SignOutButton } from "@/components/sign-out-button";
import { SiteHeader } from "@/components/site-header";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { requireOrganizer } from "@/lib/auth/session";
import { getPhase } from "@/lib/events/rules";
import { listEventsForOrganizer } from "@/lib/events/service";

export default async function DashboardPage() {
  const t = await getTranslations("Dashboard");

  return (
    <>
      <SiteHeader>
        <SignOutButton />
      </SiteHeader>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
          <Link href="/events/new" className={buttonVariants()}>
            {t("newEvent")}
          </Link>
        </div>
        {/* Reads the session cookie, so it streams in behind a boundary. */}
        <Suspense fallback={<p className="text-muted-foreground">{t("loading")}</p>}>
          <DashboardContent />
        </Suspense>
      </main>
    </>
  );
}

async function DashboardContent() {
  const organizer = await requireOrganizer();
  const [t, format, list] = await Promise.all([
    getTranslations("Dashboard"),
    getFormatter(),
    listEventsForOrganizer(organizer),
  ]);
  const now = new Date();

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">{t("signedInAs", { email: organizer.email })}</p>
      {list.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <p className="font-medium">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map(({ event, role }) => (
            <li key={event.id}>
              <Link
                href={`/events/${event.id}`}
                className="flex flex-col gap-2 rounded-xl border p-4 transition-colors hover:bg-muted/50"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <PhaseBadge phase={getPhase(event, now)} />
                  <span className="text-xs text-muted-foreground">
                    {role === "owner" ? t("roleOwner") : t("roleCoOrganizer")}
                  </span>
                </div>
                <span className="font-medium break-words">{event.name}</span>
                <span className="text-sm text-muted-foreground">
                  {t("drawOn", {
                    date: format.dateTime(event.drawAt, { dateStyle: "medium", timeStyle: "short", timeZone: event.timezone }),
                  })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
