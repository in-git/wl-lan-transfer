import { request } from "@/lib/api/client";
import type { DemoPlaceholderResponse } from "./types";

export const demoPlaceholderApi = {
  get: () => request<DemoPlaceholderResponse>("/demo-placeholder"),
};
