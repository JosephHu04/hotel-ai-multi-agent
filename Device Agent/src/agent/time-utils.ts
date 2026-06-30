import type { Language } from "./types.js";

export function detectLanguage(text: string, locale?: string): Language {
  if (locale?.toLowerCase().startsWith("zh")) return "zh";
  if (locale?.toLowerCase().startsWith("en")) return "en";
  return /[㐀-鿿豈-﫿]/.test(text) ? "zh" : "en";
}

function chineseNumber(text: string): number | undefined {
  const digits: Record<string, number> = {
    零: 0,
    〇: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };
  if (/^\d+$/.test(text)) return Number(text);
  if (text === "十") return 10;
  if (text.startsWith("十")) {
    const ones = digits[text.slice(1)];
    return ones === undefined ? undefined : 10 + ones;
  }
  if (text.endsWith("十")) {
    const tens = digits[text.slice(0, -1)];
    return tens === undefined ? undefined : tens * 10;
  }
  const parts = text.split("十");
  if (parts.length === 2) {
    const tens = digits[parts[0] ?? ""];
    const ones = parts[1] ? digits[parts[1]] : 0;
    if (tens !== undefined && ones !== undefined) return tens * 10 + ones;
  }
  return digits[text];
}

/**
 * Extract a 24-hour HH:mm time from natural language text.
 * Supports:
 *  - Digital: "07:30", "23:59"
 *  - Chinese: "早上7点", "下午3点半", "晚上八点"
 *  - English: "3pm", "7:30am", "12:00pm"
 */
export function clockTime(text: string): string | undefined {
  // Digital format HH:mm
  const digital = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (digital) return `${digital[1]!.padStart(2, "0")}:${digital[2]}`;

  // Chinese format: period + number + 点/时 + optional 半
  // Period: 早上/上午/中午/下午/晚上/凌晨
  // Digit order matters: 1[0-9]|2[0-3] must come before [0-9] so "12" matches as 12 not 1
  const chinese = text.match(
    /(?:(早上|上午|中午|下午|晚上|凌晨)\s*)?(1[0-9]|2[0-3]|[0-9]|[零〇一二两三四五六七八九十]{1,3})\s*(?:点|时)(半)?/,
  );
  if (chinese) {
    const parsedHour = chineseNumber(chinese[2] ?? "");
    if (parsedHour === undefined || parsedHour > 23) return undefined;
    let hour = parsedHour;
    if ((chinese[1] === "下午" || chinese[1] === "晚上" || chinese[1] === "中午") && hour < 12) hour += 12;
    if (chinese[1] === "凌晨" && hour === 12) hour = 0;
    return `${String(hour).padStart(2, "0")}:${chinese[3] ? "30" : "00"}`;
  }

  // English format: 3pm, 7:30am, 12:00pm
  const english = text.match(/\b([0-9]|1[0-2])(?::([0-5]\d))?\s*(am|pm)\b/i);
  if (!english) return undefined;
  let hour = Number(english[1]);
  if (english[3]!.toLowerCase() === "pm" && hour < 12) hour += 12;
  if (english[3]!.toLowerCase() === "am" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${english[2] ?? "00"}`;
}

/** Get today's weekday in Chinese, e.g. "周三" */
export function todayWeekday(): string {
  const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return days[new Date().getDay()]!;
}

/** Format a Date as YYYY-MM-DD */
export function formatDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Get today's Date (local, time stripped) */
export function todayDate(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Get the weekday index (0=Sun) for a given date */
export function weekdayIndex(d: Date): number {
  return d.getDay();
}

/** Add N days to a reference date (returns new Date, doesn't mutate input) */
export function addDays(reference: Date, days: number): Date {
  const d = new Date(reference);
  d.setDate(d.getDate() + days);
  return d;
}

/** Days after today: 1=tomorrow, 2=day after tomorrow, 3=three days from now */
export function daysFromToday(offset: number): Date {
  const d = todayDate();
  d.setDate(d.getDate() + offset);
  return d;
}

/**
 * Parse relative day expressions from Chinese text.
 * Returns offset from today (1=tomorrow, 2=后天, 3=大后天), or undefined.
 */
export function relativeDayOffset(text: string): number | undefined {
  // Order matters: 大后天 must be checked before 后天
  if (/大后天|大後天|three days from now/i.test(text)) return 3;
  if (/后天|後天|day after tomorrow/i.test(text)) return 2;
  if (/明天|明日|tomorrow/i.test(text)) return 1;
  return undefined;
}

/**
 * Parse "周X" / "星期X" / "Monday" style expressions.
 * Returns the target weekday index (0=Sun, 6=Sat) or undefined.
 */
export function targetWeekday(text: string): number | undefined {
  const weekdaysZh: Record<string, number> = {
    周天: 0, 周日: 0, 星期天: 0, 星期日: 0,
    周一: 1, 星期一: 1,
    周二: 2, 星期二: 2,
    周三: 3, 星期三: 3,
    周四: 4, 星期四: 4,
    周五: 5, 星期五: 5,
    周六: 6, 星期六: 6,
  };
  const zhMatch = text.match(/周([一二三四五六日天])|星期([一二三四五六日天])/);
  if (zhMatch) {
    const key = zhMatch[0]!;
    return weekdaysZh[key];
  }
  const weekdaysEn: Record<string, number> = {
    sunday: 0, monday: 1, tuesday: 2, wednesday: 3,
    thursday: 4, friday: 5, saturday: 6,
  };
  const enMatch = text.match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (enMatch?.[1]) return weekdaysEn[enMatch[1].toLowerCase()];
  return undefined;
}

/**
 * Calculate the date of the next occurrence of a given weekday.
 * If today is that weekday and no "下" prefix, returns today.
 * If "下周X" or today is that weekday, returns next week's occurrence.
 */
export function nextWeekdayDate(targetDow: number, reference: Date = todayDate()): Date {
  const refDow = weekdayIndex(reference);
  const diff = (targetDow - refDow + 7) % 7;
  const d = new Date(reference);
  d.setDate(d.getDate() + (diff === 0 ? 0 : diff));
  return d;
}

/** Check if text implies "next week" (下周 / next) */
export function isNextWeek(text: string): boolean {
  return /下周|下星期|next week/i.test(text);
}

/** Check if text contains the keyword "每周" or "every" for weekly repeat */
export function isWeeklyRepeat(text: string): boolean {
  return /每周|每个星期|每一周|every week|every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.test(text);
}
