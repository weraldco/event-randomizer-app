import { getTranslations } from "next-intl/server";
import { SiteHeader } from "@/components/site-header";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

export default async function HomePage() {
  const t = await getTranslations("Home");
  const common = await getTranslations("Common");
  const steps = [t("step1"), t("step2"), t("step3")];

  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-12 px-4 py-16">
        <section className="flex flex-col gap-6">
          <h1 className="max-w-2xl text-4xl font-semibold tracking-tight text-balance">{t("title")}</h1>
          <p className="max-w-2xl text-lg text-muted-foreground">{t("subtitle")}</p>
          <div className="flex flex-wrap gap-3">
            <Link href="/login" className={buttonVariants({ size: "lg" })}>
              {t("cta")}
            </Link>
            <Link href="/join" className={buttonVariants({ size: "lg", variant: "outline" })}>
              {common("joinEvent")}
            </Link>
          </div>
        </section>
        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">{t("howTitle")}</h2>
          <ol className="grid gap-4 sm:grid-cols-3">
            {steps.map((step, i) => (
              <li key={i} className="rounded-xl border p-4">
                <span className="mb-2 block text-sm font-medium text-muted-foreground">{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
        </section>
      </main>
    </>
  );
}
