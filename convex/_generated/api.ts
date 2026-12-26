/* Offline equivalent of Convex generated API; replaced by convex codegen. */
import type * as tools from "../tools";
import type * as users from "../users";
import type * as loans from "../loans";
import type * as automation from "../automation";
import type * as clock from "../clock";
import { anyApi } from "convex/server";
import type { ApiFromModules, FilterApi, FunctionReference } from "convex/server";

declare const fullApi: ApiFromModules<{
  tools: typeof tools;
  users: typeof users;
  loans: typeof loans;
  automation: typeof automation;
  clock: typeof clock;
}>;
export const api = anyApi as unknown as FilterApi<typeof fullApi, FunctionReference<any, "public">>;
export const internal = anyApi as unknown as FilterApi<typeof fullApi, FunctionReference<any, "internal">>;
