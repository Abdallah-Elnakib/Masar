import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Database, RefreshCw, Search, ShieldAlert } from "lucide-react";
import "./database-browser-page.css";

function documentId(document) {
  const value = document?._id;
  if (value && typeof value === "object" && "$oid" in value) return value.$oid;
  if (value === undefined) return "No _id field";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function formatDocument(document) {
  return JSON.stringify(document, null, 2);
}

export default function DatabaseBrowserPage() {
  const [collections, setCollections] = useState([]);
  const [collection, setCollection] = useState("");
  const [documents, setDocuments] = useState([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState("");
  const [loadingCollections, setLoadingCollections] = useState(true);
  const [loadingDocuments, setLoadingDocuments] = useState(false);
  const [error, setError] = useState("");
  const requestSequence = useRef(0);

  const loadCollections = useCallback(async () => {
    setLoadingCollections(true);
    setError("");
    try {
      const result = await window.qaDesk.settings.databaseBrowserCollections();
      if (!result.ok) throw new Error(result.message);
      setCollections(result.collections);
      setCollection((current) => current && result.collections.includes(current)
        ? current
        : result.collections[0] || "");
    } catch (caught) {
      setError(caught.message || "Database collections could not be loaded.");
    } finally {
      setLoadingCollections(false);
    }
  }, []);

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  const loadDocuments = useCallback(async () => {
    if (!collection) return;
    const requestId = ++requestSequence.current;
    setLoadingDocuments(true);
    setError("");
    setExpandedId("");
    try {
      const result = await window.qaDesk.settings.databaseBrowserRead({ collection, page });
      if (!result.ok) throw new Error(result.message);
      if (requestId !== requestSequence.current) return;
      setDocuments(result.documents);
      setHasMore(result.hasMore);
    } catch (caught) {
      if (requestId !== requestSequence.current) return;
      setDocuments([]);
      setHasMore(false);
      setError(caught.message || "Database records could not be loaded.");
    } finally {
      if (requestId === requestSequence.current) setLoadingDocuments(false);
    }
  }, [collection, page]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  const filteredDocuments = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return documents;
    return documents.filter((document) => formatDocument(document).toLocaleLowerCase().includes(query));
  }, [documents, search]);

  function changeCollection(event) {
    setCollection(event.target.value);
    setPage(0);
    setSearch("");
  }

  function changePage(nextPage) {
    setPage(nextPage);
    setSearch("");
  }

  return (
    <section className="database-browser-page">
      <header className="database-browser-heading">
        <div>
          <span className="database-browser-eyebrow"><Database size={14} />ADMIN ONLY</span>
          <h2>Database browser</h2>
          <p>Browse records from the shared database. Passwords and access tokens are hidden.</p>
        </div>
        <button type="button" className="database-browser-refresh" onClick={() => void loadDocuments()} disabled={loadingDocuments || !collection}>
          <RefreshCw size={15} className={loadingDocuments ? "database-browser-spin" : ""} />
          Refresh
        </button>
      </header>

      <div className="database-browser-safety-note">
        <ShieldAlert size={17} />
        <span>Read-only view. Sensitive password, token, and credential fields are redacted.</span>
      </div>

      {error && <div className="database-browser-error" role="alert">{error}</div>}

      <div className="database-browser-toolbar">
        <label className="database-browser-collection">
          <span>Collection</span>
          <select value={collection} onChange={changeCollection} disabled={loadingCollections || !collections.length}>
            {collections.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="database-browser-search">
          <Search size={16} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records on this page..." aria-label="Search records on this page" />
        </label>
      </div>

      <div className="database-browser-list" aria-live="polite">
        {loadingCollections || loadingDocuments
          ? <div className="database-browser-empty"><RefreshCw size={18} className="database-browser-spin" />Loading records...</div>
          : filteredDocuments.length
            ? filteredDocuments.map((document, index) => {
              const id = documentId(document);
              const rowKey = `${id}-${index}`;
              const expanded = expandedId === rowKey;
              return (
                <article className={`database-browser-record${expanded ? " is-expanded" : ""}`} key={rowKey}>
                  <button type="button" className="database-browser-record-toggle" onClick={() => setExpandedId(expanded ? "" : rowKey)} aria-expanded={expanded}>
                    <span className="database-browser-record-title"><strong>Record {page * 50 + documents.indexOf(document) + 1}</strong><code>{id}</code></span>
                    <ChevronDown size={17} className={expanded ? "is-open" : ""} />
                  </button>
                  {expanded && <pre className="database-browser-json">{formatDocument(document)}</pre>}
                </article>
              );
            })
            : <div className="database-browser-empty">{search ? "No records on this page match your search." : "This collection has no records."}</div>}
      </div>

      <footer className="database-browser-pagination">
        <span>{loadingDocuments ? "Loading..." : `${documents.length} records on this page`} · Page {page + 1}</span>
        <div>
          <button type="button" onClick={() => changePage(page - 1)} disabled={page === 0 || loadingDocuments}><ChevronLeft size={16} />Previous</button>
          <button type="button" onClick={() => changePage(page + 1)} disabled={!hasMore || loadingDocuments}>Next<ChevronRight size={16} /></button>
        </div>
      </footer>
    </section>
  );
}
