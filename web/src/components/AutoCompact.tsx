import { useEffect, useState } from "react";
import { Label, Slider, Switch } from "@heroui/react";
import { t, type Lang } from "../i18n";

export type AutoRange = { min: number; max: number; step: number };
export const DEFAULT_AUTO_RANGE: AutoRange = { min: 20, max: 95, step: 5 };
const FIRST_ON = 60; // where the bar starts when the switch is turned on

type Props = {
  lang: Lang;
  /** Saved percentage of the model's window; 0 is off. */
  value: number;
  range?: AutoRange;
  /** Called once per change: the switch, or the thumb being let go. */
  onChange: (percent: number) => void;
  /** Name for screen readers, e.g. the model. */
  label: string;
};

/** Auto-compact for one model: a switch, and when it is on a percentage bar (a share of that model's window). */
export function AutoCompact({ lang, value, range = DEFAULT_AUTO_RANGE, onChange, label }: Props) {
  const [drag, setDrag] = useState(value || FIRST_ON);
  useEffect(() => {
    if (value > 0) setDrag(value);
  }, [value]);
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex items-center justify-end gap-3">
        <span className="text-[13px] text-[var(--muted)]">{value > 0 ? `${value}%` : t(lang, "autoCompactOff")}</span>
        <Switch isSelected={value > 0} onChange={(on) => onChange(on ? Math.min(Math.max(FIRST_ON, range.min), range.max) : 0)}>
          <Switch.Content aria-label={`${t(lang, "autoCompact")}: ${label}`}>
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
          </Switch.Content>
        </Switch>
      </div>
      {value > 0 ? (
        <Slider
          aria-label={`${t(lang, "autoCompactAtPct")}: ${label}`}
          minValue={range.min}
          maxValue={range.max}
          step={range.step}
          value={drag}
          onChange={(v) => setDrag(Array.isArray(v) ? v[0] : v)}
          onChangeEnd={(v) => onChange(Array.isArray(v) ? v[0] : v)}
          formatOptions={{ style: "unit", unit: "percent", unitDisplay: "narrow" }}
          className="w-full"
        >
          <Label className="sr-only">{t(lang, "autoCompactAtPct")}</Label>
          <Slider.Track>
            <Slider.Fill />
            <Slider.Thumb />
          </Slider.Track>
          <Slider.Marks>
            <Slider.Mark value={range.min} />
            <Slider.Mark value={50} />
            <Slider.Mark value={80} />
            <Slider.Mark value={range.max} />
          </Slider.Marks>
        </Slider>
      ) : null}
    </div>
  );
}
