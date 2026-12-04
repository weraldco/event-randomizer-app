"use client";

import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition, type FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

const emailSchema = z.email();

export function LoginForm() {
  const t = useTranslations("Login");
  const locale = useLocale();
  const searchParams = useSearchParams();

  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  // Better Auth redirects here with ?error=... when a magic link is invalid or expired.
  const [error, setError] = useState<string | null>(searchParams.has("error") ? t("linkExpired") : null);
  const [isPending, startTransition] = useTransition();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = emailSchema.safeParse(email.trim().toLowerCase());
    if (!parsed.success) {
      setError(t("invalidEmail"));
      return;
    }
    setError(null);

    startTransition(async () => {
      const result = await authClient.signIn.magicLink({
        email: parsed.data,
        callbackURL: `/${locale}/dashboard`,
        errorCallbackURL: `/${locale}/login?error=link`,
        metadata: { locale },
      });
      if (result.error) {
        setError(result.error.status === 429 ? t("errorRateLimited") : t("errorGeneric"));
        return;
      }
      setSentTo(parsed.data);
    });
  }

  if (sentTo) {
    return (
      <div className="flex flex-col gap-4" aria-live="polite">
        <p className="font-medium">{t("sentTitle")}</p>
        <p className="text-sm text-muted-foreground">{t("sentBody", { email: sentTo })}</p>
        <Button variant="outline" onClick={() => setSentTo(null)}>
          {t("useDifferent")}
        </Button>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="email">{t("emailLabel")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder={t("emailPlaceholder")}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "login-error" : undefined}
          required
        />
      </div>
      {error ? (
        <p id="login-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={isPending}>
        {isPending ? t("sending") : t("submit")}
      </Button>
    </form>
  );
}
