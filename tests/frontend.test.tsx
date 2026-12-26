import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConvexError } from "convex/values";
import { LoanList } from "../components/loan-list";
import { Catalog, defaultFilters } from "../components/listings";
import type { Id } from "../convex/_generated/dataModel";
import { PublicBoard } from "../components/public-board";
import { messageForError } from "../components/errors";

describe("public board", () => {
  it("renders a name/category-only list, even with extra properties returned by a bad fixture", () => {
    const tools = [
      {
        name: "Cordless drill",
        category: "Power tools",
        owner: "secret-owner-test",
        description: "secret-description-test",
        condition: "secret-condition-test",
      },
    ];
    const html = renderToStaticMarkup(
      <PublicBoard tools={tools} signin={<button>Sign in to lend or borrow</button>} />,
    );
    expect(html).toContain("Cordless drill");
    expect(html).toContain("Power tools");
    expect(html).not.toContain("secret-owner-test");
    expect(html).not.toContain("secret-description-test");
    expect(html).not.toContain("secret-condition-test");
  });
  it("renders an explicitly disabled sign-in and setup state without credentials", () => {
    const html = renderToStaticMarkup(<PublicBoard setup />);
    expect(html).toContain("Local setup required");
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("Setup mode");
    expect(html).not.toContain("Live availability");
  });
});
describe("action errors", () => {
  it("distinguishes booked dates, duplicate pending requests, removed listings and permissions", () => {
    expect(messageForError(new ConvexError("That date range is already booked."))).toContain(
      "approved or overdue",
    );
    expect(
      messageForError(new ConvexError("You already requested this tool for an overlapping range.")),
    ).toContain("pending request");
    expect(
      messageForError(new ConvexError("This listing was removed. Decline the request instead.")),
    ).toContain("decline");
    expect(messageForError(new ConvexError("Only the owner may edit this listing."))).toContain(
      "your own listings",
    );
  });
  it("does not disclose unknown backend error text", () => {
    expect(messageForError(new ConvexError("owner:private-token-identifier"))).not.toContain("private-token");
    expect(messageForError(new Error("sensitive detail"))).not.toContain("sensitive detail");
  });
});

describe("loan actions", () => {
  const loan = {
    _id: "loan" as Id<"loans">,
    toolId: "tool" as Id<"tools">,
    toolName: "Drill",
    status: "pending" as const,
    startDate: "2026-12-27",
    endDate: "2026-12-28",
    createdAt: 1,
    updatedAt: 1,
    canApprove: false,
    canDecline: true,
    canReturn: false,
    overdue: false,
    reminderSentAt: undefined,
    approvalBlock: null,
  };

  it.each([
    ["archived", "listing was removed"],
    ["expired", "start date has passed"],
    ["booked", "Another loan overlaps"],
  ] as const)("explains a blocked %s request and keeps Decline available", (approvalBlock, reason) => {
    const html = renderToStaticMarkup(
      <LoanList loans={[{ ...loan, approvalBlock }]} kind="incoming" onDecision={() => {}} />,
    );
    expect(html).toContain(reason);
    expect(html).toContain("Decline");
    expect(html).not.toContain("Approve");
    expect(html).not.toContain("Waiting for lender approval");
  });

  it("labels overdue loans before the first reminder and still allows returns", () => {
    const overdue = {
      ...loan,
      status: "approved" as const,
      canDecline: false,
      canReturn: true,
      overdue: true,
    };
    const html = renderToStaticMarkup(<LoanList loans={[overdue]} kind="requests" onReturn={() => {}} />);
    expect(html).toContain(">overdue<");
    expect(html).toContain("Mark returned");
    expect(html).not.toContain("Reminder recorded");
  });

  it("shows actions only in participant views", () => {
    const props = { loans: [{ ...loan, canApprove: true }], onDecision: () => {} };
    const lender = renderToStaticMarkup(<LoanList kind="incoming" {...props} />);
    const admin = renderToStaticMarkup(<LoanList kind="admin" {...props} />);
    expect(lender).toContain("Approve");
    expect(lender).toContain("Decline");
    expect(admin).not.toContain("Approve");
    expect(admin).not.toContain("Decline");
  });
});

describe("catalog", () => {
  const tool = {
    _id: "tool" as Id<"tools">,
    name: "Garden spade",
    category: "Garden",
    condition: "Good",
    description: "Long wooden handle",
    isTrustedLender: false,
    isOwner: false,
    available: false,
  };
  const props = { tools: [tool], onFilter: () => {}, busy: false, open: () => {} };
  it("offers future requests even for tools on loan today", () => {
    const html = renderToStaticMarkup(
      <Catalog {...props} filters={{ ...defaultFilters, search: " WOODEN " }} />,
    );
    expect(html).toContain("Garden spade");
    expect(html).toContain("On loan today");
    expect(html).toContain("Request to borrow");
  });
  it("distinguishes no matches from an empty library", () => {
    const html = renderToStaticMarkup(
      <Catalog {...props} filters={{ ...defaultFilters, category: "Kitchen" }} />,
    );
    expect(html).toContain("Clear filters");
    expect(html).not.toContain("Garden spade");
    expect(html).not.toContain("No tools listed");
  });
});
