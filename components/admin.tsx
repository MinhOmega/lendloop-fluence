import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Listing } from "./listings";
import { LoanList } from "./loan-list";
import { CategoryIcon, Empty, Icon, Spinner } from "./ui";

type Props = {
  busy: boolean;
  onTrust: (tool: Listing) => void;
  onRemove: (tool: Listing) => void;
};

export function Admin({ busy, onTrust, onRemove }: Props) {
  const tools = useQuery(api.tools.list, {});
  const loans = useQuery(api.loans.all, {});

  return (
    <div className="admin-area">
      <div className="admin-box">
        <h2>Manage listings</h2>
        <p>Changing a lender’s trusted status affects all their listings.</p>
        {!tools ? (
          <Spinner />
        ) : tools.length === 0 ? (
          <Empty title="No listings" text="New listings will appear here." />
        ) : (
          <div className="admin-list">
            {tools.map((tool) => (
              <article key={tool._id} className="admin-row">
                <CategoryIcon category={tool.category} />
                <div>
                  <h3>{tool.name}</h3>
                  <p>
                    {tool.category} · {tool.isTrustedLender ? "Trusted lender" : "Not yet trusted"}
                  </p>
                </div>
                <div className="row-actions">
                  <button className="button secondary small" disabled={busy} onClick={() => onTrust(tool)}>
                    {tool.isTrustedLender ? "Remove trust" : "Mark trusted"}
                  </button>
                  <button
                    className="icon-button danger-text"
                    disabled={busy}
                    aria-label={`Remove ${tool.name}`}
                    onClick={() => onRemove(tool)}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
      <div className="admin-box">
        <h2>All loans</h2>
        <p>Use Incoming requests or My requests to act on your own loans.</p>
        <LoanList loans={loans} kind="admin" />
      </div>
    </div>
  );
}
