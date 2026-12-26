import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { api } from "@/convex/_generated/api";
import { utcDay, validateDates } from "@/convex/lib/domain";
import { categories, type ListingDialog } from "./listings";
import { messageForError } from "./errors";
import { CategoryIcon, Icon } from "./ui";

type ListingInput = FunctionArgs<typeof api.tools.create>;
const conditions = ["Like new", "Good", "Fair", "Needs care"];
const emptyListing: ListingInput = { name: "", category: categories[0], condition: "Good", description: "" };

type Props = {
  modal: ListingDialog;
  onClose: () => void;
  onSaved: (message: string, screen?: "listings" | "requests") => void;
};

export function BoardModal({ modal, onClose, onSaved }: Props) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const request = useMutation(api.loans.request);
  const today = utcDay();
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, setInput] = useState<ListingInput>(
    modal.type === "listing" && modal.listing
      ? {
          name: modal.listing.name,
          category: modal.listing.category,
          condition: modal.listing.condition,
          description: modal.listing.description,
        }
      : emptyListing,
  );
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => {
      if (el?.open) el.close();
    };
  }, []);
  const title =
    modal.type === "listing"
      ? modal.listing
        ? "Edit listing"
        : "List a tool"
      : modal.type === "request"
        ? "Request to borrow"
        : "Remove listing?";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (modal.type === "listing" && (!input.name.trim() || !input.description.trim())) {
      setError("Enter a tool name and a short description.");
      return;
    }
    if (modal.type === "request") {
      const invalid = validateDates(start, end, utcDay());
      if (invalid) {
        setError(invalid);
        return;
      }
    }
    setSaving(true);
    try {
      if (modal.type === "listing") {
        const fields = { ...input, name: input.name.trim(), description: input.description.trim() };
        if (modal.listing) await update({ toolId: modal.listing._id, ...fields });
        else await create(fields);
        onSaved(modal.listing ? "Listing updated." : "Tool listed.", "listings");
      } else if (modal.type === "request") {
        await request({ toolId: modal.listing._id, startDate: start, endDate: end });
        onSaved("Request sent.", "requests");
      } else {
        await remove({ toolId: modal.listing._id });
        onSaved("Listing removed.");
      }
    } catch (e) {
      setError(messageForError(e));
    } finally {
      setSaving(false);
    }
  }
  const categoryOptions = Array.from(new Set([...categories, input.category]));
  const conditionOptions = Array.from(new Set([...conditions, input.condition]));
  return (
    <dialog
      className="modal"
      ref={dialog}
      aria-labelledby="modal-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
    >
      <form onSubmit={submit}>
        <div className="modal-head">
          <div>
            <span className="eyebrow">YOUR NEIGHBORHOOD</span>
            <h2 id="modal-title">{title}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close dialog"
          >
            <Icon name="close" />
          </button>
        </div>
        {modal.type === "listing" && (
          <div className="form-fields">
            <label>
              Tool name <span className="required">*</span>
              <input
                required
                maxLength={100}
                value={input.name}
                placeholder="e.g. Cordless drill"
                onChange={(e) => setInput({ ...input, name: e.target.value })}
              />
            </label>
            <div className="form-grid">
              <label>
                Category
                <select
                  value={input.category}
                  onChange={(e) => setInput({ ...input, category: e.target.value })}
                >
                  {categoryOptions.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Condition
                <select
                  value={input.condition}
                  onChange={(e) => setInput({ ...input, condition: e.target.value })}
                >
                  {conditionOptions.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Short description <span className="required">*</span>
              <textarea
                required
                rows={4}
                maxLength={500}
                placeholder="What should a borrower know? Avoid contact details."
                value={input.description}
                onChange={(e) => setInput({ ...input, description: e.target.value })}
              />
              <span className="field-hint">
                {input.description.length}/500 · Only signed-in neighbors see this description.
              </span>
            </label>
          </div>
        )}
        {modal.type === "request" && (
          <div className="form-fields">
            <div className="modal-tool">
              <CategoryIcon category={modal.listing.category} />
              <div>
                <strong>{modal.listing.name}</strong>
                <p>{modal.listing.category}</p>
              </div>
            </div>
            <p>
              Both dates count toward your loan. The tool is reserved when the lender approves your request.
            </p>
            <div className="form-grid">
              <label>
                Start date
                <input
                  required
                  type="date"
                  value={start}
                  min={today}
                  onChange={(e) => {
                    setStart(e.target.value);
                    if (e.target.value > end) setEnd(e.target.value);
                  }}
                />
              </label>
              <label>
                End date
                <input
                  required
                  type="date"
                  value={end}
                  min={start || today}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </label>
            </div>
            <span className="field-hint">
              Dates are UTC calendar dates. Choose up to 31 days, starting within one year.
            </span>
          </div>
        )}
        {modal.type === "remove" && (
          <p className="remove-copy">
            Remove <strong>{modal.listing.name}</strong> from the library? You can still record returns and
            decline pending requests. New requests and approvals will stop.
          </p>
        )}
        {error && (
          <div className="banner danger" role="alert">
            <Icon name="alert" size={18} />
            <span>{error}</span>
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button
            className={`button ${modal.type === "remove" ? "danger-button" : "primary"}`}
            disabled={saving}
            type="submit"
          >
            {saving
              ? "Saving…"
              : modal.type === "listing"
                ? "Save listing"
                : modal.type === "request"
                  ? "Send request"
                  : "Remove listing"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
