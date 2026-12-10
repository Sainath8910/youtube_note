import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  Grid2X2,
  List,
  Pin,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { updateDashboardNoteFolder, type DashboardNote } from "./dashboardApi";
import {
  createDashboardFolder,
  deleteDashboardFolder,
  getDashboardFolder,
  getDashboardFolderNotes,
  listDashboardFolders,
  searchDashboardFolders,
  updateDashboardFolder,
  type DashboardFolder,
  type DashboardFolderSearchResult,
} from "./folderApi";
import { updateDashboardNotePin } from "./dashboardApi";

type LoadState<T> =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: T };

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function formatFolderDate(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(date)
    : "date unavailable";
}

function FolderCreateForm({
  parentId,
  onCreated,
  onCancel,
}: {
  parentId: number | null;
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await createDashboardFolder({
        name: name.trim(),
        description: description.trim(),
        parent: parentId,
      });
      onCreated();
    } catch (reason) {
      setError(errorMessage(reason, "Could not create this folder."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="folder-create-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="folder-name">Name</label>
      <input
        id="folder-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={255}
        required
        autoFocus
      />
      <label htmlFor="folder-description">Description (optional)</label>
      <textarea
        id="folder-description"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        rows={3}
      />
      {error && <p className="folder-operation-error" role="alert">{error}</p>}
      <div className="folder-form-actions">
        <button
          className="workspace-secondary-button"
          type="button"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </button>
        <button
          className="workspace-save-button"
          type="submit"
          disabled={saving || !name.trim()}
        >
          {saving ? "Creating…" : "Create folder"}
        </button>
      </div>
    </form>
  );
}

function FolderEditForm({
  folder,
  onSaved,
  onCancel,
}: {
  folder: DashboardFolder;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(folder.name);
  const [description, setDescription] = useState(folder.description);
  const [parentId, setParentId] = useState<number | null>(folder.parent);
  const [folders, setFolders] = useState<DashboardFolder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    listDashboardFolders()
      .then((loadedFolders) => {
        if (!active) return;
        const excludedIds = new Set([folder.id]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const candidate of loadedFolders) {
            if (
              candidate.parent !== null &&
              excludedIds.has(candidate.parent) &&
              !excludedIds.has(candidate.id)
            ) {
              excludedIds.add(candidate.id);
              changed = true;
            }
          }
        }
        setFolders(
          loadedFolders.filter((candidate) => !excludedIds.has(candidate.id)),
        );
      })
      .catch((error: unknown) => {
        if (!active) return;
        setLoadError(errorMessage(error, "Could not load folder destinations."));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [folder.id, retry]);

  const folderPath = (destination: DashboardFolder) => {
    const foldersById = new Map(
      folders.map((candidate) => [candidate.id, candidate] as const),
    );
    const path = [destination.name];
    const visited = new Set([destination.id]);
    let current = destination;
    while (current.parent !== null) {
      if (visited.has(current.parent)) break;
      visited.add(current.parent);
      const parent = foldersById.get(current.parent);
      if (!parent) break;
      path.unshift(parent.name);
      current = parent;
    }
    return path.join(" / ");
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || isLoading || loadError || !name.trim()) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      await updateDashboardFolder(folder.id, {
        name: name.trim(),
        description,
        parent: parentId,
      });
      onSaved();
    } catch (error) {
      setSaveError(errorMessage(error, "Could not update this folder."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form className="folder-create-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="edit-folder-name">Folder name</label>
      <input
        id="edit-folder-name"
        value={name}
        maxLength={255}
        onChange={(event) => {
          setName(event.target.value);
          setSaveError(null);
        }}
        required
        autoFocus
      />
      <label htmlFor="edit-folder-description">Description</label>
      <textarea
        id="edit-folder-description"
        value={description}
        onChange={(event) => {
          setDescription(event.target.value);
          setSaveError(null);
        }}
        rows={3}
      />
      <label htmlFor="edit-folder-parent">Location</label>
      <select
        id="edit-folder-parent"
        value={parentId ?? ""}
        onChange={(event) => {
          setParentId(event.target.value ? Number(event.target.value) : null);
          setSaveError(null);
        }}
        disabled={isLoading || Boolean(loadError) || isSaving}
      >
        <option value="">Root</option>
        {folders.map((destination) => (
          <option key={destination.id} value={destination.id}>
            {folderPath(destination)}
          </option>
        ))}
      </select>
      {loadError && (
        <p className="folder-operation-error" role="alert">
          {loadError}{" "}
          <button
            className="inline-action"
            type="button"
            onClick={() => {
              setIsLoading(true);
              setLoadError(null);
              setRetry((value) => value + 1);
            }}
          >
            Try again
          </button>
        </p>
      )}
      {saveError && (
        <p className="folder-operation-error" role="alert">{saveError}</p>
      )}
      <div className="folder-form-actions">
        <button
          className="workspace-secondary-button"
          type="button"
          onClick={onCancel}
          disabled={isSaving}
        >
          Cancel
        </button>
        <button
          className="workspace-save-button"
          type="submit"
          disabled={isSaving || isLoading || Boolean(loadError) || !name.trim()}
        >
          {isSaving ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

export function FoldersPage({
  notesState,
  onRetryNotes,
  onOpenNote,
}: {
  notesState: LoadState<DashboardNote[]>;
  onRetryNotes: () => void;
  onOpenNote: (noteId: number) => void;
}) {
  const [state, setState] = useState<LoadState<DashboardFolder[]>>({
    status: "loading",
  });
  const [retry, setRetry] = useState(0);
  const [creating, setCreating] = useState(false);
  const [sortBy, setSortBy] = useState<"updated" | "name" | "created">("updated");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [folderCounts, setFolderCounts] = useState<Record<number, { subfolders?: number; notes?: number; error?: string }>>({});

  useEffect(() => {
    let active = true;
    listDashboardFolders(null)
      .then((folders) => {
        if (!active) return;
        setState({ status: "ready", data: folders });
        void Promise.all(
          folders.map(async (folder) => {
            try {
              const [children, notes] = await Promise.all([
                listDashboardFolders(folder.id),
                getDashboardFolderNotes(folder.id),
              ]);
              return [folder.id, { subfolders: children.length, notes: notes.length }] as const;
            } catch (error) {
              return [folder.id, { error: errorMessage(error, "Could not load folder counts.") }] as const;
            }
          }),
        ).then((counts) => {
          if (active) setFolderCounts(Object.fromEntries(counts));
        });
      })
      .catch((error: unknown) => {
        if (active) {
          setState({
            status: "error",
            message: errorMessage(error, "Could not load your folders."),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [retry]);

  const refresh = () => {
    setState({ status: "loading" });
    setRetry((value) => value + 1);
  };

  return (
    <div className="folder-page-layout">
      <FolderSearchPage
        notesState={notesState}
        onRetryNotes={onRetryNotes}
        onOpenNote={onOpenNote}
      />
      <section
        className="content-card folders-page-card"
        aria-labelledby="folders-list-heading"
        aria-busy={state.status === "loading"}
      >
      <div className="card-heading folders-page-heading">
        <div>
          <div className="card-title-row">
            <span className="section-icon"><Folder size={16} aria-hidden="true" /></span>
            <h2 id="folders-list-heading">Folders</h2>
          </div>
          <p>Keep related learning together.</p>
        </div>
        <button
          className="new-note-button"
          type="button"
          onClick={() => setCreating((value) => !value)}
          aria-expanded={creating}
        >
          <Plus size={15} aria-hidden="true" />
          {creating ? "Cancel" : "New Folder"}
        </button>
      </div>

      {creating && (
        <div className="folder-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setCreating(false);
        }}>
          <section className="folder-create-modal" role="dialog" aria-modal="true" aria-labelledby="create-folder-title">
            <div className="folder-modal-heading">
              <span className="empty-state-icon"><FolderPlus size={20} aria-hidden="true" /></span>
              <div><h2 id="create-folder-title">Create a folder</h2><p>Add a clear name and optional description.</p></div>
            </div>
            <FolderCreateForm
              parentId={null}
              onCancel={() => setCreating(false)}
              onCreated={() => {
                setCreating(false);
                refresh();
              }}
            />
          </section>
        </div>
      )}

      {state.status === "loading" ? (
        <div className="folder-loading" role="status" aria-label="Loading folders">
          <span /><span /><span />
        </div>
      ) : state.status === "error" ? (
        <div className="inline-state error-state" role="alert">
          <AlertCircle size={19} aria-hidden="true" />
          <div>
            <strong>Folders could not be loaded</strong>
            <p>{state.message}</p>
            <button className="inline-action" type="button" onClick={refresh}>
              Try again
            </button>
          </div>
        </div>
      ) : state.data.length === 0 ? (
        <div className="folder-empty-state">
          <span className="empty-state-icon"><Folder size={20} aria-hidden="true" /></span>
          <h3>No folders yet.</h3>
          <p>Create a folder to organize your learning.</p>
          <button className="new-note-button" type="button" onClick={() => setCreating(true)}>
            <Plus size={15} aria-hidden="true" />
            New Folder
          </button>
        </div>
      ) : (
        <>
          <div className="folder-toolbar">
            <div className="folder-toolbar-count">
              <strong>{state.data.length}</strong>
              <span>{state.data.length === 1 ? "folder" : "folders"}</span>
            </div>
            <label className="folder-sort-control">
              <span>Sort</span>
              <select value={sortBy} onChange={(event) => setSortBy(event.target.value as typeof sortBy)}>
                <option value="updated">Recently updated</option>
                <option value="name">Name</option>
                <option value="created">Newest</option>
              </select>
            </label>
            <div className="folder-view-toggle" aria-label="Folder view">
              <button type="button" className={viewMode === "grid" ? "is-active" : ""} aria-label="Grid view" aria-pressed={viewMode === "grid"} onClick={() => setViewMode("grid")}><Grid2X2 size={15} /></button>
              <button type="button" className={viewMode === "list" ? "is-active" : ""} aria-label="List view" aria-pressed={viewMode === "list"} onClick={() => setViewMode("list")}><List size={16} /></button>
            </div>
          </div>
          <div className={`folder-list is-${viewMode}`}>
            {[...state.data]
              .sort((left, right) => sortBy === "name"
                ? left.name.localeCompare(right.name)
                : sortBy === "created"
                  ? Date.parse(right.created_at) - Date.parse(left.created_at)
                  : Date.parse(right.updated_at) - Date.parse(left.updated_at))
              .map((folder) => (
                <a className="folder-row folder-card" href={`#/folders/${folder.id}`} key={folder.id}>
                  <span className="folder-row-icon"><Folder size={20} aria-hidden="true" /></span>
                  <div className="folder-row-copy">
                    <div className="folder-row-heading">
                      <h3>{folder.name}</h3>
                      <time className="folder-row-date" dateTime={folder.updated_at}>Updated {formatFolderDate(folder.updated_at)}</time>
                    </div>
                    {folder.description.trim() ? <p>{folder.description}</p> : <p className="folder-card-empty-description">No description</p>}
                    <div className="folder-card-stats">
                      {folderCounts[folder.id] === undefined ? (
                        <span>Loading counts…</span>
                      ) : folderCounts[folder.id]?.error ? (
                        <span title={folderCounts[folder.id]?.error}>Counts unavailable</span>
                      ) : (
                        <>
                          <span>{folderCounts[folder.id]?.subfolders ?? "—"} subfolders</span>
                          <span>{folderCounts[folder.id]?.notes ?? "—"} notes</span>
                        </>
                      )}
                    </div>
                  </div>
                  <ArrowUpRight className="folder-row-arrow" size={16} aria-hidden="true" />
                </a>
              ))}
          </div>
        </>
      )}
      </section>
    </div>
  );
}

export function FolderDetailPage({
  folderId,
  notesState,
  onRetryNotes,
  onOpenNote,
  onCreateNote,
}: {
  folderId: number;
  notesState: LoadState<DashboardNote[]>;
  onRetryNotes: () => void;
  onOpenNote: (noteId: number) => void;
  onCreateNote: (folderId: number) => void;
}) {
  const [folder, setFolder] = useState<LoadState<DashboardFolder>>({ status: "loading" });
  const [children, setChildren] = useState<LoadState<DashboardFolder[]>>({ status: "loading" });
  const [notes, setNotes] = useState<LoadState<DashboardNote[]>>({ status: "loading" });
  const [retry, setRetry] = useState(0);
  const [creating, setCreating] = useState(false);
  const [activeTab, setActiveTab] = useState<"notes" | "folders">("notes");
  const [noteSortBy, setNoteSortBy] = useState<"updated" | "created" | "name">("updated");
  const [childSortBy, setChildSortBy] = useState<"updated" | "created" | "name">("updated");
  const [editing, setEditing] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      getDashboardFolder(folderId),
      listDashboardFolders(folderId),
      getDashboardFolderNotes(folderId),
    ])
      .then(([loadedFolder, loadedChildren, loadedNotes]) => {
        if (!active) return;
        setFolder({ status: "ready", data: loadedFolder });
        setChildren({ status: "ready", data: loadedChildren });
        setNotes({ status: "ready", data: loadedNotes });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message = errorMessage(error, "Could not load this folder.");
        setFolder({ status: "error", message });
        setChildren({ status: "error", message });
        setNotes({ status: "error", message });
      });
    return () => {
      active = false;
    };
  }, [folderId, retry]);

  const refresh = () => {
    setFolder({ status: "loading" });
    setChildren({ status: "loading" });
    setNotes({ status: "loading" });
    setRetry((value) => value + 1);
  };
  const currentFolder = folder.status === "ready" ? folder.data : null;

  const remove = async () => {
    if (busy || !currentFolder) return;
    setBusy(true);
    setOperationError(null);
    try {
      await deleteDashboardFolder(folderId);
      window.location.hash = currentFolder.parent
        ? `#/folders/${currentFolder.parent}`
        : "#/folders";
    } catch (error) {
      setOperationError(errorMessage(error, "Could not delete this folder."));
    } finally {
      setBusy(false);
    }
  };

  const togglePin = async (note: DashboardNote) => {
    if (notes.status !== "ready") return;
    const nextPinned = note.is_pinned !== true;
    const previousNotes = notes.data;
    const optimisticNotes = previousNotes
      .map((item) =>
        item.id === note.id ? { ...item, is_pinned: nextPinned } : item,
      )
      .sort((left, right) =>
        Number(right.is_pinned === true) - Number(left.is_pinned === true),
      );
    setNotes({ status: "ready", data: optimisticNotes });
    try {
      await updateDashboardNotePin(note.id, nextPinned);
    } catch (error) {
      setNotes({ status: "ready", data: previousNotes });
      setOperationError(errorMessage(error, "Could not update the pinned note."));
    }
  };

  const moveDraggedNote = async (noteId: number, destinationFolderId: number) => {
    if (notes.status !== "ready") return;
    const previousNotes = notes.data;
    setNotes({
      status: "ready",
      data: previousNotes.filter((note) => note.id !== noteId),
    });
    try {
      await updateDashboardNoteFolder(noteId, destinationFolderId);
      refresh();
    } catch (error) {
      setNotes({ status: "ready", data: previousNotes });
      setOperationError(errorMessage(error, "Could not move this note."));
    }
  };

  const sortedChildren = children.status === "ready"
    ? [...children.data].sort((left, right) =>
        childSortBy === "name"
          ? left.name.localeCompare(right.name)
          : childSortBy === "created"
            ? Date.parse(right.created_at) - Date.parse(left.created_at)
            : Date.parse(right.updated_at) - Date.parse(left.updated_at),
      )
    : [];
  const sortedNotes = notes.status === "ready"
    ? [...notes.data].sort((left, right) => {
        const pinnedDifference = Number(right.is_pinned === true) - Number(left.is_pinned === true);
        if (pinnedDifference !== 0) return pinnedDifference;
        if (noteSortBy === "name") return left.title.localeCompare(right.title);
        const leftDate = Date.parse(noteSortBy === "created" ? left.created_at ?? "" : left.updated_at ?? "");
        const rightDate = Date.parse(noteSortBy === "created" ? right.created_at ?? "" : right.updated_at ?? "");
        return (Number.isFinite(rightDate) ? rightDate : 0) - (Number.isFinite(leftDate) ? leftDate : 0);
      })
    : [];

  return (
    <div className="folder-detail-page">
      {folder.status === "loading" ? (
        <section className="content-card folder-detail-loading" role="status" aria-label="Loading folder">
          <span /><span />
        </section>
      ) : folder.status === "error" ? (
        <section className="content-card" role="alert">
          <div className="inline-state error-state">
            <AlertCircle size={19} aria-hidden="true" />
            <div>
              <strong>Folder not found or unavailable</strong>
              <p>{folder.message}</p>
              <button className="inline-action" type="button" onClick={refresh}>Try again</button>
            </div>
          </div>
        </section>
      ) : (
        <>
          <nav className="folder-breadcrumbs" aria-label="Folder breadcrumbs">
            <a href="#/folders">Folders</a>
            {folder.data.breadcrumbs?.map((crumb, index, path) => (
              <span className="folder-breadcrumb-item" key={crumb.id}>
                <span aria-hidden="true">/</span>
                {index === path.length - 1 ? (
                  <span aria-current="page">{crumb.name}</span>
                ) : (
                  <a href={`#/folders/${crumb.id}`}>{crumb.name}</a>
                )}
              </span>
            ))}
          </nav>
          <section className="content-card">
            <header className="folder-detail-header">
              <div className="folder-detail-heading">
                {editing ? (
                  <FolderEditForm
                    folder={folder.data}
                    onCancel={() => setEditing(false)}
                    onSaved={() => {
                      setEditing(false);
                      refresh();
                    }}
                  />
                ) : (
                  <>
                    <div className="folder-detail-title">
                      <span className="section-icon"><Folder size={18} aria-hidden="true" /></span>
                      <h2>{folder.data.name}</h2>
                    </div>
                    {folder.data.description.trim() && <p>{folder.data.description}</p>}
                    <div className="folder-detail-stats" aria-label="Folder contents">
                      <span><strong>{children.status === "ready" ? children.data.length : "—"}</strong> subfolders</span>
                      <span><strong>{notes.status === "ready" ? notes.data.length : "—"}</strong> notes</span>
                      <time dateTime={folder.data.updated_at}>Updated {formatFolderDate(folder.data.updated_at)}</time>
                    </div>
                  </>
                )}
              </div>
              {!editing && !confirmDelete && !creating && (
                <div className="folder-management-actions">
                  <button className="workspace-secondary-button" type="button" onClick={() => setEditing(true)}>
                    Edit Folder
                  </button>
                  <button className="folder-delete-button" type="button" onClick={() => setConfirmDelete(true)}>
                    <Trash2 size={14} aria-hidden="true" /> Delete
                  </button>
                </div>
              )}
            </header>

            {confirmDelete && (
              <div className="folder-delete-confirmation" role="alert">
                <h3>Move this folder to Trash?</h3>
                <p>Its subfolders and contained notes will move to Trash together. You can restore the whole group within 30 days.</p>
                <div className="folder-form-actions">
                  <button className="workspace-secondary-button" type="button" onClick={() => setConfirmDelete(false)} disabled={busy}>Cancel</button>
                  <button className="folder-delete-button" type="button" onClick={() => void remove()} disabled={busy}>
                    {busy ? "Moving…" : "Move to Trash"}
                  </button>
                </div>
              </div>
            )}
            {operationError && <p className="folder-operation-error" role="alert">{operationError}</p>}
            {creating && (
              <div className="folder-modal-backdrop" role="presentation" onMouseDown={(event) => {
                if (event.target === event.currentTarget) setCreating(false);
              }}>
                <section className="folder-create-modal" role="dialog" aria-modal="true" aria-labelledby="create-subfolder-title">
                  <div className="folder-modal-heading">
                    <span className="empty-state-icon"><FolderPlus size={20} aria-hidden="true" /></span>
                    <div><h2 id="create-subfolder-title">Create a subfolder</h2><p>Organize this folder with a new nested folder.</p></div>
                  </div>
                  <FolderCreateForm
                    parentId={folderId}
                    onCancel={() => setCreating(false)}
                    onCreated={() => {
                      setCreating(false);
                      refresh();
                    }}
                  />
                </section>
              </div>
            )}
          </section>

          <div className="folder-search-context">
            <FolderSearchPage notesState={notesState} onRetryNotes={onRetryNotes} onOpenNote={onOpenNote} />
          </div>

          <section className="content-card folder-content-card">
            <div className="folder-tabs-header">
              <div className="folder-tabs" role="group" aria-label="Folder contents">
                <button type="button" aria-pressed={activeTab === "notes"} className={activeTab === "notes" ? "is-active" : ""} onClick={() => setActiveTab("notes")}>
                  <FileText size={15} aria-hidden="true" /> Notes <span>{notes.status === "ready" ? notes.data.length : "—"}</span>
                </button>
                <button type="button" aria-pressed={activeTab === "folders"} className={activeTab === "folders" ? "is-active" : ""} onClick={() => setActiveTab("folders")}>
                  <Folder size={15} aria-hidden="true" /> Folders <span>{children.status === "ready" ? children.data.length : "—"}</span>
                </button>
              </div>
              {activeTab === "folders" && !creating && !editing && !confirmDelete && (
                <button className="new-note-button" type="button" onClick={() => setCreating(true)}>
                  <Plus size={15} aria-hidden="true" /> New Subfolder
                </button>
              )}
              {activeTab === "notes" && !editing && !confirmDelete && (
                <button
                  className="new-note-button"
                  type="button"
                  onClick={() => onCreateNote(folderId)}
                >
                  <Plus size={15} aria-hidden="true" /> New Note
                </button>
              )}
              <label className="folder-sort-control">
                <span>Sort</span>
                <select
                  value={activeTab === "notes" ? noteSortBy : childSortBy}
                  onChange={(event) => activeTab === "notes"
                    ? setNoteSortBy(event.target.value as typeof noteSortBy)
                    : setChildSortBy(event.target.value as typeof childSortBy)}
                >
                  <option value="updated">Recently updated</option>
                  <option value="created">Recently created</option>
                  <option value="name">A-Z</option>
                </select>
              </label>
            </div>
            {activeTab === "folders" ? (
              children.status === "loading" ? (
                <div className="folder-loading" role="status" aria-label="Loading subfolders"><span /><span /></div>
              ) : children.status === "error" ? (
                <div className="inline-state error-state" role="alert">
                  <AlertCircle size={18} aria-hidden="true" /><div><p>{children.message}</p><button className="inline-action" type="button" onClick={refresh}>Try again</button></div>
                </div>
              ) : sortedChildren.length ? (
                <div className="folder-list">
                  {sortedChildren.map((child) => (
                    <a className="folder-row" href={`#/folders/${child.id}`} key={child.id}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        const noteId = Number(event.dataTransfer.getData("application/x-note-id"));
                        if (Number.isSafeInteger(noteId) && noteId > 0) void moveDraggedNote(noteId, child.id);
                      }}>
                      <span className="folder-row-icon"><Folder size={18} aria-hidden="true" /></span>
                      <div className="folder-row-copy"><div className="folder-row-heading"><h3>{child.name}</h3><time className="folder-row-date" dateTime={child.updated_at}>Updated {formatFolderDate(child.updated_at)}</time></div>{child.description.trim() && <p>{child.description}</p>}</div>
                      <ArrowUpRight className="folder-row-arrow" size={16} aria-hidden="true" />
                    </a>
                  ))}
                </div>
              ) : (
                <div className="folder-notes-empty"><Folder size={20} aria-hidden="true" /><h3>No subfolders yet.</h3><p>Create a subfolder to organize this folder.</p></div>
              )
            ) : notes.status === "loading" ? (
              <div className="folder-loading" role="status" aria-label="Loading notes"><span /><span /></div>
            ) : notes.status === "error" ? (
              <div className="inline-state error-state" role="alert">
                <AlertCircle size={18} aria-hidden="true" /><div><p>{notes.message}</p><button className="inline-action" type="button" onClick={refresh}>Try again</button></div>
              </div>
            ) : notes.data.length ? (
              <div className="notes-list">
                {sortedNotes.map((note) => (
                  <article className={`note-row has-pin-action${note.is_pinned ? " is-pinned" : ""}`} key={note.id} draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("application/x-note-id", String(note.id));
                    }}>
                    <button className="note-row-select-button" type="button" onClick={() => onOpenNote(note.id)} aria-label={`View note: ${note.title || "Untitled note"}`}>
                      <span className={`note-type-icon${note.note_type === "VIDEO" ? " is-video" : note.note_type === "STANDALONE" && note.source_url?.trim() ? " is-url" : ""}`} aria-hidden="true">{note.note_type === "STANDALONE" && note.source_url?.trim() ? <Globe size={16} /> : <FileText size={16} />}</span>
                      <span className="note-row-copy">
                        <span className="note-row-title">{note.title || "Untitled note"}</span>
                        <span className="note-metadata">
                          {note.is_pinned && <span className="note-type-label">Pinned</span>}
                          <span className="note-type-label">
                            {note.note_type === "VIDEO"
                              ? "Video note"
                              : note.source_url?.trim()
                                ? "Web Resource"
                                : "Standalone note"}
                          </span>
                        </span>
                      </span>
                    </button>
                    <button className={`note-pin-button${note.is_pinned ? " is-pinned" : ""}`} type="button" aria-label={note.is_pinned ? "Unpin note" : "Pin note"} aria-pressed={note.is_pinned === true} title={note.is_pinned ? "Unpin note" : "Pin note"} onClick={() => void togglePin(note)}>
                      <Pin size={15} fill={note.is_pinned ? "currentColor" : "none"} aria-hidden="true" />
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <div className="folder-notes-empty"><FileText size={20} aria-hidden="true" /><h3>No notes in this folder yet.</h3><p>Create a note or move an existing note into this folder.</p></div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

type FolderSearchState =
  | { query: string; status: "loading" }
  | { query: string; status: "ready"; data: DashboardFolderSearchResult[] }
  | { query: string; status: "error"; message: string };

function noteMatchesSearch(note: DashboardNote, query: string): boolean {
  const normalized = query.toLocaleLowerCase();
  const blocks = note.document?.blocks.map((block) => block.content).join("\n") ?? "";
  const folderPath = note.folder_path.map((folder) => folder.name).join(" ");
  return `${note.title}\n${note.content}\n${blocks}\n${folderPath}`
    .toLocaleLowerCase()
    .includes(normalized);
}

export function FolderSearchPage({
  notesState,
  onRetryNotes,
  onOpenNote,
}: {
  notesState: LoadState<DashboardNote[]>;
  onRetryNotes: () => void;
  onOpenNote: (noteId: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const [folderState, setFolderState] = useState<FolderSearchState>({
    query: "",
    status: "loading",
  });
  const normalizedQuery = query.trim();

  useEffect(() => {
    if (!normalizedQuery) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setFolderState({ query: normalizedQuery, status: "loading" });
      searchDashboardFolders(normalizedQuery)
        .then((data) => {
          if (active) setFolderState({ query: normalizedQuery, status: "ready", data });
        })
        .catch((error: unknown) => {
          if (active) {
            setFolderState({
              query: normalizedQuery,
              status: "error",
              message: errorMessage(error, "Could not search folders."),
            });
          }
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [normalizedQuery, retry]);

  const currentFolderState =
    normalizedQuery === ""
      ? null
      : folderState.query === normalizedQuery
        ? folderState
        : { query: normalizedQuery, status: "loading" as const };
  const matchingNotes =
    notesState.status === "ready"
      ? notesState.data.filter((note) => noteMatchesSearch(note, normalizedQuery))
      : [];

  return (
    <>
      {normalizedQuery && (
        <button
          className="folder-search-backdrop"
          type="button"
          aria-label="Close search results"
          onClick={() => setQuery("")}
        />
      )}
      <section className={`content-card folder-search-panel${normalizedQuery ? " is-open" : ""}`}>
        <label className="folder-search-input">
        <span className="visually-hidden">Search folders and notes</span>
        <Search size={17} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search folders and notes..."
          aria-label="Search folders and notes"
        />
        </label>
        <div className="folder-search-popover">
      {currentFolderState === null ? (
        null
      ) : currentFolderState.status === "loading" ? (
        <div className="folder-search-message" role="status"><span className="folder-search-loading-indicator" aria-hidden="true" /><p>Searching folders…</p></div>
      ) : currentFolderState.status === "error" ? (
        <div className="folder-search-message is-error" role="alert">
          <AlertCircle size={19} aria-hidden="true" />
          <div><strong>Folders could not be searched</strong><p>{currentFolderState.message}</p><button className="inline-action" type="button" onClick={() => setRetry((value) => value + 1)}>Try again</button></div>
        </div>
      ) : currentFolderState.data.length > 0 ? (
        <div className="folder-search-results">
          <div className="folder-search-results-heading"><h2>Folders</h2><span>{currentFolderState.data.length}</span></div>
          <ul>
            {currentFolderState.data.map((result) => (
              <li key={result.id}>
                <a className="folder-search-result" href={`#/folders/${result.id}`} aria-label={`Open folder: ${result.path.map((folder) => folder.name).join(" / ")}`}>
                  <Folder size={17} aria-hidden="true" />
                  <span className="folder-search-path">
                    {result.path.map((folder, index) => (
                      <span className="folder-search-path-segment" key={folder.id}>
                        {index > 0 && <span className="folder-search-path-separator" aria-hidden="true">/</span>}
                        {folder.id === result.id ? <strong>{folder.name}</strong> : <span>{folder.name}</span>}
                      </span>
                    ))}
                  </span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {normalizedQuery && (notesState.status === "loading" ? (
        <div className="folder-search-message" role="status"><span className="folder-search-loading-indicator" aria-hidden="true" /><p>Loading notes…</p></div>
      ) : notesState.status === "error" ? (
        <div className="folder-search-message is-error" role="alert">
          <AlertCircle size={19} aria-hidden="true" />
          <div><strong>Notes could not be searched</strong><p>{notesState.message}</p><button className="inline-action" type="button" onClick={onRetryNotes}>Try again</button></div>
        </div>
      ) : normalizedQuery && matchingNotes.length > 0 ? (
        <div className="folder-search-results">
          <div className="folder-search-results-heading"><h2>Notes</h2><span>{matchingNotes.length}</span></div>
          <div className="notes-list">
            {matchingNotes.map((note) => (
              <article className="note-row" key={note.id}>
                <button className="note-row-select-button" type="button" onClick={() => onOpenNote(note.id)} aria-label={`View note: ${note.title || "Untitled note"}`}>
                  <span className={`note-type-icon${note.note_type === "VIDEO" ? " is-video" : note.note_type === "STANDALONE" && note.source_url?.trim() ? " is-url" : ""}`} aria-hidden="true">{note.note_type === "STANDALONE" && note.source_url?.trim() ? <Globe size={16} /> : <FileText size={16} />}</span>
                  <span className="note-row-copy"><span className="note-row-title">{note.title || "Untitled note"}</span><span className="note-metadata">{note.folder_path.length ? note.folder_path.map((folder) => folder.name).join(" / ") : "No Folder"}</span></span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              </article>
            ))}
          </div>
        </div>
      ) : normalizedQuery && currentFolderState?.status === "ready" && currentFolderState.data.length === 0 ? (
        <div className="folder-search-message" role="status"><Search size={19} aria-hidden="true" /><p>No matching folders or notes.</p></div>
      ) : null)}
        </div>
      </section>
    </>
  );
}
