import type { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { Brand, CategoryIcon, Empty, Icon, Spinner } from "./ui";

type PublicTool = FunctionReturnType<typeof api.tools.publicList>[number];

export function PublicBoard({
  tools,
  signin,
  setup = false,
  connecting = false,
}: {
  tools?: PublicTool[];
  signin?: ReactNode;
  setup?: boolean;
  connecting?: boolean;
}) {
  return (
    <div className="public-shell">
      <header className="public-header">
        <div className="header-inner">
          <Brand />
          <div className="header-actions">
            {signin || <span className="quiet-label">Neighborhood tool library</span>}
          </div>
        </div>
      </header>
      <main id="main" className="public-main">
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow hero-eyebrow">
              <span className="status-dot" /> THE GOOD STUFF IS NEXT DOOR
            </span>
            <h1>
              Borrow what
              <br />
              you need.
              <br />
              <em>
                Lend what
                <br className="hero-break" /> you don’t.
              </em>
            </h1>
            <p>
              Make room in the garage, save money, and get to know your neighbors. One shared tool at a time.
            </p>
            <div className="hero-actions">
              {signin || (
                <button type="button" disabled className="button muted-button" aria-disabled="true">
                  Sign in to lend or borrow
                </button>
              )}
              <a className="text-link" href="#tool-library">
                Browse tools <Icon name="arrow" size={16} />
              </a>
            </div>
          </div>
          <div className="hero-visual" aria-hidden="true">
            <div className="orbit-ring ring-outer" />
            <div className="orbit-ring ring-inner" />
            <div className="floating-card float-garden">
              <span>
                <Icon name="garden" size={34} />
              </span>
              <b>Grow together</b>
              <small>Garden</small>
            </div>
            <div className="floating-card float-power">
              <span>
                <Icon name="drill" size={43} />
              </span>
              <b>Make it happen</b>
              <small>Power tools</small>
            </div>
            <div className="floating-card float-camp">
              <span>
                <Icon name="camp" size={34} />
              </span>
              <b>Go further</b>
              <small>Camping</small>
            </div>
            <div className="hero-loop">
              <Icon name="loop" size={72} />
            </div>
            <span className="visual-tag">
              GOOD NEIGHBORS
              <br />
              GREAT TOOLS
            </span>
          </div>
        </section>
        <section id="tool-library" className="public-library">
          <div className="section-heading">
            <div>
              <span className="eyebrow">THE NEIGHBORHOOD LIBRARY</span>
              <h2>Find your next tool.</h2>
              <p>Browse tools available today. Sign in for details or to request future dates.</p>
            </div>
            <span className="pill soft">
              {setup
                ? "Setup mode"
                : connecting
                  ? "Connecting…"
                  : tools
                    ? `${tools.length} available`
                    : "Loading…"}
            </span>
          </div>
          {setup ? (
            <div className="setup-notice" role="status">
              <Icon name="alert" size={22} />
              <div>
                <strong>Local setup required</strong>
                <p>
                  Configure Clerk and Convex using the README to load actual listings and enable sign-in. No
                  credentials or private data are included here.
                </p>
              </div>
            </div>
          ) : connecting ? (
            <Spinner label="Connecting your secure session…" />
          ) : tools === undefined ? (
            <Spinner label="Loading available tools…" />
          ) : tools.length === 0 ? (
            <Empty
              title="No tools available today"
              text="Check back after a return or sign in to request future dates."
              action={signin}
            />
          ) : (
            <div className="public-grid">
              {tools.map((tool, index) => (
                <article key={`${tool.name}-${tool.category}-${index}`} className="public-tool">
                  <CategoryIcon category={tool.category} />
                  <div>
                    <h3>{tool.name}</h3>
                    <p>{tool.category}</p>
                  </div>
                  <span className="mini-available">
                    <span className="status-dot" /> Available
                  </span>
                </article>
              ))}
            </div>
          )}
        </section>
        <section className="public-info">
          <div>
            <Icon name="shield" size={24} />
            <h3>Privacy by default</h3>
            <p>Public listings show names and categories, not personal information.</p>
          </div>
          <div>
            <Icon name="calendar" size={24} />
            <h3>Simple borrowing</h3>
            <p>Choose a date range and wait for the lender to approve your request.</p>
          </div>
          <div>
            <Icon name="loop" size={24} />
            <h3>Easy returns</h3>
            <p>Return the tool, update the loan, and keep the sharing cycle going.</p>
          </div>
        </section>
      </main>
      <footer className="public-footer">
        <Brand />
        <p>Built for a neighborhood that shares.</p>
        <span>© LendLoop</span>
      </footer>
    </div>
  );
}
