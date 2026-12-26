/**
 * Time slots, as in FocusX: parts of the day a library sells, such as Morning
 * 6 am to 12 pm. Times are minutes after midnight, India time; an end at or
 * before the start runs past midnight. Pure, so forms and pages agree.
 */

const DAY_MINUTES = 24 * 60;

export type SlotWindow = { name: string; start: number; end: number };

export const SLOT_PRESETS: ReadonlyArray<readonly [string, string, string]> = [
  ["Morning", "06:00", "12:00"],
  ["Afternoon", "12:00", "17:00"],
  ["Evening", "17:00", "22:00"],
  ["Night", "22:00", "06:00"],
];

/** "06:30" -> 390. Null when it isn't a time. */
export function toMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** 390 -> "06:30", for a time field. */
export function toClock(minute: number): string {
  return `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function timeLabel(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const rest = minute % 60;
  return `${hour % 12 || 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
}

export function hoursLabel({ start, end }: Pick<SlotWindow, "start" | "end">): string {
  return start === end ? "24 hours" : `${timeLabel(start)} to ${timeLabel(end)}`;
}

/** "Morning, 6 am to 12 pm + Evening, 5 pm to 10 pm"; empty is the whole day. */
export function windowsLabel(windows: SlotWindow[]): string {
  return windows.length ? windows.map((w) => `${w.name}, ${hoursLabel(w)}`).join(" + ") : "Any time";
}

function segments({ start, end }: Pick<SlotWindow, "start" | "end">): Array<[number, number]> {
  if (start === end) return [[0, DAY_MINUTES]];
  return end > start ? [[start, end]] : [[start, DAY_MINUTES], [0, end]];
}

/** Whether two slots share any minute. Touching ends, 12 pm and 12 pm, don't. */
export function hoursOverlap(a: Pick<SlotWindow, "start" | "end">, b: Pick<SlotWindow, "start" | "end">): boolean {
  return segments(a).some(([s1, e1]) => segments(b).some(([s2, e2]) => s1 < e2 && s2 < e1));
}

/** Minutes a set of slots covers in a day, counting shared minutes once. */
export function minutesCovered(windows: SlotWindow[]): number {
  if (!windows.length) return DAY_MINUTES;
  let total = 0;
  let reached = 0;
  for (const [start, end] of windows.flatMap(segments).sort((a, b) => a[0] - b[0])) {
    if (end > reached) total += end - Math.max(start, reached);
    reached = Math.max(reached, end);
  }
  return total;
}

/** Stored slots, read safely: anything unreadable is dropped. */
export function readWindows(value: unknown): SlotWindow[] {
  if (!Array.isArray(value)) return [];
  const windows: SlotWindow[] = [];
  for (const item of value.slice(0, 12)) {
    const w = item as Partial<SlotWindow> | null;
    if (!w || typeof w.start !== "number" || typeof w.end !== "number") continue;
    if (!Number.isInteger(w.start) || !Number.isInteger(w.end) || w.start < 0 || w.end < 0 || w.start >= DAY_MINUTES || w.end >= DAY_MINUTES) continue;
    windows.push({ name: String(w.name ?? "").trim().slice(0, 40) || hoursLabel({ start: w.start, end: w.end }), start: w.start, end: w.end });
  }
  return windows.sort((a, b) => a.start - b.start);
}
