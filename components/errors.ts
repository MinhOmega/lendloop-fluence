import { ConvexError } from "convex/values";

/** Permit only reviewed, actionable backend messages; never expose arbitrary backend output. */
const knownErrors: Record<string, string> = {
  "Sign in to continue.": "Your session expired. Please sign in again.",
  "Admin access required.": "Only an administrator can perform this action.",
  "Listing not found.": "This listing is no longer available. Refresh the board.",
  "Loan not found.": "This loan is no longer available. Refresh the board.",
  "Only the owner may edit this listing.": "You can edit only your own listings.",
  "You cannot remove this listing.": "You do not have permission to remove this listing.",
  "You cannot borrow your own listing.": "You cannot request your own tool.",
  "That date range is already booked.":
    "Those dates conflict with an approved or overdue loan. Choose a different date range.",
  "You already requested this tool for an overlapping range.":
    "You already have a pending request for this tool and overlapping dates. Check My requests.",
  "Only the lender may decide a pending request.":
    "Only the lender can approve or decline a pending request.",
  "This listing was removed. Decline the request instead.":
    "This listing was removed. You can still decline the pending request.",
  "The requested start date has passed. Ask the borrower to request a new date.":
    "The requested start date has passed. Decline the request and ask the borrower to choose new dates.",
  "Only the lender or borrower can return an approved loan.":
    "Only participants can mark an approved loan as returned.",
  "Use real dates in YYYY-MM-DD format.": "Choose valid calendar dates.",
  "The start date cannot be in the past.": "Choose a start date today or later.",
  "The end date must be on or after the start date.": "The end date must be on or after the start date.",
  "A loan cannot be longer than 31 calendar days.": "Choose a range of at most 31 calendar days.",
  "Choose a start date within one year.": "Choose a start date within the next year.",
};
export function messageForError(error: unknown): string {
  if (
    error instanceof ConvexError &&
    typeof error.data === "string" &&
    Object.hasOwn(knownErrors, error.data)
  ) {
    return knownErrors[error.data]!;
  }
  return "That action could not be completed. Check your input and try again.";
}
