"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MESSAGE_MAX_LENGTH } from "@/lib/limits";
import { type MessageFormState, sendMessageAction } from "./reveal-actions";

export type ThreadItem = { id: string; mine: boolean; body: string; createdAt: string };

type Props = {
  token: string;
  /** "giver": talking to my giftee. "receiver": talking to my Santa. */
  role: "giver" | "receiver";
  items: ThreadItem[];
  canSend: boolean;
  timeZone: string;
};

const KNOWN_ERRORS = ["required", "tooLong", "rateLimited", "closed", "notSignedIn", "notDrawn", "notFound", "full"] as const;

/** The anonymous conversation between a giver and their giftee. Neither side sees a name. */
export function ThreadPanel({ token, role, items, canSend, timeZone }: Props) {
  const t = useTranslations("Thread");
  const tErr = useTranslations("Thread.errors");
  const format = useFormatter();
  const [state, formAction, pending] = useActionState(
    (prev: MessageFormState, form: FormData) => sendMessageAction(token, role, prev, form),
    { status: "idle" } as MessageFormState,
  );
  const them = role === "giver" ? t("themGiftee") : t("themSanta");
  const fieldId = `thread-${role}`;
  const error = state.status === "error" ? ((KNOWN_ERRORS as readonly string[]).includes(state.error ?? "") ? state.error : "failed") : null;

  return (
    <section className="flex flex-col gap-3 rounded-xl border p-5" aria-labelledby={`${fieldId}-title`}>
      <h2 id={`${fieldId}-title`} className="text-lg font-semibold">
        {role === "giver" ? t("giverTitle") : t("receiverTitle")}
      </h2>
      <p className="text-sm text-muted-foreground">{role === "giver" ? t("giverHint") : t("receiverHint")}</p>

      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((m) => (
            <li
              key={m.id}
              className={`flex max-w-[85%] flex-col gap-0.5 rounded-lg px-3 py-2 text-sm ${
                m.mine ? "self-end bg-primary/10" : "self-start bg-muted"
              }`}
            >
              <span className="text-xs font-medium text-muted-foreground">{m.mine ? t("you") : them}</span>
              <span className="break-words whitespace-pre-wrap">{m.body}</span>
              <span className="text-xs text-muted-foreground">
                {format.dateTime(new Date(m.createdAt), { dateStyle: "medium", timeStyle: "short", timeZone })}
              </span>
            </li>
          ))}
        </ul>
      )}

      {canSend ? (
        <form
          // A new key after each sent message clears the box.
          key={items.length}
          action={formAction}
          className="flex flex-col gap-2"
        >
          <Label htmlFor={fieldId}>{role === "giver" ? t("askLabel") : t("replyLabel")}</Label>
          <Textarea
            id={fieldId}
            name="body"
            required
            maxLength={MESSAGE_MAX_LENGTH}
            rows={3}
            defaultValue={state.status === "error" ? state.text : ""}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${fieldId}-error` : undefined}
          />
          {error && (
            <p id={`${fieldId}-error`} role="alert" className="text-sm text-destructive">
              {tErr(error as (typeof KNOWN_ERRORS)[number] | "failed")}
            </p>
          )}
          <Button type="submit" disabled={pending} className="self-start">
            {t("send")}
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{t("closed")}</p>
      )}
    </section>
  );
}
