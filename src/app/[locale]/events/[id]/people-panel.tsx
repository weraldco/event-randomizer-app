"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState, useMemo, useState } from "react";
import { renderSVG } from "uqr";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_PARTICIPANTS_PER_EVENT, PARTICIPANT_EMAILS_PER_DAY } from "@/lib/limits";
import type { Invitee } from "@/lib/participants/service";
import { addInviteeAction, type PeopleState, personAction } from "./people-actions";

const idle: PeopleState = { status: "idle" };

const KNOWN_ERRORS = [
  "invalidName",
  "invalidEmail",
  "duplicateEmail",
  "peopleLimit",
  "afterDraw",
  "noEmail",
  "notPublished",
  "emailLimit",
  "emailFailed",
  "notJoined",
  "notDrawn",
  "closed",
  "tooFew",
  "cannotRepair",
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function useErrorText(maxName: number) {
  const t = useTranslations("People");
  return (code: string | undefined) => {
    if (!code || !(KNOWN_ERRORS as readonly string[]).includes(code)) return t("errors.generic");
    const known = code as KnownError;
    const max =
      known === "invalidName" ? maxName : known === "peopleLimit" ? MAX_PARTICIPANTS_PER_EVENT : PARTICIPANT_EMAILS_PER_DAY;
    return t(`errors.${known}`, { max });
  };
}

type Props = {
  eventId: string;
  people: Invitee[];
  /** The app's public URL, so links match the ones sent by email. */
  baseUrl: string;
  /** False after the draw: no adding or removing. */
  canChange: boolean;
  /** After the draw, until the exchange day: someone can be taken out and the draw repaired. */
  canDropOut: boolean;
  isDraft: boolean;
  maxName: number;
  /** Decides whether counts read as wishlist items or hints. */
  mode: "wishlist" | "surprise";
};

export function PeoplePanel({ eventId, people, baseUrl, canChange, canDropOut, isDraft, maxName, mode }: Props) {
  const t = useTranslations("People");
  const joined = people.filter((p) => p.status !== "invited").length;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("title")}</h2>
          {people.length > 0 && (
            <span className="text-sm text-muted-foreground">{t("countSummary", { joined, total: people.length })}</span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{t("hint")}</p>
        {isDraft && <p className="text-sm text-muted-foreground">{t("draftNote")}</p>}
      </div>

      {people.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {people.map((p) => (
            <PersonRow
              key={p.id}
              eventId={eventId}
              person={p}
              baseUrl={baseUrl}
              canChange={canChange}
              canDropOut={canDropOut}
              maxName={maxName}
              mode={mode}
            />
          ))}
        </ul>
      )}

      {canChange && <AddPersonForm eventId={eventId} maxName={maxName} />}
    </section>
  );
}

function AddPersonForm({ eventId, maxName }: { eventId: string; maxName: number }) {
  const t = useTranslations("People");
  const errorText = useErrorText(maxName);
  const action = useMemo(() => addInviteeAction.bind(null, eventId), [eventId]);
  const [state, formAction, pending] = useActionState(action, idle);
  const nameError = state.status === "error" && state.error === "invalidName";
  const emailError = state.status === "error" && (state.error === "invalidEmail" || state.error === "duplicateEmail");

  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-xl border p-4" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="person-name">{t("nameLabel")}</Label>
          <Input
            id="person-name"
            name="displayName"
            maxLength={maxName}
            autoComplete="off"
            placeholder={t("namePlaceholder")}
            defaultValue={state.values?.displayName}
            aria-invalid={nameError || undefined}
            aria-describedby="person-name-hint"
          />
          <p id="person-name-hint" className="text-xs text-muted-foreground">
            {t("nameHint")}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="person-email">{t("emailLabel")}</Label>
          <Input
            id="person-email"
            name="email"
            type="email"
            autoComplete="off"
            placeholder="name@example.com"
            defaultValue={state.values?.email}
            aria-invalid={emailError || undefined}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t("adding") : t("add")}
        </Button>
        <p aria-live="polite" className={state.status === "error" ? "text-sm text-destructive" : "text-sm text-emerald-600"}>
          {state.status === "error" && errorText(state.error)}
          {state.status === "done" && !pending && t("added", { name: state.message ?? "" })}
        </p>
      </div>
    </form>
  );
}

type Confirmable = "newLink" | "resetPin" | "remove" | "dropOut";

function PersonRow({
  eventId,
  person,
  baseUrl,
  canChange,
  canDropOut,
  maxName,
  mode,
}: {
  eventId: string;
  person: Invitee;
  baseUrl: string;
  canChange: boolean;
  canDropOut: boolean;
  maxName: number;
  mode: "wishlist" | "surprise";
}) {
  const t = useTranslations("People");
  const locale = useLocale();
  const errorText = useErrorText(maxName);
  const action = useMemo(() => personAction.bind(null, eventId, person.id, locale), [eventId, person.id, locale]);
  const [state, formAction, pending] = useActionState(action, idle);
  const [confirming, setConfirming] = useState<Confirmable | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);

  const url = `${baseUrl}/${locale}/j/${person.token}`;
  // Shown as an <img>, so the SVG can't run anything even if it ever contained markup.
  const qrSvg = useMemo(() => (showQr ? renderSVG(url, { border: 2, ecc: "M" }) : null), [showQr, url]);
  const name = person.displayName;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch {
      setCopy("failed");
      setShowQr(true); // shows the link text so it can be copied by hand
    }
  }

  const confirmText: Record<Confirmable, string> = {
    newLink: t("newLinkConfirm", { name }),
    resetPin: t("resetPinConfirm", { name }),
    remove: t("removeConfirm", { name }),
    dropOut: t("dropOutConfirm", { name }),
  };

  return (
    <li className="flex flex-col gap-3 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{name}</span>
          {person.email && <span className="truncate text-xs text-muted-foreground">{person.email}</span>}
          {person.status === "joined" && (
            <span className="text-xs text-muted-foreground">
              {mode === "wishlist" ? t("wishCount", { count: person.ideas }) : t("hintCount", { count: person.ideas })}
            </span>
          )}
        </div>
        <Badge variant={person.status === "joined" ? "default" : person.status === "needsPin" ? "destructive" : "outline"}>
          {person.status === "joined"
            ? t("statusJoined", { nickname: person.nickname ?? "" })
            : person.status === "needsPin"
              ? t("statusNeedsPin")
              : t("statusInvited")}
        </Badge>
      </div>

      <form action={formAction} onSubmit={() => setConfirming(null)} className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={copyLink}>
            {t("copyLink")}
          </Button>
          <Button type="button" variant="outline" size="sm" aria-expanded={showQr} onClick={() => setShowQr((v) => !v)}>
            {showQr ? t("hideQr") : t("showQr")}
          </Button>
          {person.email && (
            <Button type="submit" name="intent" value="email" variant="outline" size="sm" disabled={pending}>
              {t("sendEmail")}
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming("newLink")}>
            {t("newLink")}
          </Button>
          {person.status === "joined" && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming("resetPin")}>
              {t("resetPin")}
            </Button>
          )}
          {canChange && (
            <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirming("remove")}>
              {t("remove")}
            </Button>
          )}
          {!canChange && canDropOut && (
            <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirming("dropOut")}>
              {t("dropOut")}
            </Button>
          )}
        </div>

        {confirming && (
          <div role="alertdialog" aria-label={confirmText[confirming]} className="flex flex-col gap-2 rounded-lg bg-muted p-3">
            <p className="text-sm">{confirmText[confirming]}</p>
            <div className="flex gap-2">
              <Button
                type="submit"
                name="intent"
                value={confirming}
                size="sm"
                variant={confirming === "remove" || confirming === "dropOut" ? "destructive" : "default"}
                disabled={pending}
              >
                {t("confirm")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(null)}>
                {t("cancel")}
              </Button>
            </div>
          </div>
        )}
      </form>

      {showQr && (
        <div className="flex flex-col items-start gap-2">
          {qrSvg && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
              alt={t("linkLabel", { name })}
              width={192}
              height={192}
              className="size-48 rounded-lg border bg-white p-1"
            />
          )}
          <p className="text-xs text-muted-foreground">{t("qrHint", { name })}</p>
          <Input
            readOnly
            value={url}
            aria-label={t("linkLabel", { name })}
            onFocus={(e) => e.currentTarget.select()}
            className="font-mono text-xs"
          />
        </div>
      )}

      <p
        aria-live="polite"
        className={state.status === "error" || copy === "failed" ? "text-sm text-destructive" : "text-sm text-emerald-600"}
      >
        {copy === "copied" && t("copied")}
        {copy === "failed" && t("copyFailed")}
        {state.status === "error" && !pending && errorText(state.error)}
        {state.status === "done" && !pending && state.kind === "emailSent" && t("emailSent", { email: person.email ?? "" })}
        {state.status === "done" && !pending && state.kind === "newLinkDone" && t("newLinkDone", { name })}
        {state.status === "done" && !pending && state.kind === "resetPinDone" && t("resetPinDone", { name })}
      </p>
    </li>
  );
}
