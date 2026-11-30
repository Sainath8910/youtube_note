import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  FileText,
  Folder,
  Globe,
  Search,
  X,
} from "lucide-react";
import { useState } from "react";
import type { DashboardNote } from "./dashboardApi";
import { buildSourceTree, type SourceTreeNode } from "./sourceTree";

const sourceDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function formatSourceDate(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : sourceDateFormatter.format(date);
}

function findSourceNode(
  root: SourceTreeNode,
  key: string,
): SourceTreeNode | null {
  if (root.key === key) return root;
  for (const child of root.children.values()) {
    const result = findSourceNode(child, key);
    if (result) return result;
  }
  return null;
}

function countSourcePages(node: SourceTreeNode): number {
  let count = node.pages.size;
  for (const child of node.children.values()) {
    count += countSourcePages(child);
  }
  return count;
}

function SourceGraphNode({
  node,
  selectedKey,
  onSelect,
}: {
  node: SourceTreeNode;
  selectedKey: string;
  onSelect: (key: string) => void;
}) {
  const children = [...node.children.values()].sort((left, right) =>
    left.label.localeCompare(right.label),
  );
  const isRoot = node.path === "";

  return (
    <>
      <button
        className={`source-graph-node${isRoot ? " is-root" : ""}${selectedKey === node.key ? " is-selected" : ""}`}
        type="button"
        aria-pressed={selectedKey === node.key}
        onClick={() => onSelect(node.key)}
      >
        {isRoot ? (
          <Globe size={15} aria-hidden="true" />
        ) : (
          <Folder size={15} aria-hidden="true" />
        )}
        <span className="source-graph-node-label">{node.label}</span>
        {node.noteCount > 0 && (
          <span className="source-graph-node-count">
            {node.noteCount} {node.noteCount === 1 ? "note" : "notes"}
          </span>
        )}
      </button>
      {children.length > 0 && (
        <ul className="source-graph-children">
          {children.map((child) => (
            <li key={child.key}>
              <SourceGraphNode
                node={child}
                selectedKey={selectedKey}
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function SourceNodeNotes({
  node,
  onOpenNote,
}: {
  node: SourceTreeNode;
  onOpenNote: (noteId: number) => void;
}) {
  const pages = [...node.pages.values()].sort((left, right) =>
    left.title.localeCompare(right.title),
  );

  return (
    <section className="source-node-notes">
      <h3>{node.label}</h3>
      <p className="source-node-notes-caption">
        Notes saved at this exact URL
      </p>
      {pages.length === 0 ? (
        <p className="source-node-notes-empty">
          No notes are saved directly at this path.
        </p>
      ) : (
        <div className="source-node-pages">
          {pages.map((page) => (
            <article className="source-tree-page" key={page.url}>
              <a href={page.url} target="_blank" rel="noreferrer">
                <Globe size={14} aria-hidden="true" />
                <span className="source-tree-page-title">{page.title}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </a>
              <ul className="source-tree-note-list">
                {page.notes.map((note) => {
                  const updatedAt = formatSourceDate(note.updated_at);
                  return (
                    <li key={note.id}>
                      <button
                        className="source-tree-note"
                        type="button"
                        onClick={() => onOpenNote(note.id)}
                      >
                        <span className="source-tree-note-icon">
                          <FileText size={15} aria-hidden="true" />
                        </span>
                        <span className="source-tree-note-copy">
                          <span className="source-tree-note-title">
                            {note.title || "Untitled note"}
                          </span>
                          {updatedAt && (
                            <time
                              className="source-tree-note-date"
                              dateTime={note.updated_at}
                            >
                              Updated {updatedAt}
                            </time>
                          )}
                        </span>
                        <ChevronRight size={15} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function SourcesPage({
  notes,
  loading,
  error,
  onRetry,
  onOpenNote,
}: {
  notes: DashboardNote[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenNote: (noteId: number) => void;
}) {
  const tree = buildSourceTree(notes);
  const [selectedDomainKey, setSelectedDomainKey] = useState<string | null>(
    null,
  );
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [domainQuery, setDomainQuery] = useState("");
  const [domainSort, setDomainSort] = useState<"name" | "notes">("notes");
  const selectedDomain =
    tree.find((node) => node.key === selectedDomainKey) ?? null;
  const selectedNode =
    selectedDomain && selectedNodeKey
      ? findSourceNode(selectedDomain, selectedNodeKey)
      : selectedDomain;

  const openDomain = (domain: SourceTreeNode) => {
    setSelectedDomainKey(domain.key);
    setSelectedNodeKey(domain.key);
  };
  const normalizedDomainQuery = domainQuery.trim().toLocaleLowerCase();
  const visibleDomains = tree
    .filter((domain) =>
      domain.label.toLocaleLowerCase().includes(normalizedDomainQuery),
    )
    .sort((left, right) =>
      domainSort === "name"
        ? left.label.localeCompare(right.label)
        : right.totalNoteCount - left.totalNoteCount ||
          left.label.localeCompare(right.label),
    );
  const totalNotes = tree.reduce(
    (total, domain) => total + domain.totalNoteCount,
    0,
  );
  const totalPages = tree.reduce(
    (total, domain) => total + countSourcePages(domain),
    0,
  );

  return (
    <section className="content-card sources-page-card" aria-busy={loading}>
      <div className="sources-page-heading">
        <div>
          <div className="sources-page-title-row">
            <span className="sources-page-icon">
              <Globe size={18} aria-hidden="true" />
            </span>
            <div>
              <h2>Web resources</h2>
              <p>Find saved notes by website and page.</p>
            </div>
          </div>
        </div>
      </div>
      {loading ? (
        <div className="sources-page-loading" role="status">
          <span>Loading your web resources…</span>
          <div className="sources-page-skeleton" aria-hidden="true">
            <i /><i /><i />
          </div>
        </div>
      ) : error ? (
        <div className="sources-page-state is-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="inline-action" onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : tree.length === 0 ? (
        <div className="sources-empty-state">
          <span className="sources-empty-icon">
            <Globe size={22} aria-hidden="true" />
          </span>
          <h3>Your web library starts here</h3>
          <p>
            Save a note from a documentation, tutorial, or article page to see
            that website here.
          </p>
        </div>
      ) : selectedDomain ? (
        <div className="source-domain-view">
          <div className="source-domain-header">
            <button
              className="source-back-button"
              type="button"
              onClick={() => {
                setSelectedDomainKey(null);
                setSelectedNodeKey(null);
              }}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              All websites
            </button>
            <div className="source-domain-summary">
              <span className="source-domain-summary-icon">
                <Globe size={19} aria-hidden="true" />
              </span>
              <div className="source-domain-summary-copy">
                <h3 className="source-domain-title">{selectedDomain.label}</h3>
                <p>
                  {countSourcePages(selectedDomain)}{" "}
                  {countSourcePages(selectedDomain) === 1 ? "page" : "pages"}
                  <span aria-hidden="true"> · </span>
                  {selectedDomain.totalNoteCount}{" "}
                  {selectedDomain.totalNoteCount === 1 ? "note" : "notes"}
                </p>
              </div>
            </div>
            <p className="source-graph-caption">
              Select a path to see notes saved at that page.
            </p>
          </div>
          <div className="source-graph-scroll">
            <ul className="source-tree-graph">
              <li>
                <SourceGraphNode
                  node={selectedDomain}
                  selectedKey={selectedNode?.key ?? selectedDomain.key}
                  onSelect={setSelectedNodeKey}
                />
              </li>
            </ul>
          </div>
          {selectedNode && (
            <SourceNodeNotes node={selectedNode} onOpenNote={onOpenNote} />
          )}
        </div>
      ) : (
        <div className="sources-overview">
          <div className="sources-summary" aria-label="Web resource totals">
            <div>
              <strong>{tree.length}</strong>
              <span>{tree.length === 1 ? "website" : "websites"}</span>
            </div>
            <div>
              <strong>{totalPages}</strong>
              <span>{totalPages === 1 ? "saved page" : "saved pages"}</span>
            </div>
            <div>
              <strong>{totalNotes}</strong>
              <span>{totalNotes === 1 ? "note" : "notes"}</span>
            </div>
          </div>
          <div className="sources-controls">
            <label className="sources-search">
              <Search size={16} aria-hidden="true" />
              <span className="visually-hidden">Search websites</span>
              <input
                type="search"
                value={domainQuery}
                onChange={(event) => setDomainQuery(event.target.value)}
                placeholder="Search websites"
                aria-label="Search websites"
              />
              {domainQuery && (
                <button
                  type="button"
                  aria-label="Clear website search"
                  onClick={() => setDomainQuery("")}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </label>
            <label className="sources-sort">
              <span>Sort by</span>
              <select
                value={domainSort}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "name" || value === "notes") {
                    setDomainSort(value);
                  }
                }}
              >
                <option value="notes">Most notes</option>
                <option value="name">Website name</option>
              </select>
            </label>
          </div>
          {visibleDomains.length === 0 ? (
            <div className="sources-no-results">
              <p>No websites match “{domainQuery.trim()}”.</p>
              <button type="button" onClick={() => setDomainQuery("")}>
                Clear search
              </button>
            </div>
          ) : (
            <div className="source-domain-list">
              {visibleDomains.map((domain) => {
                const pageCount = countSourcePages(domain);
                return (
                  <button
                    className="source-domain-card"
                    type="button"
                    key={domain.key}
                    onClick={() => openDomain(domain)}
                  >
                    <span className="source-domain-card-icon">
                      <Globe size={18} aria-hidden="true" />
                    </span>
                    <span className="source-domain-card-copy">
                      <span className="source-domain-row-name">{domain.label}</span>
                      <span className="source-domain-card-meta">
                        <span>
                          <FileText size={13} aria-hidden="true" />
                          {domain.totalNoteCount}{" "}
                          {domain.totalNoteCount === 1 ? "note" : "notes"}
                        </span>
                        <span>
                          <Folder size={13} aria-hidden="true" />
                          {pageCount} {pageCount === 1 ? "page" : "pages"}
                        </span>
                      </span>
                    </span>
                    <ChevronRight size={17} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
