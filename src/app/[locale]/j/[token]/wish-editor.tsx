"use client";

import { useFormatter, useTranslations } from "next-intl";
import { type ReactNode, useActionState, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fractionDigits, fromMinor } from "@/lib/events/money";
import { HINT_MAX, isOverBudget, MAX_HINTS, MAX_WISHLIST_ITEMS, WISH_TITLE_MAX, WISH_URL_MAX } from "@/lib/participants/wish-rules";
import type { Hint, Wish } from "@/lib/participants/wishes";
import {
  moveHintAction,
  moveWishAction,
  removeHintAction,
  removeWishAction,
  saveHintAction,
  saveWishAction,
  type WishFormState,
} from "./wish-actions";

const idle: WishFormState = { status: "idle" };

type Common = { token: string; editable: boolean; afterDraw: boolean };

function Section({ title, hint, note, children }: { title: string; hint: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}

function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return (
    <p id={id} className="text-xs text-destructive">
      {children}
    </p>
  );
}

/** Up / down / remove buttons for one entry. Each is its own tiny form. */
function RowControls({
  label,
  first,
  last,
  onEdit,
  move,
  remove,
}: {
  label: string;
  first: boolean;
  last: boolean;
  onEdit: () => void;
  move: (to: "up" | "down") => () => Promise<void>;
  remove: () => Promise<void>;
}) {
  const t = useTranslations("Wishes");
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button type="button" variant="ghost" size="sm" onClick={onEdit} aria-label={t("editLabel", { title: label })}>
        {t("edit")}
      </Button>
      <form action={move("up")}>
        <Button type="submit" variant="ghost" size="sm" disabled={first} aria-label={t("moveUp", { title: label })}>
          ↑
        </Button>
      </form>
      <form action={move("down")}>
        <Button type="submit" variant="ghost" size="sm" disabled={last} aria-label={t("moveDown", { title: label })}>
          ↓
        </Button>
      </form>
      <form action={remove}>
        <Button type="submit" variant="ghost" size="sm" className="text-destructive" aria-label={t("removeLabel", { title: label })}>
          {t("remove")}
        </Button>
      </form>
    </div>
  );
}

function useFormError() {
  const t = useTranslations("Wishes");
  return (state: WishFormState, max: number) => {
    if (state.status !== "error" || state.error === "invalid") return undefined;
    return state.error === "limitReached" ? t("limitReached", { max }) : t("generic");
  };
}

// ---------------------------------------------------------------------------
// Wishlist mode
// ---------------------------------------------------------------------------

export function WishlistEditor({
  token,
  items,
  editable,
  afterDraw,
  currency,
  budgetMinor,
}: Common & { items: Wish[]; currency: string; budgetMinor: number }) {
  const t = useTranslations("Wishes");
  const [editing, setEditing] = useState<string | null>(null);
  const note = !editable ? t("closed") : afterDraw ? t("afterDraw") : undefined;

  return (
    <Section title={t("wishlistTitle")} hint={t("wishlistHint", { max: MAX_WISHLIST_ITEMS })} note={note}>
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("emptyWishlist")}</p>
      ) : (
        <ol className="divide-y rounded-xl border">
          {items.map((item, i) => (
            <li key={item.id} className="flex flex-col gap-2 px-4 py-3">
              {editing === item.id ? (
                <WishForm token={token} item={item} currency={currency} onDone={() => setEditing(null)} />
              ) : (
                <>
                  <WishView item={item} currency={currency} budgetMinor={budgetMinor} />
                  {editable && (
                    <RowControls
                      label={item.title}
                      first={i === 0}
                      last={i === items.length - 1}
                      onEdit={() => setEditing(item.id)}
                      move={(to) => moveWishAction.bind(null, token, item.id, to)}
                      remove={removeWishAction.bind(null, token, item.id)}
                    />
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {editable && items.length < MAX_WISHLIST_ITEMS && (
        <div className="rounded-xl border p-4">
          <WishForm token={token} currency={currency} />
        </div>
      )}
    </Section>
  );
}

export function WishView({ item, currency, budgetMinor }: { item: Wish; currency: string; budgetMinor: number }) {
  const t = useTranslations("Wishes");
  const format = useFormatter();
  const money = (minor: number) => format.number(minor / 10 ** fractionDigits(currency), { style: "currency", currency });
  const { priceMinMinor: min, priceMaxMinor: max } = item;
  const price =
    min !== null && max !== null
      ? t("priceRange", { min: money(min), max: money(max) })
      : min !== null
        ? t("priceFrom", { min: money(min) })
        : max !== null
          ? t("priceUpTo", { max: money(max) })
          : null;
  const host = item.url ? new URL(item.url).hostname.replace(/^www\./, "") : null;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      {item.url ? (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer nofollow ugc"
          className="font-medium break-words underline underline-offset-2"
        >
          {item.title}
          <span className="sr-only"> {t("opensInNewTab")}</span>
        </a>
      ) : (
        <span className="font-medium break-words">{item.title}</span>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {host && <span>{host}</span>}
        {price && <span>{price}</span>}
        {isOverBudget(item, budgetMinor) && <Badge variant="outline">{t("overBudget")}</Badge>}
        {item.willingToCoverExcess && <span>{t("chipsIn")}</span>}
      </div>
    </div>
  );
}

function WishForm({
  token,
  item,
  currency,
  onDone,
}: {
  token: string;
  item?: Wish;
  currency: string;
  onDone?: () => void;
}) {
  const t = useTranslations("Wishes");
  const tErr = useTranslations("Wishes.errors");
  const formError = useFormError();
  const [state, formAction, pending] = useActionState(async (prev: WishFormState, form: FormData) => {
    const result = await saveWishAction(token, item?.id ?? null, prev, form);
    if (result.status === "saved") onDone?.();
    return result;
  }, idle);

  const v = state.values;
  const errors = state.fieldErrors ?? {};
  const id = (name: string) => `${item?.id ?? "new"}-${name}`;
  const price = (minor: number | null | undefined) => (minor == null ? "" : fromMinor(minor, currency));
  const priceError = errors.priceMin ?? errors.priceMax;

  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id("title")}>{t("title")}</Label>
        <Input
          id={id("title")}
          name="title"
          maxLength={WISH_TITLE_MAX}
          autoComplete="off"
          placeholder={t("titlePlaceholder")}
          defaultValue={v?.title ?? item?.title}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={errors.title ? id("title-error") : undefined}
        />
        <FieldError id={id("title-error")}>
          {errors.title === "required" || errors.title === "tooLong"
            ? tErr(`title.${errors.title}`, { max: WISH_TITLE_MAX })
            : undefined}
        </FieldError>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id("url")}>{t("url")}</Label>
        <Input
          id={id("url")}
          name="url"
          inputMode="url"
          maxLength={WISH_URL_MAX}
          autoComplete="off"
          placeholder={t("urlPlaceholder")}
          defaultValue={v?.url ?? item?.url ?? ""}
          aria-invalid={errors.url ? true : undefined}
          aria-describedby={errors.url ? id("url-error") : undefined}
        />
        <FieldError id={id("url-error")}>
          {errors.url === "invalidUrl" || errors.url === "tooLong" ? tErr(`url.${errors.url}`) : undefined}
        </FieldError>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id("priceMin")}>{t("priceMin")}</Label>
          <Input
            id={id("priceMin")}
            name="priceMin"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={v?.priceMin ?? price(item?.priceMinMinor)}
            aria-invalid={errors.priceMin ? true : undefined}
            aria-describedby={priceError ? id("price-error") : undefined}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id("priceMax")}>{t("priceMax")}</Label>
          <Input
            id={id("priceMax")}
            name="priceMax"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={v?.priceMax ?? price(item?.priceMaxMinor)}
            aria-invalid={errors.priceMax ? true : undefined}
            aria-describedby={priceError ? id("price-error") : undefined}
          />
        </div>
      </div>
      <FieldError id={id("price-error")}>
        {priceError === "invalidPrice" || priceError === "priceRange" ? tErr(`price.${priceError}`) : undefined}
      </FieldError>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="chipIn"
          defaultChecked={v?.chipIn ?? item?.willingToCoverExcess ?? false}
          className="mt-0.5 accent-primary"
        />
        <span>{t("chipIn")}</span>
      </label>
      {formError(state, MAX_WISHLIST_ITEMS) && (
        <p role="alert" className="text-sm text-destructive">
          {formError(state, MAX_WISHLIST_ITEMS)}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {item ? (pending ? t("saving") : t("save")) : pending ? t("adding") : t("add")}
        </Button>
        {item && (
          <Button type="button" variant="outline" onClick={onDone}>
            {t("cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Surprise mode
// ---------------------------------------------------------------------------

export function HintsEditor({ token, hints, editable, afterDraw }: Common & { hints: Hint[] }) {
  const t = useTranslations("Wishes");
  const [editing, setEditing] = useState<string | null>(null);
  const note = !editable ? t("closed") : afterDraw ? t("afterDraw") : undefined;

  return (
    <Section title={t("hintsTitle")} hint={t("hintsHint", { max: MAX_HINTS })} note={note}>
      {hints.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("emptyHints")}</p>
      ) : (
        <ol className="divide-y rounded-xl border">
          {hints.map((hint, i) => (
            <li key={hint.id} className="flex flex-col gap-2 px-4 py-3">
              {editing === hint.id ? (
                <HintForm token={token} hint={hint} onDone={() => setEditing(null)} />
              ) : (
                <>
                  <span className="break-words">{hint.text}</span>
                  {editable && (
                    <RowControls
                      label={hint.text}
                      first={i === 0}
                      last={i === hints.length - 1}
                      onEdit={() => setEditing(hint.id)}
                      move={(to) => moveHintAction.bind(null, token, hint.id, to)}
                      remove={removeHintAction.bind(null, token, hint.id)}
                    />
                  )}
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {editable && hints.length < MAX_HINTS && (
        <div className="rounded-xl border p-4">
          <HintForm token={token} />
        </div>
      )}
    </Section>
  );
}

function HintForm({ token, hint, onDone }: { token: string; hint?: Hint; onDone?: () => void }) {
  const t = useTranslations("Wishes");
  const tErr = useTranslations("Wishes.errors");
  const formError = useFormError();
  const [state, formAction, pending] = useActionState(async (prev: WishFormState, form: FormData) => {
    const result = await saveHintAction(token, hint?.id ?? null, prev, form);
    if (result.status === "saved") onDone?.();
    return result;
  }, idle);
  const error = state.fieldErrors?.text;
  const id = `${hint?.id ?? "new"}-hint`;

  return (
    <form action={formAction} className="flex flex-col gap-3" noValidate>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{t("hint")}</Label>
        <Input
          id={id}
          name="text"
          maxLength={HINT_MAX}
          autoComplete="off"
          placeholder={t("hintPlaceholder")}
          defaultValue={state.values?.text ?? hint?.text}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <FieldError id={`${id}-error`}>
          {error === "required" || error === "tooLong" ? tErr(`text.${error}`, { max: HINT_MAX }) : undefined}
        </FieldError>
      </div>
      {formError(state, MAX_HINTS) && (
        <p role="alert" className="text-sm text-destructive">
          {formError(state, MAX_HINTS)}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {hint ? (pending ? t("saving") : t("save")) : pending ? t("adding") : t("add")}
        </Button>
        {hint && (
          <Button type="button" variant="outline" onClick={onDone}>
            {t("cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}
