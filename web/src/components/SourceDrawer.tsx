import { Button, Drawer, Meter, Separator } from "@heroui/react";
import { Book } from "@phosphor-icons/react";
import { fmt, t, type Lang } from "../i18n";
import type { Citation } from "../api";

type Props = {
  lang: Lang;
  citation: Citation | null;
  onClose: () => void;
  onOpenLibrary: () => void;
};

const PARTY_KEY = {
  all: "partyAll",
  patient: "partyPatient",
  visitor: "partyVisitor",
  staff: "partyStaff",
} as const;

export function SourceDrawer({ lang, citation, onClose, onOpenLibrary }: Props) {
  const c = citation;
  const score = typeof c?.score === "number" ? Math.max(0, Math.min(1, c.score)) : null;
  const party = c?.affected_party as keyof typeof PARTY_KEY | undefined;

  return (
    <Drawer.Backdrop
      isOpen={c !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Drawer.Content placement="right">
        <Drawer.Dialog className="w-[380px] max-w-full">
          <Drawer.CloseTrigger />
          <Drawer.Header>
            <Drawer.Heading>{t(lang, "source")}</Drawer.Heading>
          </Drawer.Header>
          <Drawer.Body>
            {c ? (
              <div className="flex flex-col gap-4">
                <div>
                  <p className="text-[12px] text-[var(--muted)]">{t(lang, "journal")}</p>
                  <p className="mt-1 text-[18px] font-semibold text-[var(--foreground)]">
                    {fmt(t(lang, "volIssue"), { v: c.volume ?? "?", i: c.issue ?? "?" })}
                  </p>
                  {c.article_title ? (
                    <p className="mt-1 text-[13px] text-[var(--muted)]">{c.article_title}</p>
                  ) : null}
                </div>

                <dl className="flex flex-col gap-2 text-[13px]">
                  <div className="flex justify-between">
                    <dt className="text-[var(--muted)]">{t(lang, "page")}</dt>
                    <dd>{c.page ?? "?"}</dd>
                  </div>
                  {party && PARTY_KEY[party] ? (
                    <div className="flex justify-between">
                      <dt className="text-[var(--muted)]">{t(lang, "party")}</dt>
                      <dd>{t(lang, PARTY_KEY[party])}</dd>
                    </div>
                  ) : null}
                </dl>

                {score !== null ? (
                  <Meter
                    aria-label={t(lang, "relevance")}
                    value={score}
                    minValue={0}
                    maxValue={1}
                    formatOptions={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                    valueLabel={score.toFixed(2)}
                  >
                    <div className="flex justify-between text-[13px]">
                      <span className="text-[var(--muted)]">{t(lang, "relevance")}</span>
                      <Meter.Output />
                    </div>
                    <Meter.Track>
                      <Meter.Fill />
                    </Meter.Track>
                  </Meter>
                ) : null}

                <Separator />

                <div>
                  <p className="text-[12px] text-[var(--muted)]">{t(lang, "passage")}</p>
                  <p className="mt-2 text-[14px] leading-[26px]">{c.snippet}</p>
                </div>
              </div>
            ) : null}
          </Drawer.Body>
          <Drawer.Footer>
            <Button
              variant="outline"
              className="w-full"
              onPress={() => {
                onClose();
                onOpenLibrary();
              }}
            >
              <Book size={18} />
              {t(lang, "openLibrary")}
            </Button>
          </Drawer.Footer>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
