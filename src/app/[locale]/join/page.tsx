import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { JoinForm } from "./join-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("JoinPage");
  return { title: t("title") };
}

export default async function JoinPage() {
  const t = await getTranslations("JoinPage");
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 py-12">
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("body")}</p>
        <JoinForm />
        <p className="text-sm text-muted-foreground">{t("noLink")}</p>
      </main>
    </>
  );
}
