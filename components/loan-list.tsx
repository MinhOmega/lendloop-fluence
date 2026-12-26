import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { Empty, Icon, Spinner } from "./ui";

type Loan = FunctionReturnType<typeof api.loans.incoming>[number];
type LoanListProps = {
  loans: Loan[] | undefined;
  kind: "requests" | "incoming" | "admin";
  busy?: boolean;
  onDecision?: (id: Loan["_id"], decision: "approve" | "decline") => void;
  onReturn?: (id: Loan["_id"]) => void;
};

const emptyState = {
  requests: { title: "No requests yet", text: "Choose a tool and the dates you need it." },
  incoming: { title: "No incoming requests", text: "Requests for your tools will appear here." },
  admin: { title: "No loans yet", text: "New requests will appear here." },
};

const blockedMessages = {
  archived: "The listing was removed. This request can only be declined.",
  expired: "The start date has passed. A new request is needed.",
  booked: "Another loan overlaps these dates or is overdue.",
};

const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function LoanList({ loans, kind, busy, onDecision, onReturn }: LoanListProps) {
  if (!loans) return <Spinner label="Loading requests…" />;
  if (!loans.length) return <Empty {...emptyState[kind]} />;

  return (
    <div className="loan-list">
      {loans.map((loan) => {
        const status = loan.overdue ? "overdue" : loan.status;
        return (
          <article key={loan._id} className="loan-card">
            <div className="loan-head">
              <div>
                <span className="category-label">BORROW REQUEST</span>
                <h3>{loan.toolName}</h3>
              </div>
              <span className={`pill loan-status ${status}`}>{status}</span>
            </div>
            <div className="loan-dates">
              <Icon name="calendar" size={19} />
              <span>{date.formatRange(new Date(loan.startDate), new Date(loan.endDate))}</span>
            </div>
            {loan.reminderSentAt !== undefined && (
              <p className="automation-label">
                <Icon name="clock" size={15} /> Reminder recorded {date.format(loan.reminderSentAt)}
              </p>
            )}
            {loan.approvalBlock ? (
              <p className="quiet-label">{blockedMessages[loan.approvalBlock]}</p>
            ) : (
              kind === "requests" &&
              loan.status === "pending" && <p className="quiet-label">Waiting for lender approval</p>
            )}
            {kind !== "admin" && (
              <div className="loan-actions">
                {loan.canApprove && onDecision && (
                  <button
                    className="button primary small"
                    disabled={busy}
                    onClick={() => onDecision(loan._id, "approve")}
                  >
                    <Icon name="check" size={16} /> Approve
                  </button>
                )}
                {loan.canDecline && onDecision && (
                  <button
                    className="button secondary small"
                    disabled={busy}
                    onClick={() => onDecision(loan._id, "decline")}
                  >
                    Decline
                  </button>
                )}
                {loan.canReturn && onReturn && (
                  <button
                    className="button secondary small"
                    disabled={busy}
                    onClick={() => onReturn(loan._id)}
                  >
                    <Icon name="check" size={16} /> Mark returned
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
