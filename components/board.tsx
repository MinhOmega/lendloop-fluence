"use client";

import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { Admin } from "./admin";
import { BoardModal } from "./board-modal";
import { messageForError } from "./errors";
import { Catalog, ToolGrid, defaultFilters, type ListingDialog } from "./listings";
import { LoanList } from "./loan-list";
import { PublicBoard } from "./public-board";
import { Brand, Icon } from "./ui";

const sections = [
  {
    id: "browse",
    label: "Browse tools",
    short: "Browse",
    icon: "grid",
    title: "Find a tool",
    subtitle: "Search the library or list a tool of your own.",
  },
  {
    id: "listings",
    label: "My listings",
    short: "Listings",
    icon: "box",
    title: "My listings",
    subtitle: "Edit a listing or remove it from the library.",
  },
  {
    id: "requests",
    label: "My requests",
    short: "Requests",
    icon: "clock",
    title: "My requests",
    subtitle: "Check the status of your requests and mark tools as returned.",
  },
  {
    id: "incoming",
    label: "Incoming requests",
    short: "Inbox",
    icon: "inbox",
    title: "Incoming requests",
    subtitle: "Approve or decline requests for your tools and track returns.",
  },
  {
    id: "admin",
    label: "Admin",
    short: "Admin",
    icon: "shield",
    title: "Admin overview",
    subtitle: "Review loans and manage listings and trusted lenders.",
  },
] as const;

type Screen = (typeof sections)[number]["id"];
type Feedback = { kind: "success" | "danger"; text: string };

export function LiveBoard() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const ready = isLoaded && isSignedIn && !isLoading && isAuthenticated;
  const tools = useQuery(api.tools.publicList, ready ? "skip" : {});
  if (ready) return <Dashboard key={userId} />;
  if (!isLoaded || (isSignedIn && isLoading)) {
    return <PublicBoard connecting signin={<span className="quiet-label">Connecting…</span>} />;
  }
  const signin = isSignedIn ? (
    <div className="identity-retry">
      <span>Session not connected</span>
      <UserButton />
    </div>
  ) : (
    <SignInButton mode="modal">
      <button className="button primary">
        Sign in to lend or borrow <Icon name="arrow" size={17} />
      </button>
    </SignInButton>
  );
  return <PublicBoard tools={tools} signin={signin} />;
}

function Dashboard() {
  const [screen, setScreen] = useState<Screen>("browse");
  const [filters, setFilters] = useState(defaultFilters);
  const [modal, setModal] = useState<ListingDialog | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);

  const profile = useQuery(api.users.me, {});
  const navigation = sections.filter((s) => s.id !== "admin" || profile?.role === "admin");
  const current = navigation.find((s) => s.id === screen) ?? sections[0];
  const view = current.id;
  const tools = useQuery(api.tools.list, view === "browse" ? {} : "skip");
  const mine = useQuery(api.tools.mine, view === "listings" ? {} : "skip");
  const requests = useQuery(api.loans.myRequests, view === "requests" ? {} : "skip");
  const incoming = useQuery(api.loans.incoming, view === "incoming" ? {} : "skip");
  const decide = useMutation(api.loans.decide);
  const markReturned = useMutation(api.loans.markReturned);
  const setTrusted = useMutation(api.tools.setTrusted);

  async function perform(action: () => Promise<unknown>, text: string) {
    setBusy(true);
    setFeedback(null);
    try {
      await action();
      setFeedback({ kind: "success", text });
    } catch (error) {
      setFeedback({ kind: "danger", text: messageForError(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dashboard">
      <header className="dashboard-header">
        <Brand />
        <div className="header-actions">
          <span className="welcome-label">Your neighborhood</span>
          <UserButton />
        </div>
      </header>
      <div className="dashboard-body">
        <aside className="sidebar">
          <div className="side-label">YOUR WORKSPACE</div>
          <nav aria-label="Board sections">
            {navigation.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${view === item.id ? "selected" : ""}`}
                aria-label={item.label}
                aria-current={view === item.id ? "page" : undefined}
                onClick={() => {
                  setScreen(item.id);
                  setFeedback(null);
                }}
              >
                <Icon name={item.icon} />
                <span className="nav-label">{item.label}</span>
                <span className="nav-short">{item.short}</span>
                {view === item.id && <span className="nav-marker" />}
              </button>
            ))}
          </nav>
          <div className="side-tip">
            <Icon name="calendar" size={30} />
            <h3>When is a tool reserved?</h3>
            <p>
              A request holds the dates once the lender approves it. An overdue tool stays unavailable until
              someone records its return.
            </p>
          </div>
        </aside>
        <main id="main" className="workspace">
          <div className="workspace-top">
            <div>
              <div className="eyebrow">
                <span className="status-dot" /> LENDLOOP COMMUNITY
              </div>
              <h1>{current.title}</h1>
              <p>{current.subtitle}</p>
            </div>
            {(view === "browse" || view === "listings") && (
              <button
                className="button primary"
                onClick={() => setModal({ type: "listing" })}
                disabled={busy}
              >
                <Icon name="plus" /> List a tool
              </button>
            )}
          </div>
          {feedback && (
            <div className={`banner ${feedback.kind}`} role={feedback.kind === "danger" ? "alert" : "status"}>
              <Icon name={feedback.kind === "danger" ? "alert" : "check"} />
              <span>{feedback.text}</span>
              <button className="icon-button" onClick={() => setFeedback(null)} aria-label="Dismiss message">
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          {view === "browse" && (
            <Catalog tools={tools} filters={filters} onFilter={setFilters} busy={busy} open={setModal} />
          )}
          {view === "listings" && <ToolGrid mine tools={mine} busy={busy} open={setModal} />}
          {(view === "requests" || view === "incoming") && (
            <LoanList
              kind={view}
              loans={view === "requests" ? requests : incoming}
              busy={busy}
              onDecision={(loanId, decision) =>
                perform(
                  () => decide({ loanId, decision }),
                  decision === "approve" ? "Request approved." : "Request declined.",
                )
              }
              onReturn={(loanId) => perform(() => markReturned({ loanId }), "Loan marked as returned.")}
            />
          )}
          {view === "admin" && (
            <Admin
              busy={busy}
              onTrust={(tool) =>
                perform(
                  () => setTrusted({ toolId: tool._id, trusted: !tool.isTrustedLender }),
                  "Lender trust status updated.",
                )
              }
              onRemove={(listing) => setModal({ type: "remove", listing })}
            />
          )}
          <footer className="workspace-footer">
            <Icon name="calendar" size={16} /> All dates use UTC. Loans can last up to 31 days.
          </footer>
        </main>
      </div>
      {modal && (
        <BoardModal
          modal={modal}
          onClose={() => setModal(null)}
          onSaved={(text, next) => {
            if (next) setScreen(next);
            setFeedback({ kind: "success", text });
            setModal(null);
          }}
        />
      )}
    </div>
  );
}
