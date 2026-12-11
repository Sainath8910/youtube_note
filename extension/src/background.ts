import {
  dispatchAuthRuntimeMessage,
  getBackgroundAuth,
} from "./backgroundAuth";
import { djangoApiUrl, fetchDjangoApi } from "./djangoApiRequest";
import { openDashboardTab } from "./openDashboardTab";
import { normalizePageSourceUrl } from "./pageSource";
import { isTrustedProfileRequestSender } from "./profileTrust";

const backgroundAuth = getBackgroundAuth();
const fetchDjangoApiWithAuth = fetchDjangoApi(() =>
  backgroundAuth.getAccessToken(),
);
void backgroundAuth.initialize().then((result) => {
  if (!result.success) {
    console.warn(
      "[YouTube Knowledge] Supabase session restoration failed:",
      result.error.code,
    );
  }
});

function togglePageSidebar(tabId: number): void {
  chrome.tabs.sendMessage(tabId, { type: "TOGGLE_PAGE_SIDEBAR" }, () => {
    if (!chrome.runtime.lastError) return;
    void chrome.scripting
      .executeScript({
        target: { tabId },
        files: ["content.js"],
      })
      .catch((error: unknown) => {
        console.error("[YouTube Notes] Could not open the page sidebar:", error);
      });
  });
}

chrome.action.onClicked.addListener((tab) => {
  if (!tab.url || !tab.id) {
    openDashboardTab(chrome);
    return;
  }
  if (!normalizePageSourceUrl(tab.url)) {
    openDashboardTab(chrome);
    return;
  }

  togglePageSidebar(tab.id);
});

interface ScreenshotGeometry {
  bounds: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
}

interface ScreenshotCaptureRequest extends ScreenshotGeometry {
  videoId: string;
  timestampSeconds: number;
}

interface PageSectionScreenshotRequest extends ScreenshotGeometry {
  sourceUrl: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScreenshotCaptureRequest(
  value: unknown,
): value is ScreenshotCaptureRequest {
  if (!isRecord(value) || !isRecord(value.bounds) || !isRecord(value.viewport)) {
    return false;
  }
  const bounds = value.bounds;
  const viewport = value.viewport;
  return (
    typeof value.videoId === "string" &&
    value.videoId.length > 0 &&
    typeof value.timestampSeconds === "number" &&
    Number.isFinite(value.timestampSeconds) &&
    typeof bounds.x === "number" &&
    Number.isFinite(bounds.x) &&
    typeof bounds.y === "number" &&
    Number.isFinite(bounds.y) &&
    typeof bounds.width === "number" &&
    Number.isFinite(bounds.width) &&
    bounds.width > 0 &&
    typeof bounds.height === "number" &&
    Number.isFinite(bounds.height) &&
    bounds.height > 0 &&
    typeof viewport.width === "number" &&
    Number.isFinite(viewport.width) &&
    viewport.width > 0 &&
    typeof viewport.height === "number" &&
    Number.isFinite(viewport.height) &&
    viewport.height > 0
  );
}

function isPageSectionScreenshotRequest(
  value: unknown,
): value is PageSectionScreenshotRequest {
  if (!isRecord(value) || !isRecord(value.bounds) || !isRecord(value.viewport)) {
    return false;
  }
  const bounds = value.bounds;
  const viewport = value.viewport;
  return (
    typeof value.sourceUrl === "string" &&
    normalizePageSourceUrl(value.sourceUrl) === value.sourceUrl &&
    typeof bounds.x === "number" &&
    Number.isFinite(bounds.x) &&
    typeof bounds.y === "number" &&
    Number.isFinite(bounds.y) &&
    typeof bounds.width === "number" &&
    Number.isFinite(bounds.width) &&
    bounds.width > 0 &&
    typeof bounds.height === "number" &&
    Number.isFinite(bounds.height) &&
    bounds.height > 0 &&
    typeof viewport.width === "number" &&
    Number.isFinite(viewport.width) &&
    viewport.width > 0 &&
    typeof viewport.height === "number" &&
    Number.isFinite(viewport.height) &&
    viewport.height > 0
  );
}

function getWatchVideoId(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      (url.hostname !== "www.youtube.com" && url.hostname !== "youtube.com") ||
      url.pathname !== "/watch"
    ) {
      return null;
    }
    return url.searchParams.get("v");
  } catch {
    return null;
  }
}

function parseSenderUrl(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isAuthenticationRequiredError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message ===
      "A valid Supabase session is required to access Django APIs."
  );
}

function captureVisibleTab(windowId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabs.captureVisibleTab(
      windowId,
      { format: "jpeg", quality: 92 },
      (image) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(
            new Error(
              "Chrome denied tab capture. Reopen the extension sidebar on this page and retry.",
            ),
          );
          return;
        }
        if (typeof image !== "string") {
          reject(new Error("Chrome did not return a screenshot image."));
          return;
        }
        resolve(image);
      },
    );
  });
}

async function cropPlayerScreenshot(
  capturedImage: string,
  request: ScreenshotGeometry,
): Promise<string> {
  const imageBlob = await (await fetch(capturedImage)).blob();
  const bitmap = await createImageBitmap(imageBlob);
  try {
    const scaleX = bitmap.width / request.viewport.width;
    const scaleY = bitmap.height / request.viewport.height;
    const left = Math.max(0, Math.floor(request.bounds.x * scaleX));
    const top = Math.max(0, Math.floor(request.bounds.y * scaleY));
    const right = Math.min(
      bitmap.width,
      Math.ceil((request.bounds.x + request.bounds.width) * scaleX),
    );
    const bottom = Math.min(
      bitmap.height,
      Math.ceil((request.bounds.y + request.bounds.height) * scaleY),
    );
    const cropWidth = right - left;
    const cropHeight = bottom - top;
    if (cropWidth < 1 || cropHeight < 1) {
      throw new Error("The selected area is outside the visible tab area.");
    }

    const outputScale = Math.min(1, 1600 / cropWidth);
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(cropWidth * outputScale)),
      Math.max(1, Math.round(cropHeight * outputScale)),
    );
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not prepare the screenshot image.");
    }
    context.drawImage(
      bitmap,
      left,
      top,
      cropWidth,
      cropHeight,
      0,
      0,
      canvas.width,
      canvas.height,
    );

    for (const quality of [0.82, 0.68, 0.54]) {
      const blob = await canvas.convertToBlob({
        type: "image/jpeg",
        quality,
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(
          ...bytes.subarray(offset, offset + 0x8000),
        );
      }
      const dataUrl = `data:image/jpeg;base64,${btoa(binary)}`;
      if (dataUrl.length <= 2_500_000) return dataUrl;
    }
    throw new Error(
      "The screenshot is too large to store safely in a note. Resize the player and retry.",
    );
  } finally {
    bitmap.close();
  }
}

async function capturePlayerForSender(
  sender: chrome.runtime.MessageSender,
  request: ScreenshotCaptureRequest,
): Promise<string> {
  const tabId = sender.tab?.id;
  const windowId = sender.tab?.windowId;
  if (
    sender.frameId !== 0 ||
    tabId === undefined ||
    windowId === undefined ||
    getWatchVideoId(sender.url) !== request.videoId
  ) {
    throw new Error("Screenshot capture is available only on the current YouTube watch page.");
  }

  const beforeCapture = await chrome.tabs.get(tabId);
  if (!beforeCapture.active || beforeCapture.windowId !== windowId) {
    throw new Error("Return to the YouTube video tab before capturing a screenshot.");
  }
  if (getWatchVideoId(beforeCapture.url) !== request.videoId) {
    throw new Error("The active YouTube video changed. Try capturing again.");
  }

  const capturedImage = await captureVisibleTab(windowId);
  const afterCapture = await chrome.tabs.get(tabId);
  if (
    !afterCapture.active ||
    afterCapture.windowId !== windowId ||
    getWatchVideoId(afterCapture.url) !== request.videoId
  ) {
    throw new Error("The active video changed during capture. No screenshot was inserted.");
  }
  return cropPlayerScreenshot(capturedImage, request);
}

async function capturePageSectionForSender(
  sender: chrome.runtime.MessageSender,
  request: PageSectionScreenshotRequest,
): Promise<string> {
  const tabId = sender.tab?.id;
  const windowId = sender.tab?.windowId;
  if (
    sender.frameId !== 0 ||
    tabId === undefined ||
    windowId === undefined ||
    normalizePageSourceUrl(sender.url ?? "") !== request.sourceUrl
  ) {
    throw new Error("Section capture is available only on the current web page.");
  }

  const beforeCapture = await chrome.tabs.get(tabId);
  if (
    !beforeCapture.active ||
    beforeCapture.windowId !== windowId ||
    normalizePageSourceUrl(beforeCapture.url ?? "") !== request.sourceUrl
  ) {
    throw new Error("Return to the selected page before capturing a section.");
  }

  const capturedImage = await captureVisibleTab(windowId);
  const afterCapture = await chrome.tabs.get(tabId);
  if (
    !afterCapture.active ||
    afterCapture.windowId !== windowId ||
    normalizePageSourceUrl(afterCapture.url ?? "") !== request.sourceUrl
  ) {
    throw new Error("The page changed during capture. No screenshot was inserted.");
  }
  return cropPlayerScreenshot(capturedImage, request);
}

async function respondToFolderRequest(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  sendResponse: (response: unknown) => void,
  data?: unknown,
): Promise<void> {
  try {
    const response = await fetchDjangoApiWithAuth(
      djangoApiUrl(`/api/folders/${path}`),
      {
        method,
        headers: {
          "Content-Type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      },
    );
    const responseText = await response.text();
    let responseData: unknown = null;
    if (responseText) {
      try {
        responseData = JSON.parse(responseText);
      } catch {
        sendResponse({
          success: false,
          status: response.ok ? 502 : response.status,
          data: { detail: "The Folders service returned invalid JSON." },
        });
        return;
      }
    }
    sendResponse({
      success: response.ok,
      status: response.status,
      data: responseData,
    });
  } catch (error) {
    console.error("[YouTube Knowledge] Folder request failed:", error);
    sendResponse({
      success: false,
      status: 0,
      data: { detail: "Could not reach the Folders service." },
    });
  }
}

async function respondToProfileRequest(
  method: "GET" | "PATCH",
  data: { username: string } | undefined,
  sendResponse: (response: unknown) => void,
): Promise<void> {
  try {
    const response = await fetchDjangoApiWithAuth(
      djangoApiUrl("/api/users/profile/"),
      {
        method,
        headers: {
          "Content-Type": "application/json",
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      },
    );
    const responseText = await response.text();
    let responseData: unknown = null;
    if (responseText) {
      try {
        responseData = JSON.parse(responseText);
      } catch {
        sendResponse({
          success: false,
          status: response.ok ? 502 : response.status,
          data: { detail: "The Profile service returned invalid JSON." },
        });
        return;
      }
    }
    sendResponse({
      success: response.ok,
      status: response.status,
      data: responseData,
    });
  } catch (error) {
    console.error("[YouTube Knowledge] Profile request failed:", error);
    sendResponse({
      success: false,
      status: 0,
      data: { detail: "Could not reach the Profile service." },
    });
  }
}

async function respondToPlaylistRequest(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  sendResponse: (response: unknown) => void,
  data?: unknown,
): Promise<void> {
  try {
    const response = await fetchDjangoApiWithAuth(
      djangoApiUrl(`/api/playlists/${path}`),
      {
        method,
        headers: { "Content-Type": "application/json" },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      },
    );
    const text = await response.text();
    let responseData: unknown = null;
    if (text) {
      try {
        responseData = JSON.parse(text);
      } catch {
        sendResponse({
          success: false,
          status: response.ok ? 502 : response.status,
          data: { detail: "The Playlists service returned invalid JSON." },
        });
        return;
      }
    }
    sendResponse({ success: response.ok, status: response.status, data: responseData });
  } catch (error) {
    console.error("[YouTube Knowledge] Playlist request failed:", error);
    sendResponse({
      success: false,
      status: 0,
      data: { detail: "Could not reach the Playlists service." },
    });
  }
}

async function respondToTrashRequest(
  path: string,
  method: "GET" | "POST" | "DELETE",
  sendResponse: (response: unknown) => void,
): Promise<void> {
  try {
    const response = await fetchDjangoApiWithAuth(
      djangoApiUrl(`/api/notes/${path}`),
      { method, headers: { "Content-Type": "application/json" } },
    );
    const responseText = await response.text();
    let responseData: unknown = null;
    if (responseText) {
      try {
        responseData = JSON.parse(responseText);
      } catch {
        sendResponse({
          success: false,
          status: response.ok ? 502 : response.status,
          data: { detail: "The Trash service returned invalid JSON." },
        });
        return;
      }
    }
    sendResponse({
      success: response.ok,
      status: response.status,
      data: responseData,
    });
  } catch (error) {
    console.error("[YouTube Notes] Trash request failed:", error);
    sendResponse({
      success: false,
      status: 0,
      data: { detail: "Could not reach the Trash service." },
    });
  }
}

async function respondToVideoRequest(
  path: string,
  sendResponse: (response: unknown) => void,
): Promise<void> {
  try {
    const response = await fetchDjangoApiWithAuth(
      djangoApiUrl(`/api/videos/${path}`),
      { method: "GET" },
    );
    const responseText = await response.text();
    let responseData: unknown = null;
    if (responseText) {
      try {
        responseData = JSON.parse(responseText);
      } catch {
        sendResponse({
          success: false,
          status: response.ok ? 502 : response.status,
          data: { detail: "The Videos service returned invalid JSON." },
        });
        return;
      }
    }
    sendResponse({
      success: response.ok,
      status: response.status,
      data: responseData,
    });
  } catch (error) {
    console.error("[YouTube Knowledge] Video request failed:", error);
    sendResponse({
      success: false,
      status: 0,
      data: { detail: "Could not reach the Videos service." },
    });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (
    dispatchAuthRuntimeMessage(
      backgroundAuth,
      message,
      sender,
      chrome.runtime.id,
      chrome.runtime.getURL("index.html"),
      sendResponse,
    )
  ) {
    return true;
  }

  if (sender.id !== chrome.runtime.id) {
    sendResponse({
      success: false,
      status: 403,
      data: { detail: "This extension request is not allowed." },
    });
    return true;
  }

  if (isRecord(message) && message.type === "OPEN_DASHBOARD") {
    const senderUrl = parseSenderUrl(sender.url);
    const isYouTubeWatch =
      senderUrl !== null &&
      ["youtube.com", "www.youtube.com"].includes(senderUrl.hostname) &&
      senderUrl.pathname === "/watch";
    const isWebPage = senderUrl !== null &&
      normalizePageSourceUrl(senderUrl.toString()) !== null;
    if (
      sender.id !== chrome.runtime.id ||
      !sender.tab ||
      (!isYouTubeWatch && !isWebPage)
    ) {
      sendResponse({ success: false });
      return;
    }

    openDashboardTab(chrome);
    sendResponse({ success: true });
    return;
  }

  if (isRecord(message) && message.type === "PROFILE_API_REQUEST") {
    if (
      !isTrustedProfileRequestSender(
        sender,
        chrome.runtime.id,
        chrome.runtime.getURL("index.html"),
        message.method,
      )
    ) {
      sendResponse({
        success: false,
        status: 403,
        data: { detail: "This profile request is not allowed." },
      });
      return true;
    }
    if (message.method === "GET") {
      void respondToProfileRequest("GET", undefined, sendResponse);
      return true;
    }
    if (
      message.method === "PATCH" &&
      isRecord(message.data) &&
      typeof message.data.username === "string"
    ) {
      void respondToProfileRequest(
        "PATCH",
        { username: message.data.username },
        sendResponse,
      );
      return true;
    }
    sendResponse({
      success: false,
      status: 400,
      data: { detail: "The profile request is invalid." },
    });
    return true;
  }

  if (
    message?.type === "GET_SIDEBAR_POSITION" ||
    message?.type === "SAVE_SIDEBAR_POSITION"
  ) {
    const senderUrl = parseSenderUrl(sender.url);
    if (
      sender.id !== chrome.runtime.id ||
      !sender.tab ||
      !senderUrl ||
      !["youtube.com", "www.youtube.com"].includes(senderUrl.hostname) ||
      senderUrl.pathname !== "/watch"
    ) {
      sendResponse({ success: false, error: "Request is not allowed." });
      return true;
    }
    if (message.type === "GET_SIDEBAR_POSITION") {
      chrome.storage.local.get(
        "youtubeKnowledgeSidebarPosition",
        (result) => {
          const error = chrome.runtime.lastError;
          if (error) {
            sendResponse({ success: false, error: "Could not read sidebar settings." });
            return;
          }
          sendResponse({
            success: true,
            position: result.youtubeKnowledgeSidebarPosition,
          });
        },
      );
      return true;
    }
    const position = message.position;
    if (
      !position ||
      typeof position !== "object" ||
      typeof position.x !== "number" ||
      !Number.isFinite(position.x) ||
      typeof position.y !== "number" ||
      !Number.isFinite(position.y)
    ) {
      sendResponse({ success: false, error: "Sidebar position is invalid." });
      return;
    }
    chrome.storage.local.set(
      { youtubeKnowledgeSidebarPosition: { x: position.x, y: position.y } },
      () => {
        const error = chrome.runtime.lastError;
        sendResponse(
          error
            ? { success: false, error: "Could not save sidebar settings." }
            : { success: true },
        );
      },
    );
    return true;
  }

  if (message.type === "CAPTURE_VIDEO_SCREENSHOT") {
    if (!isScreenshotCaptureRequest(message)) {
      sendResponse({
        success: false,
        error: "Screenshot capture details are invalid.",
      });
      return;
    }
    void capturePlayerForSender(sender, message)
      .then((image) => sendResponse({ success: true, image }))
      .catch((error: unknown) => {
        console.error("[YouTube Knowledge] Video screenshot capture failed:", error);
        sendResponse({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : "Could not capture the video frame.",
        });
      });
    return true;
  }

  if (message.type === "CAPTURE_PAGE_SECTION") {
    if (!isPageSectionScreenshotRequest(message)) {
      sendResponse({
        success: false,
        error: "Section capture details are invalid.",
      });
      return;
    }
    void capturePageSectionForSender(sender, message)
      .then((image) => sendResponse({ success: true, image }))
      .catch((error: unknown) => {
        console.error("[YouTube Notes] Page section screenshot failed:", error);
        sendResponse({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : "Could not capture the selected section.",
        });
      });
    return true;
  }

  if (message.type === "SEARCH_FOLDERS") {
    if (typeof message.query !== "string") {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "A folder search query is required." },
      });
      return;
    }
    const query = encodeURIComponent(message.query.trim());
    void respondToFolderRequest(
      `search/?q=${query}`,
      "GET",
      sendResponse,
    );
    return true;
  }

  if (message.type === "LIST_VIDEOS") {
    const query = new URLSearchParams();
    const videoListParameters = [
      ["page", message.page],
      ["page_size", message.pageSize],
      ["q", message.query],
      ["transcript", message.transcriptFilter],
      ["playlist_filter", message.playlistFilter],
      ["playlist_id", message.playlistId],
      ["sort", message.sort],
    ] as const;
    for (const [name, value] of videoListParameters) {
      if (typeof value === "string" && value) {
        query.set(name, value);
      } else if (
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value > 0
      ) {
        query.set(name, String(value));
      }
    }
    const queryString = query.toString();
    void respondToVideoRequest(
      queryString ? `?${queryString}` : "",
      sendResponse,
    );
    return true;
  }

  if (
    message.type === "GET_VIDEO_DETAILS" ||
    message.type === "GET_VIDEO_TRANSCRIPT"
  ) {
    const videoId =
      typeof message.videoId === "string" ? message.videoId.trim() : "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "A valid YouTube video ID is required." },
      });
      return;
    }
    const path =
      message.type === "GET_VIDEO_DETAILS"
        ? `${encodeURIComponent(videoId)}/details/`
        : `${encodeURIComponent(videoId)}/transcript/`;
    void respondToVideoRequest(path, sendResponse);
    return true;
  }

  if (message.type === "LIST_FOLDERS") {
    let path = "";
    if (Object.prototype.hasOwnProperty.call(message, "parent")) {
      if (message.parent === null) {
        path = "?parent=null";
      } else if (
        typeof message.parent === "number" &&
        Number.isSafeInteger(message.parent) &&
        message.parent > 0
      ) {
        path = `?parent=${encodeURIComponent(String(message.parent))}`;
      } else {
        sendResponse({
          success: false,
          status: 400,
          data: { detail: "Use null or a valid parent folder ID." },
        });
        return;
      }
    }
    void respondToFolderRequest(path, "GET", sendResponse);
    return true;
  }

  if (message.type === "PERMANENTLY_DELETE_TRASH") {
    const entity = message.entity;
    const itemId = message.itemId;
    if (
      (entity !== "note" && entity !== "folder" && entity !== "playlist") ||
      typeof itemId !== "number" ||
      !Number.isSafeInteger(itemId) ||
      itemId < 1
    ) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "A valid Trash item is required." },
      });
      return;
    }
    void respondToTrashRequest(
      `trash/${entity}/${encodeURIComponent(String(itemId))}/permanent/`,
      "DELETE",
      sendResponse,
    );
    return true;
  }

  if (message.type === "CREATE_FOLDER") {
    if (
      typeof message.data !== "object" ||
      message.data === null ||
      Array.isArray(message.data)
    ) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "Folder details are required." },
      });
      return;
    }
    void respondToFolderRequest("", "POST", sendResponse, message.data);
    return true;
  }

  if (
    message.type === "GET_FOLDER" ||
    message.type === "GET_FOLDER_NOTES" ||
    message.type === "UPDATE_FOLDER" ||
    message.type === "DELETE_FOLDER"
  ) {
    const folderId = message.folderId;
    if (
      typeof folderId !== "number" ||
      !Number.isSafeInteger(folderId) ||
      folderId < 1
    ) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "A valid folder ID is required." },
      });
      return;
    }
    const folderPath = `${encodeURIComponent(String(folderId))}/`;
    const path =
      message.type === "GET_FOLDER_NOTES"
        ? `${folderPath}notes/`
        : folderPath;
    if (message.type === "UPDATE_FOLDER") {
      if (
        typeof message.data !== "object" ||
        message.data === null ||
        Array.isArray(message.data)
      ) {
        sendResponse({
          success: false,
          status: 400,
          data: { detail: "Folder update details are required." },
        });
        return;
      }
      void respondToFolderRequest(
        path,
        "PATCH",
        sendResponse,
        message.data,
      );
      return true;
    }
    void respondToFolderRequest(
      path,
      message.type === "DELETE_FOLDER" ? "DELETE" : "GET",
      sendResponse,
    );
    return true;
  }

  if (message.type === "IMPORT_YOUTUBE_PLAYLIST") {
    const data = message.data;
    const videos = isRecord(data) ? data.videos : null;
    if (
      !isRecord(data) ||
      typeof data.youtube_playlist_id !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(data.youtube_playlist_id) ||
      typeof data.title !== "string" ||
      !Array.isArray(videos) ||
      videos.length > 500
    ) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "Valid YouTube playlist details are required." },
      });
      return;
    }
    const playlistId = data.youtube_playlist_id;
    const playlistPayload = {
      kind: "YOUTUBE",
      title: data.title.slice(0, 255) || "Untitled YouTube playlist",
      channel_name:
        typeof data.channel_name === "string" ? data.channel_name.slice(0, 255) : "",
      youtube_playlist_id: playlistId,
      thumbnail_url:
        typeof data.thumbnail_url === "string" ? data.thumbnail_url.slice(0, 500) : "",
      playlist_url: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
    };
    void respondToPlaylistRequest("", "POST", (response) => {
      if (!isRecord(response) || response.success !== true || !isRecord(response.data)) {
        sendResponse(response);
        return;
      }
      const createdPlaylistId = response.data.id;
      if (
        typeof createdPlaylistId !== "number" ||
        !Number.isSafeInteger(createdPlaylistId) ||
        createdPlaylistId < 1 ||
        videos.length === 0
      ) {
        sendResponse(response);
        return;
      }
      void respondToPlaylistRequest(
        `${encodeURIComponent(String(createdPlaylistId))}/videos/`,
        "POST",
        sendResponse,
        {
          videos,
          is_youtube_playlist_import: true,
          total_video_count:
            typeof data.total_video_count === "number" &&
            Number.isSafeInteger(data.total_video_count) &&
            data.total_video_count >= videos.length
              ? data.total_video_count
              : videos.length,
        },
      );
    }, playlistPayload);
    return true;
  }

  if (
    message.type === "LIST_PLAYLISTS" ||
    message.type === "CREATE_PLAYLIST"
  ) {
    if (
      message.type === "CREATE_PLAYLIST" &&
      (typeof message.data !== "object" ||
        message.data === null ||
        Array.isArray(message.data))
    ) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "Playlist details are required." },
      });
      return;
    }
    const query = new URLSearchParams();
    for (const [name, value] of [
      ["page", message.page],
      ["page_size", message.pageSize],
      ["q", message.query],
      ["kind", message.kind],
      ["sort", message.sort],
    ] as const) {
      if (
        (typeof value === "string" && value !== "") ||
        (typeof value === "number" &&
          Number.isSafeInteger(value) &&
          value > 0)
      ) {
        query.set(name, String(value));
      }
    }
    const queryString = query.toString();
    void respondToPlaylistRequest(
      message.type === "LIST_PLAYLISTS" && queryString
        ? `?${queryString}`
        : "",
      message.type === "CREATE_PLAYLIST" ? "POST" : "GET",
      sendResponse,
      message.type === "CREATE_PLAYLIST" ? message.data : undefined,
    );
    return true;
  }

  if (
    message.type === "GET_PLAYLIST" ||
    message.type === "UPDATE_PLAYLIST" ||
    message.type === "DELETE_PLAYLIST" ||
    message.type === "ADD_PLAYLIST_VIDEO" ||
    message.type === "REMOVE_PLAYLIST_VIDEO"
  ) {
    const playlistId = message.playlistId;
    if (
      typeof playlistId !== "number" ||
      !Number.isSafeInteger(playlistId) ||
      playlistId < 1
    ) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "A valid playlist ID is required." },
      });
      return;
    }
    const idPath = `${encodeURIComponent(String(playlistId))}/`;
    if (
      message.type === "UPDATE_PLAYLIST" ||
      message.type === "ADD_PLAYLIST_VIDEO"
    ) {
      if (
        typeof message.data !== "object" ||
        message.data === null ||
        Array.isArray(message.data)
      ) {
        sendResponse({
          success: false,
          status: 400,
          data: { detail: "Playlist details are required." },
        });
        return;
      }
    }
    if (message.type === "REMOVE_PLAYLIST_VIDEO") {
      if (
        typeof message.youtubeId !== "string" ||
        !/^[A-Za-z0-9_-]{11}$/.test(message.youtubeId)
      ) {
        sendResponse({
          success: false,
          status: 400,
          data: { detail: "A valid YouTube video ID is required." },
        });
        return;
      }
      void respondToPlaylistRequest(
        `${idPath}videos/${encodeURIComponent(message.youtubeId)}/`,
        "DELETE",
        sendResponse,
      );
      return true;
    }
    if (message.type === "ADD_PLAYLIST_VIDEO") {
      void respondToPlaylistRequest(
        `${idPath}videos/`,
        "POST",
        sendResponse,
        message.data,
      );
      return true;
    }
    const method =
      message.type === "UPDATE_PLAYLIST"
        ? "PATCH"
        : message.type === "DELETE_PLAYLIST"
          ? "DELETE"
          : "GET";
    void respondToPlaylistRequest(
      idPath,
      method,
      sendResponse,
      message.type === "UPDATE_PLAYLIST" ? message.data : undefined,
    );
    return true;
  }

  if (message.type === "LIST_TRASH") {
    void respondToTrashRequest("trash/", "GET", sendResponse);
    return true;
  }

  if (message.type === "RESTORE_TRASH") {
    const entity = message.entity;
    const itemId = message.itemId;
    if (
      (entity !== "note" && entity !== "folder" && entity !== "playlist") ||
      typeof itemId !== "number" ||
      !Number.isSafeInteger(itemId) ||
      itemId < 1
    ) {
      sendResponse({
        success: false,
        status: 400,
        data: { detail: "A valid Trash item is required." },
      });
      return;
    }
    void respondToTrashRequest(
      `trash/${entity}/${encodeURIComponent(String(itemId))}/restore/`,
      "POST",
      sendResponse,
    );
    return true;
  }


  /*
   * --------------------------------------------------
   * LIST NOTES
   * --------------------------------------------------
   */
  if (message.type === "GET_NOTES") {
    fetchDjangoApiWithAuth(djangoApiUrl("/api/notes/"), {
      method: "GET",
      headers: {
      },
    })
      .then(async (response) => {
        const responseText = await response.text();
        let data: unknown;

        try {
          data = responseText ? JSON.parse(responseText) : null;
        } catch {
          throw new Error("The notes API returned invalid JSON.");
        }

        if (!response.ok) {
          const detail =
            typeof data === "object" &&
            data !== null &&
            "detail" in data &&
            typeof data.detail === "string"
              ? data.detail
              : `API request failed: ${response.status} ${response.statusText}`;
          throw new Error(detail);
        }

        sendResponse({
          success: true,
          data,
        });
      })
      .catch((error) => {
        console.error("[YouTube Knowledge] Load notes error:", error);
        sendResponse({
          success: false,
          status: isAuthenticationRequiredError(error) ? 401 : 0,
          authRequired: isAuthenticationRequiredError(error),
          error:
            error instanceof Error ? error.message : "Failed to load notes.",
        });
      });

    return true;
  }

  /*
   * --------------------------------------------------
   * GET VIDEO CONTEXT
   * --------------------------------------------------
   */
  if (message.type === "GET_VIDEO_CONTEXT") {
    const videoId =
      typeof message.videoId === "string" ? message.videoId.trim() : "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      sendResponse({
        success: false,
        status: 400,
        error: "A valid YouTube video ID is required.",
      });

      return;
    }

    fetchDjangoApiWithAuth(djangoApiUrl(`/api/videos/${videoId}/`), {
      method: "GET",
      headers: {
      },
    })
      .then(async (response) => {
        if (!response.ok) {
          sendResponse({
            success: false,
            status: response.status,
            error: `API request failed: ${response.status} ${response.statusText}`,
          });
          return;
        }

        const data = await response.json();

        sendResponse({
          success: true,
          data,
        });
      })
      .catch((error) => {
        console.error("[YouTube Knowledge] Background API error:", error);

        sendResponse({
          success: false,
          status: isAuthenticationRequiredError(error) ? 401 : 0,
          authRequired: isAuthenticationRequiredError(error),
          error: error instanceof Error ? error.message : "Unknown error",
        });
      });

    return true;
  }

  /*
   * --------------------------------------------------
   * FETCH TRANSCRIPT
   * --------------------------------------------------
   */
  if (message.type === "FETCH_TRANSCRIPT") {
    const videoId =
      typeof message.videoId === "string" ? message.videoId.trim() : "";

    if (!videoId) {
      sendResponse({
        success: false,
        error: "Video ID is missing.",
      });

      return;
    }

    fetchDjangoApiWithAuth(
      djangoApiUrl(`/api/videos/${encodeURIComponent(videoId)}/transcript/`),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    )
      .then(async (response) => {
        const responseText = await response.text();
        let data: unknown;

        try {
          data = responseText ? JSON.parse(responseText) : null;
        } catch {
          data = {
            error: responseText || response.statusText,
          };
        }

        sendResponse({
          success: response.ok,
          status: response.status,
          data,
          ...(!response.ok && {
            error:
              typeof data === "object" &&
              data !== null &&
              "error" in data &&
              typeof data.error === "string"
                ? data.error
                : `API request failed: ${response.status} ${response.statusText}`,
          }),
        });
      })
      .catch((error) => {
        console.error("[YouTube Knowledge] Fetch transcript error:", error);

        sendResponse({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : "Failed to fetch transcript.",
        });
      });

    return true;
  }

  /*
   * --------------------------------------------------
   * CREATE NOTE
   * --------------------------------------------------
   */
  if (message.type === "CREATE_STANDALONE_NOTE") {
    const note = message.data;

    if (!note || typeof note !== "object") {
      sendResponse({
        success: false,
        error: "Note data is missing.",
      });

      return;
    }

    if (typeof note.title !== "string" || !note.title.trim()) {
      sendResponse({
        success: false,
        error: "Note title is required.",
      });

      return;
    }

    if (!note.document || typeof note.document !== "object") {
      sendResponse({
        success: false,
        error: "Note document is required.",
      });

      return;
    }

    fetchDjangoApiWithAuth(djangoApiUrl("/api/notes/"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: note.title.trim(),
        content: typeof note.content === "string" ? note.content : "",
        document: note.document,
        source_url: typeof note.source_url === "string" ? note.source_url : "",
        source_title: typeof note.source_title === "string" ? note.source_title : "",
        note_type: "STANDALONE",
        video: null,
        folder: note.folder ?? null,
        timestamp_seconds: null,
      }),
    })
      .then(async (response) => {
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data?.detail || data?.error || JSON.stringify(data));
        }

        sendResponse({
          success: true,
          data,
        });
      })
      .catch((error) => {
        console.error("[YouTube Knowledge] Create standalone note error:", error);

        sendResponse({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : "Failed to create standalone note.",
        });
      });

    return true;
  }

  if (message.type === "CREATE_NOTE") {
    const note = message.data;

    if (!note) {
      sendResponse({
        success: false,
        error: "Note data is missing.",
      });

      return;
    }

    if (!note.title?.trim()) {
      sendResponse({
        success: false,
        error: "Note title is required.",
      });

      return;
    }

    if (!note.document) {
      sendResponse({
        success: false,
        error: "Note document is required.",
      });

      return;
    }

    if (!note.youtube_id) {
      sendResponse({
        success: false,
        error: "YouTube video ID is required.",
      });

      return;
    }

    fetchDjangoApiWithAuth(djangoApiUrl("/api/notes/video/"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        youtube_id: note.youtube_id,
        title: note.title,

        content: note.content || "",

        document: note.document,

        note_type: note.note_type || "VIDEO",

        folder: note.folder ?? null,

        timestamp_seconds: note.timestamp_seconds ?? null,
        ...(typeof note.youtube_playlist_id === "string"
          ? {
              youtube_playlist_id: note.youtube_playlist_id,
              youtube_playlist_title:
                typeof note.youtube_playlist_title === "string"
                  ? note.youtube_playlist_title
                  : "",
              youtube_playlist_thumbnail_url:
                typeof note.youtube_playlist_thumbnail_url === "string"
                  ? note.youtube_playlist_thumbnail_url
                  : "",
              youtube_playlist_channel_name:
                typeof note.youtube_playlist_channel_name === "string"
                  ? note.youtube_playlist_channel_name
                  : "",
              youtube_playlist_videos: Array.isArray(note.youtube_playlist_videos)
                ? note.youtube_playlist_videos
                : [],
              youtube_playlist_total_video_count:
                typeof note.youtube_playlist_total_video_count === "number" &&
                Number.isSafeInteger(note.youtube_playlist_total_video_count)
                  ? note.youtube_playlist_total_video_count
                  : undefined,
              youtube_playlist_current_position:
                typeof note.youtube_playlist_current_position === "number" &&
                Number.isSafeInteger(note.youtube_playlist_current_position)
                  ? note.youtube_playlist_current_position
                  : undefined,
            }
          : {}),
      }),
    })
      .then(async (response) => {
        const data = await response.json();

        if (!response.ok) {
          throw new Error(data?.detail || data?.error || JSON.stringify(data));
        }

        sendResponse({
          success: true,
          data,
        });
      })
      .catch((error) => {
        console.error("[YouTube Knowledge] Create note error:", error);

        sendResponse({
          success: false,
          error:
            error instanceof Error ? error.message : "Failed to create note.",
        });
      });

    return true;
  }

  /*
   * --------------------------------------------------
   * UPDATE NOTE
   * --------------------------------------------------
   */
  if (message.type === "UPDATE_NOTE") {
    const noteId = message.noteId;

    const note = message.data;

    if (
      typeof noteId !== "number" ||
      !Number.isSafeInteger(noteId) ||
      noteId < 1
    ) {
      sendResponse({
        success: false,
        error: "Note ID is missing.",
      });

      return;
    }

    if (!note) {
      sendResponse({
        success: false,
        error: "Note data is missing.",
      });

      return;
    }

    fetchDjangoApiWithAuth(djangoApiUrl(`/api/notes/${noteId}/`), {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(note),
    })
      .then(async (response) => {
        if (!response.ok) {
          const responseText = await response.text();
          let data: unknown = null;
          try {
            data = responseText ? JSON.parse(responseText) : null;
          } catch {
            data = null;
          }
          const detail =
            typeof data === "object" &&
            data !== null &&
            "detail" in data &&
            typeof data.detail === "string"
              ? data.detail
              : "";
          throw new Error(
            response.status === 413
              ? "This note is too large. Reduce image size or remove large block content. The document limit is 20 MB."
              : detail
                ? `Could not save note: ${detail}`
                : response.status === 400
                  ? "Could not save note: the note document contains an invalid or unsupported value."
                  : `Could not save note (${response.status}).`,
          );
        }
        const data = await response.json();

        sendResponse({
          success: true,
          data,
        });
      })
      .catch((error) => {
        console.error("[YouTube Knowledge] Update note error:", error);

        sendResponse({
          success: false,
          error:
            error instanceof Error ? error.message : "Failed to update note.",
        });
      });

    return true;
  }

  /*
   * --------------------------------------------------
   * DELETE NOTE
   * --------------------------------------------------
   */
  if (message.type === "DELETE_NOTE") {
    const noteId = message.noteId;

    if (
      typeof noteId !== "number" ||
      !Number.isSafeInteger(noteId) ||
      noteId < 1
    ) {
      sendResponse({
        success: false,
        error: "Note ID is missing.",
      });

      return;
    }

    fetchDjangoApiWithAuth(djangoApiUrl(`/api/notes/${noteId}/`), {
      method: "DELETE",
      headers: {
      },
    })
      .then(async (response) => {
        if (!response.ok) {
          const responseText = await response.text();
          let errorMessage = responseText;

          try {
            const data = JSON.parse(responseText);
            errorMessage = data?.detail || data?.error || responseText;
          } catch {
            // Keep the response text when the server did not return JSON.
          }

          throw new Error(
            errorMessage ||
              `API request failed: ${response.status} ${response.statusText}`,
          );
        }

        sendResponse({
          success: true,
        });
      })
      .catch((error) => {
        console.error("[YouTube Knowledge] Delete note error:", error);

        sendResponse({
          success: false,
          error:
            error instanceof Error ? error.message : "Failed to delete note.",
        });
      });

    return true;
  }

  sendResponse({
    success: false,
    status: 400,
    data: { detail: "The extension message type is invalid." },
  });
});
