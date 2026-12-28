import { renderElementToBlob } from "lib/copyElementAsImage";
import { getRootShareApiUrl } from "lib/legacy";
import { metrics } from "lib/metrics";

const ROOT_SHARE_URL = getRootShareApiUrl();
const UPLOAD_URL = ROOT_SHARE_URL + "/api/upload";
const SHARE_URL = ROOT_SHARE_URL + "/api/s";

const UPLOAD_IMAGE_OPTIONS = { quality: 0.95, canvasWidth: 460, canvasHeight: 240 };

export type UploadedImageInfo = {
  id: string;
};

export type ShareImageSize = { canvasWidth: number; canvasHeight: number; pixelRatio?: number };

/** What the share service forwards to the Wrapped page: the shared card, the dare score and the sharer's type */
export type WrappedShareLinkParams = { card?: string; score?: string; type?: string };

/** Marks a visit that came from a link shared from Wrapped; the app stores it like any other utm_source */
export const WRAPPED_UTM_SOURCE = "wrapped2026";

export function getShareURL(
  imageId: string,
  ref?: string,
  page?: "wrapped",
  wrappedParams?: WrappedShareLinkParams
): string {
  let url = `${SHARE_URL}?id=${imageId}`;
  if (ref) {
    url += `&ref=${ref}`;
  }
  if (page) {
    url += `&page=${page}`;
  }
  if (page === "wrapped") {
    url += `&utm_source=${WRAPPED_UTM_SOURCE}`;
    for (const key of ["card", "score", "type"] as const) {
      const value = wrappedParams?.[key];
      if (value) {
        url += `&${key}=${encodeURIComponent(value)}`;
      }
    }
  }
  return url;
}

export async function uploadElementAsShareImage(
  element: HTMLElement,
  size: ShareImageSize = UPLOAD_IMAGE_OPTIONS
): Promise<UploadedImageInfo> {
  try {
    const blob = await renderElementToBlob(element, { ...UPLOAD_IMAGE_OPTIONS, ...size });

    const res = await fetch(UPLOAD_URL, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: blob,
    });

    if (!res.ok) {
      throw new Error(`Upload failed: ${res.status} ${res.statusText}`);
    }

    const imageInfo = await res.json();

    if (!imageInfo?.id) {
      throw new Error("Image upload failed: no id returned");
    }

    return imageInfo as UploadedImageInfo;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("Share image upload failed", error);
    metrics.pushError(error, "shareImage.upload");
    throw error;
  }
}
