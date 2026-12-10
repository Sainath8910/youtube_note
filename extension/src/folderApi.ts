import { normalizeNote, type DashboardNote } from "./dashboardApi";
import { sendDashboardApiMessage } from "./dashboardTransport";

export interface DashboardFolder {
  id: number;
  name: string;
  description: string;
  parent: number | null;
  created_at: string;
  updated_at: string;
  breadcrumbs?: DashboardFolderBreadcrumb[];
}

export interface DashboardFolderBreadcrumb {
  id: number;
  name: string;
}

export interface DashboardFolderSearchResult {
  id: number;
  name: string;
  path: DashboardFolderBreadcrumb[];
}

export interface DashboardTrashItem {
  entity: "note" | "folder" | "playlist";
  id: number;
  title: string;
  note_type?: "VIDEO" | "STANDALONE";
  video_title?: string;
  deleted_at: string;
  expires_at: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFolder(value: unknown): value is DashboardFolder {
  return (
    isObject(value) &&
    typeof value.id === "number" &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    typeof value.name === "string" &&
    typeof value.description === "string" &&
    (value.parent === null ||
      (typeof value.parent === "number" &&
        Number.isSafeInteger(value.parent) &&
        value.parent > 0)) &&
    typeof value.created_at === "string" &&
    Number.isFinite(Date.parse(value.created_at)) &&
    typeof value.updated_at === "string" &&
    Number.isFinite(Date.parse(value.updated_at))
  );
}

function isFolderBreadcrumb(
  value: unknown,
): value is DashboardFolderBreadcrumb {
  return (
    isObject(value) &&
    typeof value.id === "number" &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    typeof value.name === "string"
  );
}

function isFolderDetail(value: unknown): value is DashboardFolder {
  return (
    isFolder(value) &&
    Array.isArray(value.breadcrumbs) &&
    value.breadcrumbs.every(isFolderBreadcrumb) &&
    value.breadcrumbs.length > 0 &&
    value.breadcrumbs[value.breadcrumbs.length - 1].id === value.id
  );
}

function isFolderSearchResult(
  value: unknown,
): value is DashboardFolderSearchResult {
  return (
    isObject(value) &&
    typeof value.id === "number" &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    typeof value.name === "string" &&
    Array.isArray(value.path) &&
    value.path.length > 0 &&
    value.path.every(isFolderBreadcrumb) &&
    value.path[value.path.length - 1].id === value.id &&
    value.path[value.path.length - 1].name === value.name
  );
}

function apiErrorMessage(value: unknown): string | null {
  if (!isObject(value)) return null;
  if (typeof value.detail === "string") return value.detail;

  for (const field of Object.values(value)) {
    if (typeof field === "string") return field;
    if (Array.isArray(field) && typeof field[0] === "string") {
      return field[0];
    }
  }
  return null;
}

async function sendFolderCommand(
  message: Record<string, unknown>,
): Promise<unknown> {
  const response = await sendDashboardApiMessage(message);
  if (!isObject(response) || typeof response.success !== "boolean") {
    throw new Error("The folders service returned an invalid response.");
  }
  if (!response.success) {
    throw new Error(
      apiErrorMessage(response.data) ??
        (typeof response.error === "string"
          ? response.error
          : "Could not complete the folder request."),
    );
  }
  return response.data;
}

export async function searchDashboardFolders(
  query: string,
): Promise<DashboardFolderSearchResult[]> {
  const data = await sendFolderCommand({
    type: "SEARCH_FOLDERS",
    query,
  });
  if (
    !isObject(data) ||
    !Array.isArray(data.results) ||
    !data.results.every(isFolderSearchResult)
  ) {
    throw new Error("The folders API returned invalid search results.");
  }
  return data.results;
}

export async function listDashboardFolders(
  parentId?: number | null,
): Promise<DashboardFolder[]> {
  const data = await sendFolderCommand({
    type: "LIST_FOLDERS",
    ...(parentId === undefined ? {} : { parent: parentId }),
  });
  if (!Array.isArray(data) || !data.every(isFolder)) {
    throw new Error("The folders API returned an invalid folder list.");
  }
  return data;
}

export async function createDashboardFolder(data: {
  name: string;
  description: string;
  parent: number | null;
}): Promise<DashboardFolder> {
  const folder = await sendFolderCommand({
    type: "CREATE_FOLDER",
    data: {
      name: data.name,
      description: data.description,
      parent: data.parent,
    },
  });
  if (!isFolder(folder)) {
    throw new Error("The folders API returned invalid folder data.");
  }
  return folder;
}

export async function getDashboardFolder(
  folderId: number,
): Promise<DashboardFolder> {
  const folder = await sendFolderCommand({
    type: "GET_FOLDER",
    folderId,
  });
  if (!isFolderDetail(folder)) {
    throw new Error("The folders API returned invalid folder data.");
  }
  return folder;
}

export async function getDashboardFolderNotes(
  folderId: number,
): Promise<DashboardNote[]> {
  const data = await sendFolderCommand({
    type: "GET_FOLDER_NOTES",
    folderId,
  });
  if (!Array.isArray(data)) {
    throw new Error("The folders API returned an invalid notes list.");
  }
  return data.map((note, index) => normalizeNote(note, index));
}

export async function updateDashboardFolder(
  folderId: number,
  data: {
    name: string;
    description: string;
    parent: number | null;
  },
): Promise<DashboardFolder> {
  const folder = await sendFolderCommand({
    type: "UPDATE_FOLDER",
    folderId,
    data,
  });
  if (!isFolderDetail(folder)) {
    throw new Error("The folders API returned invalid folder data.");
  }
  return folder;
}

export async function deleteDashboardFolder(folderId: number): Promise<void> {
  const result = await sendFolderCommand({
    type: "DELETE_FOLDER",
    folderId,
  });
  if (result !== null) {
    throw new Error("The folders API returned an invalid delete response.");
  }
}

function isTrashItem(value: unknown): value is DashboardTrashItem {
  return (
    isObject(value) &&
    (value.entity === "note" || value.entity === "folder" || value.entity === "playlist") &&
    typeof value.id === "number" &&
    Number.isSafeInteger(value.id) &&
    value.id > 0 &&
    typeof value.title === "string" &&
    typeof value.deleted_at === "string" &&
    Number.isFinite(Date.parse(value.deleted_at)) &&
    typeof value.expires_at === "string" &&
    Number.isFinite(Date.parse(value.expires_at)) &&
    (value.entity !== "note" ||
      (value.note_type === "VIDEO" || value.note_type === "STANDALONE"))
  );
}

export async function listDashboardTrash(): Promise<DashboardTrashItem[]> {
  const data = await sendFolderCommand({ type: "LIST_TRASH" });
  if (
    !isObject(data) ||
    !Array.isArray(data.items) ||
    !data.items.every(isTrashItem)
  ) {
    throw new Error("The Trash API returned invalid items.");
  }
  return data.items;
}

export async function restoreDashboardTrash(
  entity: DashboardTrashItem["entity"],
  itemId: number,
): Promise<void> {
  const result = await sendFolderCommand({
    type: "RESTORE_TRASH",
    entity,
    itemId,
  });
  if (!isObject(result) || result.status !== "restored") {
    throw new Error("The Trash API returned an invalid restore response.");
  }
}

export async function permanentlyDeleteDashboardTrash(
  entity: DashboardTrashItem["entity"],
  itemId: number,
): Promise<void> {
  const result = await sendFolderCommand({
    type: "PERMANENTLY_DELETE_TRASH",
    entity,
    itemId,
  });
  if (!isObject(result) || result.status !== "deleted") {
    throw new Error("The Trash API returned an invalid delete response.");
  }
}
