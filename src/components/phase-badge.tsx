import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { EventPhase } from "@/lib/events/rules";

const variant: Record<EventPhase, "default" | "secondary" | "outline"> = {
  draft: "outline",
  scheduled: "secondary",
  joining_open: "default",
  joining_closed: "secondary",
  drawing: "secondary",
  drawn: "default",
  completed: "outline",
};

export function PhaseBadge({ phase }: { phase: EventPhase }) {
  const t = useTranslations("Phase");
  return <Badge variant={variant[phase]}>{t(phase)}</Badge>;
}
