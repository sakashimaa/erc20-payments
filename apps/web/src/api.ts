import type { AppType } from "@erc20/api/app";
import { hc } from "hono/client";

export const client = hc<AppType>("/");
