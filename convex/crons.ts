import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// The scheduled mutation refreshes day-dependent public/authorized views without trusting client time.
crons.daily(
  "refresh listing availability at UTC midnight",
  { hourUTC: 0, minuteUTC: 0 },
  internal.clock.tick,
);
export default crons;
