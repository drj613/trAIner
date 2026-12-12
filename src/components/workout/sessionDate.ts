import { localDateString } from "@/lib/workout/localDate";

export function parseSessionDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const [y, m, d] = date.split("-").map(Number);
  const parsed = new Date(y, m - 1, d);
  return localDateString(parsed) === date ? parsed : undefined;
}

const options = { day: "numeric", month: "short", year: "numeric" } as const;
const short = new Intl.DateTimeFormat("en-US", options);
const withWeekday = new Intl.DateTimeFormat("en-US", { ...options, weekday: "short" });

export function fullSessionDate(date: string, weekday = false) {
  const parsed = parseSessionDate(date);
  return parsed ? (weekday ? withWeekday : short).format(parsed) : "Unknown date";
}

export function sessionWeek(date: string) {
  const start = parseSessionDate(date);
  if (!start) return "Unknown date";
  start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  return `Week of ${short.format(start)}`;
}
