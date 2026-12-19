import { request } from "@/lib/api/client";
import type { VideoIntroResponse } from "./types";

export const videoIntroApi = {
  get: () => request<VideoIntroResponse>("/video-intro"),
};
