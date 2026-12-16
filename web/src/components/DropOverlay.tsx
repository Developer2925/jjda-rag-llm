import { UploadSimple } from "@phosphor-icons/react";
import { t, type Lang } from "../i18n";

/** Shown over the whole window while a file is dragged in. The drop itself is handled by useScreenDrop. */
export function DropOverlay({ lang, show }: { lang: Lang; show: boolean }) {
  if (!show) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[color-mix(in_oklab,var(--background)_72%,transparent)] p-4"
    >
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-[24px] border-2 border-dashed border-[var(--accent)] text-[var(--accent)]">
        <UploadSimple size={40} weight="bold" />
        <p className="text-[16px] font-medium">{t(lang, "dropToAttach")}</p>
        <p className="text-[13px] text-[var(--muted)]">{t(lang, "dropHint")}</p>
      </div>
    </div>
  );
}
