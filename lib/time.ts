import "server-only";
import { env } from "./env";

// All dates are shown in the gym's time zone, whatever the server or browser uses.
const timeZone = env.GYM_TIME_ZONE;
const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
const clockFormat = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" });

const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar day as YYYY-MM-DD. */
export const dayOf = (date: Date) => dayFormat.format(date);
export const formatClock = (date: Date) => clockFormat.format(date);
export const formatDate = (date: Date) => dateFormat.format(date);
export const minutesBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 60_000);

// Calendar days are computed in UTC, where every day has 24 hours.
export const addDays = (day: string, count: number) =>
  new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;
export const weekdayOf = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" }).format(Date.parse(day));
