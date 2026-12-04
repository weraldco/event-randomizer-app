"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useActionState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type InviteFormState, joinAction, newPinAction, pinAction, signOutAction } from "./actions";

const idle: InviteFormState = { status: "idle" };

function PinField({
  id,
  label,
  error,
  hint,
}: {
  id: "pin" | "pinConfirm";
  label: string;
  error?: string;
  hint?: string;
}) {
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={id}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={4}
        autoComplete="off"
        className="w-32 text-center font-mono tracking-[0.5em]"
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function usePinError() {
  const t = useTranslations("Join.errors.pin");
  return (code: string | undefined) =>
    code === "required" || code === "invalid" || code === "mismatch" ? t(code) : undefined;
}

export function JoinForm({ token, nicknameMax }: { token: string; nicknameMax: number }) {
  const t = useTranslations("Join");
  const tNick = useTranslations("Join.errors.nickname");
  const pinError = usePinError();
  const locale = useLocale();
  const action = useMemo(() => joinAction.bind(null, token, locale), [token, locale]);
  const [state, formAction, pending] = useActionState(action, idle);
  const nickError = state.fieldErrors?.nickname;

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("joinTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("joinBody")}</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="nickname">{t("nickname")}</Label>
        <Input
          id="nickname"
          name="nickname"
          maxLength={nicknameMax}
          autoComplete="nickname"
          defaultValue={state.nickname}
          aria-invalid={nickError ? true : undefined}
          aria-describedby={nickError ? "nickname-hint nickname-error" : "nickname-hint"}
        />
        <p id="nickname-hint" className="text-xs text-muted-foreground">
          {t("nicknameHint")}
        </p>
        {nickError && (
          <p id="nickname-error" className="text-xs text-destructive">
            {tNick(nickError, { max: nicknameMax })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-4">
        <PinField id="pin" label={t("pin")} error={pinError(state.fieldErrors?.pin)} />
        <PinField id="pinConfirm" label={t("pinConfirm")} />
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">{t("pinHint")}</p>
      {state.status === "error" && state.error !== "invalid" && (
        <p role="alert" className="text-sm text-destructive">
          {state.error === "alreadyJoined"
            ? t("alreadyJoined")
            : state.error === "tooManyAttempts"
              ? t("tooManyAttempts")
              : t("generic")}
        </p>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? t("joining") : t("join")}
      </Button>
    </form>
  );
}

export function PinForm({ token, timeZone }: { token: string; timeZone: string }) {
  const t = useTranslations("Join");
  const format = useFormatter();
  const pinError = usePinError();
  const action = useMemo(() => pinAction.bind(null, token), [token]);
  const [state, formAction, pending] = useActionState(action, idle);

  let message: string | undefined;
  if (state.error === "wrongPin") message = t("wrongPin", { left: state.attemptsLeft ?? 0 });
  else if (state.error === "locked" && state.until) {
    message = t("locked", { time: format.dateTime(new Date(state.until), { timeStyle: "short", timeZone }) });
  } else if (state.error === "tooManyAttempts") message = t("tooManyAttempts");
  else if (state.status === "error" && state.error !== "invalid") message = t("generic");

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("pinTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("pinBody")}</p>
      </div>
      <PinField id="pin" label={t("pin")} error={pinError(state.fieldErrors?.pin)} />
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? t("signingIn") : t("signIn")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("forgotPin")}</p>
    </form>
  );
}

export function NewPinForm({ token }: { token: string }) {
  const t = useTranslations("Join");
  const pinError = usePinError();
  const action = useMemo(() => newPinAction.bind(null, token), [token]);
  const [state, formAction, pending] = useActionState(action, idle);

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{t("newPinTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("newPinBody")}</p>
      </div>
      <div className="flex flex-wrap gap-4">
        <PinField id="pin" label={t("pin")} error={pinError(state.fieldErrors?.pin)} />
        <PinField id="pinConfirm" label={t("pinConfirm")} />
      </div>
      {state.status === "error" && state.error !== "invalid" && (
        <p role="alert" className="text-sm text-destructive">
          {state.error === "tooManyAttempts" ? t("tooManyAttempts") : t("generic")}
        </p>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {t("saveNewPin")}
      </Button>
    </form>
  );
}

export function DeviceSignOutButton({ token }: { token: string }) {
  const t = useTranslations("Join");
  return (
    <form action={signOutAction.bind(null, token)}>
      <Button type="submit" variant="ghost" size="sm" className="px-0 text-muted-foreground">
        {t("signOut")}
      </Button>
    </form>
  );
}
