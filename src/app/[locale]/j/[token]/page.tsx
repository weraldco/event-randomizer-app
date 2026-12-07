import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getFormatter, getTranslations } from "next-intl/server";
import { type ReactNode, Suspense } from "react";
import { DrawCountdown } from "@/components/draw-countdown";
import { SiteHeader } from "@/components/site-header";
import { fractionDigits } from "@/lib/events/money";
import { getPhase } from "@/lib/events/rules";
import { readDeviceToken } from "@/lib/participants/device-cookie";
import { isDeviceSignedIn, NICKNAME_MAX, resolveInvite } from "@/lib/participants/service";
import { canEditWishes } from "@/lib/participants/wish-rules";
import { listHints, listWishes } from "@/lib/participants/wishes";
import { getThread, isSantaRevealed } from "@/lib/reveal/service";
import { drawOnVisitAction } from "./draw-actions";
import { DeviceSignOutButton, JoinForm, NewPinForm, PinForm } from "./invite-forms";
import { RevealPanel } from "./reveal-panel";
import { SantaPanel } from "./santa-panel";
import { type ThreadItem, ThreadPanel } from "./thread-panel";
import { HintsEditor, WishlistEditor } from "./wish-editor";

// Personal links must not leak to other sites or search engines.
export const metadata: Metadata = {
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

type Props = { params: Promise<{ locale: string; token: string }> };

export default function InvitePage({ params }: Props) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-8 px-4 py-10">
        {/* The token and the device cookie are request-time data. */}
        <Suspense fallback={<Loading />}>
          <Invite params={params} />
        </Suspense>
      </main>
    </>
  );
}

function Loading() {
  const t = useTranslations("EventPage");
  return <p className="text-muted-foreground">{t("loading")}</p>;
}

function Notice({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-xl border p-5">
      {title && <h2 className="font-semibold">{title}</h2>}
      <div className="text-sm text-muted-foreground">{children}</div>
    </section>
  );
}

async function Invite({ params }: Props) {
  const { token } = await params;
  const [t, format] = await Promise.all([getTranslations("Join"), getFormatter()]);
  const invite = await resolveInvite(token);
  if (!invite) {
    return (
      <Notice title={t("invalidTitle")}>
        <p>{t("invalidBody")}</p>
      </Notice>
    );
  }

  const { participant, event } = invite;
  const now = new Date();
  const phase = getPhase(event, now);
  const when = (d: Date) => format.dateTime(d, { dateStyle: "medium", timeStyle: "short", timeZone: event.timezone });
  const budget = format.number(event.budgetMinor / 10 ** fractionDigits(event.currency), {
    style: "currency",
    currency: event.currency,
  });

  const header = (
    <header className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold break-words">{event.name}</h1>
      {event.description && <p className="whitespace-pre-line text-muted-foreground">{event.description}</p>}
      {event.status !== "draft" && (
        <dl className="grid gap-1 text-sm">
          <dd>{t("budget", { amount: budget })}</dd>
          {event.exchangeAt && <dd>{t("exchangeOn", { date: when(event.exchangeAt) })}</dd>}
        </dl>
      )}
    </header>
  );

  let body: ReactNode;
  let homeShown = false;
  if (event.status === "draft") {
    body = <Notice>{t("notPublished")}</Notice>;
  } else if (!participant.joinedAt) {
    if (phase === "scheduled") {
      body = <Notice>{t("notOpenYet", { date: when(event.joiningOpensAt) })}</Notice>;
    } else if (phase === "joining_open") {
      body = (
        <>
          <p className="text-sm text-muted-foreground">{t("joiningUntil", { date: when(event.joiningClosesAt) })}</p>
          <JoinForm token={token} nicknameMax={NICKNAME_MAX} />
        </>
      );
    } else {
      body = (
        <Notice title={t("closedTitle")}>
          <p>{t("closedBody", { date: when(event.joiningClosesAt) })}</p>
        </Notice>
      );
    }
  } else if (!participant.pinHash) {
    body = <NewPinForm token={token} />;
  } else if (!(await isDeviceSignedIn(participant.id, await readDeviceToken(participant.id), now))) {
    body = <PinForm token={token} timeZone={event.timezone} />;
  } else {
    homeShown = true;
    const drawn = phase === "drawn" || phase === "completed";
    const editable = canEditWishes(event, now);
    const list =
      event.mode === "wishlist" ? (
        <WishlistEditor
          token={token}
          items={await listWishes(participant.id)}
          editable={editable}
          afterDraw={drawn}
          currency={event.currency}
          budgetMinor={event.budgetMinor}
        />
      ) : (
        <HintsEditor token={token} hints={await listHints(participant.id)} editable={editable} afterDraw={drawn} />
      );
    // After the draw: tap-to-reveal pick and the two anonymous conversations.
    // Neither thread carries a name, and the pick is fetched only on tap.
    let afterDraw: ReactNode = null;
    if (drawn) {
      const [asGiver, asReceiver] = await Promise.all([
        getThread(token, readDeviceToken, "giver", now),
        getThread(token, readDeviceToken, "receiver", now),
      ]);
      const items = (r: typeof asGiver): ThreadItem[] =>
        r.ok ? r.messages.map((m) => ({ id: m.id, mine: m.mine, body: m.body, createdAt: m.createdAt.toISOString() })) : [];
      afterDraw = (
        <>
          <RevealPanel token={token} currency={event.currency} budgetMinor={event.budgetMinor} budgetLabel={budget} />
          {isSantaRevealed(event, now) && <SantaPanel token={token} />}
          {asGiver.ok && (
            <ThreadPanel token={token} role="giver" items={items(asGiver)} canSend={asGiver.canSend} timeZone={event.timezone} />
          )}
          {asReceiver.ok && (
            <ThreadPanel token={token} role="receiver" items={items(asReceiver)} canSend={asReceiver.canSend} timeZone={event.timezone} />
          )}
        </>
      );
    }
    body = (
      <>
        <section className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-5">
          <h2 className="text-lg font-semibold break-words">{t("homeTitle", { nickname: participant.nickname ?? "" })}</h2>
          <p className="text-sm">{drawn ? t("drawDone") : t("homeBody", { date: when(event.drawAt) })}</p>
          {!drawn && <DrawCountdown drawAt={event.drawAt.toISOString()} onDue={drawOnVisitAction.bind(null, token)} />}
          <DeviceSignOutButton token={token} />
        </section>
        {afterDraw}
        {list}
      </>
    );
  }

  return (
    <>
      {header}
      {body}
      {/* Anyone opening a link after the draw time starts the draw (the home section shows its own countdown). */}
      {phase === "drawing" && !homeShown && (
        <DrawCountdown showCountdown={false} drawAt={event.drawAt.toISOString()} onDue={drawOnVisitAction.bind(null, token)} />
      )}
      <p className="text-xs text-muted-foreground">{t("privacyNote")}</p>
    </>
  );
}
