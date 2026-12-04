import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { SignOutButton } from "@/components/sign-out-button";
import { SiteHeader } from "@/components/site-header";
import { requireOrganizer } from "@/lib/auth/session";

export default async function DashboardPage() {
  const t = await getTranslations("Dashboard");

  return (
    <>
      <SiteHeader>
        <SignOutButton />
      </SiteHeader>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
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
  const t = await getTranslations("Dashboard");

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">{t("signedInAs", { email: organizer.email })}</p>
      <div className="rounded-xl border border-dashed p-8 text-center">
        <p className="font-medium">{t("emptyTitle")}</p>
        <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
      </div>
    </div>
  );
}
