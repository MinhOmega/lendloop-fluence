export const DAY_MS = 86_400_000;
export type LoanStatus = "pending" | "approved" | "declined" | "returned";
export type EventType = "requested" | "approved" | "declined" | "returned";
export type Recipient = "owner" | "borrower";

export function utcDay(ms = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isValidDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validateDates(startDate: string, endDate: string, today: string): string | null {
  if (!isValidDay(startDate) || !isValidDay(endDate)) return "Use real dates in YYYY-MM-DD format.";
  if (startDate < today) return "The start date cannot be in the past.";
  if (endDate < startDate) return "The end date must be on or after the start date.";
  const length = Date.parse(endDate) - Date.parse(startDate);
  if (length > 30 * DAY_MS) return "A loan cannot be longer than 31 calendar days.";
  if (Date.parse(startDate) - Date.parse(today) > 365 * DAY_MS) return "Choose a start date within one year.";
  return null;
}

export function datesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function cleanTool(input: { name: string; category: string; condition: string; description: string }) {
  const result = {
    name: input.name.trim(),
    category: input.category.trim(),
    condition: input.condition.trim(),
    description: input.description.trim(),
  };
  for (const [key, max] of [
    ["name", 100],
    ["category", 60],
    ["condition", 60],
    ["description", 500],
  ] as const) {
    if (
      !result[key] ||
      result[key].length > max ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result[key])
    ) {
      throw new Error(`${key} must be 1–${max} characters (no control characters).`);
    }
  }
  return result;
}

export function permissions(status: LoanStatus, actor: string, owner: string, borrower: string) {
  const ownerAct = actor === owner;
  const participant = ownerAct || actor === borrower;
  return {
    canApprove: ownerAct && status === "pending",
    canDecline: ownerAct && status === "pending",
    canReturn: participant && status === "approved",
  };
}

export function reminderKey(loanId: string, day: string): string {
  if (!isValidDay(day)) throw new Error("Invalid reminder day.");
  return `overdue:${loanId}:${day}`;
}

export function isOverdue(status: LoanStatus, endDate: string, today: string): boolean {
  return status === "approved" && endDate < today;
}
