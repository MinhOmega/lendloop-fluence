import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { CategoryIcon, Empty, Icon, Spinner } from "./ui";

export type Listing = FunctionReturnType<typeof api.tools.list>[number];
export type ListingDialog =
  | { type: "listing"; listing?: Listing }
  | { type: "request"; listing: Listing }
  | { type: "remove"; listing: Listing };

export const categories = ["Power tools", "Garden", "Kitchen", "Camping", "Hand tools", "Cleaning", "Other"];
export const defaultFilters = { category: "", search: "" };
type Filters = typeof defaultFilters;
type Actions = { busy: boolean; open: (dialog: ListingDialog) => void };

type CatalogProps = Actions & {
  tools?: Listing[];
  filters: Filters;
  onFilter: (filters: Filters) => void;
};

export function Catalog({ tools, filters, onFilter, ...actions }: CatalogProps) {
  const { category, search } = filters;
  const term = search.trim().toLowerCase();
  const options = new Set([...categories, ...(tools?.map((tool) => tool.category) ?? [])]);
  if (category) options.add(category);
  const matches = tools?.filter(
    (tool) =>
      (!category || category === tool.category) &&
      (!term ||
        [tool.name, tool.description, tool.category].some((field) => field.toLowerCase().includes(term))),
  );

  return (
    <>
      <div className="metrics">
        <div>
          <span className="metric-label">Tools in the library</span>
          <strong>{tools?.length ?? "—"}</strong>
        </div>
        <div>
          <span className="metric-label">
            <span className="status-dot" /> Available today
          </span>
          <strong>{tools?.filter((t) => t.available).length ?? "—"}</strong>
        </div>
        <div>
          <span className="metric-label">From trusted lenders</span>
          <strong>{tools?.filter((t) => t.isTrustedLender).length ?? "—"}</strong>
        </div>
      </div>
      <div className="filter-row">
        <label className="search-control">
          <Icon name="search" />
          <span className="sr-only">Search tools</span>
          <input
            type="search"
            placeholder="Search tools…"
            value={search}
            onChange={(e) => onFilter({ category, search: e.target.value })}
          />
        </label>
        <label className="select-control">
          <span className="sr-only">Filter by category</span>
          <select value={category} onChange={(e) => onFilter({ search, category: e.target.value })}>
            <option value="">All categories</option>
            {Array.from(options)
              .sort()
              .map((c) => (
                <option key={c}>{c}</option>
              ))}
          </select>
        </label>
      </div>
      <p className="filter-hint">Availability is for today. You can also request a tool for a future date.</p>
      {tools?.length && !matches?.length ? (
        <Empty
          title="No matching tools"
          text="Try a different name or category."
          action={
            <button className="button secondary" onClick={() => onFilter(defaultFilters)}>
              Clear filters
            </button>
          }
        />
      ) : (
        <ToolGrid tools={matches} {...actions} />
      )}
    </>
  );
}

export function ToolGrid({ tools, mine, busy, open }: Actions & { tools?: Listing[]; mine?: boolean }) {
  if (!tools) return <Spinner label="Loading listings…" />;
  if (!tools.length)
    return (
      <Empty
        title={mine ? "You haven’t listed any tools" : "No tools listed yet"}
        text="Add a tool you’re happy to lend."
        action={
          <button className="button secondary" disabled={busy} onClick={() => open({ type: "listing" })}>
            List a tool
          </button>
        }
      />
    );
  return (
    <div className="tool-grid">
      {tools.map((tool) => (
        <ToolCard
          key={tool._id}
          tool={tool}
          busy={busy}
          onRequest={() => open({ type: "request", listing: tool })}
          onEdit={() => open({ type: "listing", listing: tool })}
          onRemove={() => open({ type: "remove", listing: tool })}
        />
      ))}
    </div>
  );
}

function ToolCard({
  tool,
  busy,
  onRequest,
  onEdit,
  onRemove,
}: {
  tool: Listing;
  busy: boolean;
  onRequest: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <article className="tool-card">
      <div className="tool-card-top">
        <CategoryIcon category={tool.category} />
        <span className={`pill ${tool.available ? "available" : "unavailable"}`}>
          <span className="status-dot" />
          {tool.available ? "Available today" : "On loan today"}
        </span>
      </div>
      <div className="tool-copy">
        <div className="category-label">{tool.category}</div>
        <h2>{tool.name}</h2>
        <p>{tool.description}</p>
      </div>
      <div className="tool-meta">
        <span>
          Condition <strong>{tool.condition}</strong>
        </span>
        {tool.isTrustedLender && (
          <span className="trusted">
            <Icon name="shield" size={16} /> Trusted lender
          </span>
        )}
      </div>
      <div className="tool-actions">
        {tool.isOwner ? (
          <>
            <span className="your-listing">Your listing</span>
            <div className="row-actions">
              <button
                className="icon-button"
                aria-label={`Edit ${tool.name}`}
                onClick={onEdit}
                disabled={busy}
              >
                <Icon name="edit" />
              </button>
              <button
                className="icon-button danger-text"
                aria-label={`Remove ${tool.name}`}
                onClick={onRemove}
                disabled={busy}
              >
                <Icon name="trash" />
              </button>
            </div>
          </>
        ) : (
          <button className="button secondary full" onClick={onRequest} disabled={busy}>
            Request to borrow <Icon name="arrow" size={18} />
          </button>
        )}
      </div>
    </article>
  );
}
