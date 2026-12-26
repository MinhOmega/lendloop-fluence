import type { ReactNode } from "react";

type IconName =
  | "loop"
  | "grid"
  | "box"
  | "clock"
  | "inbox"
  | "shield"
  | "plus"
  | "arrow"
  | "search"
  | "drill"
  | "garden"
  | "kitchen"
  | "camp"
  | "tool"
  | "check"
  | "close"
  | "edit"
  | "trash"
  | "calendar"
  | "alert";
const paths: Record<IconName, ReactNode> = {
  loop: (
    <>
      <path d="M3 8h17l-4-4m4 4-4 4M21 16H4l4-4m-4 4 4 4" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.4" />
      <rect x="14" y="3" width="7" height="7" rx="1.4" />
      <rect x="3" y="14" width="7" height="7" rx="1.4" />
      <rect x="14" y="14" width="7" height="7" rx="1.4" />
    </>
  ),
  box: (
    <>
      <path d="m3 7 9-4 9 4v11l-9 3-9-3zM3 7l9 4 9-4M12 11v10" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  inbox: (
    <>
      <path d="M4 5h16l2 10v5H2v-5zM2 15h6l2 3h4l2-3h6" />
    </>
  ),
  shield: (
    <>
      <path d="m12 3 8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6z" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  drill: (
    <>
      <path d="M3 6h13l3 3v4h-7l-1 7H7l1-7H3zM19 9h3M6 9h7" />
    </>
  ),
  garden: (
    <>
      <path d="M12 21V11M12 14C4 14 3 8 3 4c6 0 9 4 9 10ZM12 12C12 6 16 3 21 3c0 6-4 9-9 9" />
    </>
  ),
  kitchen: (
    <>
      <path d="M4 3v7c0 3 6 3 6 0V3M7 3v18M17 3c-3 3-3 8 0 9h3M20 3v18" />
    </>
  ),
  camp: (
    <>
      <path d="m2 20 10-16 10 16ZM7 20l5-8 5 8M12 4v-2" />
    </>
  ),
  tool: (
    <>
      <path d="m14 8 2-2 3 1 2-3c2 4 0 8-4 9l-8 8a2 2 0 0 1-3-3l8-8q-1-1 0-2Z" />
    </>
  ),
  check: <path d="m5 12 5 5 9-10" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  edit: (
    <>
      <path d="m5 16 10-10 4 4L9 20H5zM13 8l4 4M15 6l2-2 4 4-2 2" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 2v6M17 2v6M3 11h18" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6m0 4h.01" />
    </>
  ),
};
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}
export function Brand() {
  return (
    <a href="/" className="brand" aria-label="LendLoop home">
      <span className="brand-mark">
        <Icon name="loop" size={26} />
      </span>
      <span>
        Lend<span className="brand-accent">Loop</span>
        <small>SHARE MORE, BUY LESS</small>
      </span>
    </a>
  );
}
export function CategoryIcon({ category }: { category: string }) {
  const c = category.toLowerCase();
  const name = c.includes("power")
    ? "drill"
    : c.includes("garden")
      ? "garden"
      : c.includes("kitchen")
        ? "kitchen"
        : c.includes("camp")
          ? "camp"
          : "tool";
  return (
    <span className={`category-icon category-${name}`}>
      <Icon name={name} size={26} />
    </span>
  );
}
export function Empty({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name="box" size={28} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}
export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" />
      {label}
    </div>
  );
}
