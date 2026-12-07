"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRouter } from "@/i18n/navigation";
import { extractInviteToken } from "@/lib/participants/token-input";

/** Takes a pasted personal link (or its code) to that person's page. Nothing is sent anywhere first. */
export function JoinForm() {
  const t = useTranslations("JoinPage");
  const router = useRouter();
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const token = extractInviteToken(value);
        if (!token) return setInvalid(true);
        router.push(`/j/${token}`);
      }}
    >
      <Label htmlFor="join-link">{t("label")}</Label>
      <Input
        id="join-link"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
        }}
        placeholder={t("placeholder")}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? "join-link-error" : undefined}
      />
      {invalid && (
        <p id="join-link-error" role="alert" className="text-sm text-destructive">
          {t("invalid")}
        </p>
      )}
      <Button type="submit" className="self-start">
        {t("go")}
      </Button>
    </form>
  );
}
