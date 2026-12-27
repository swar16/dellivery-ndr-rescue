"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Inbox,
  ChartColumn,
  RefreshCw,
  Plus,
  Search,
  SlidersHorizontal,
  X,
  Headset,
  ExternalLink,
  Info,
  MessagesSquare,
  LoaderCircle,
  Check,
  PackageOpen,
  CircleHelp,
  Bot,
  ChevronLeft,
} from "lucide-react";
import {
  type Summary,
  type Thread,
  type Dashboard,
  statuses,
  languages,
  reasons,
} from "../lib/view";
import { Chat, Avatar, Badge, api, terminal, clock, dateLabel } from "./common";
import { Metrics, Details, Analytics } from "./details";

function Logo() {
  return (
    <div className="logo">
      <svg width="33" height="33" viewBox="0 0 38 38" fill="none" aria-hidden>
        <rect width="38" height="38" rx="11" fill="currentColor" />
        <path d="m6 17 24-10-8 24-4.5-10.5L6 17Z" fill="white" />
        <path d="m17.5 20.5 8.2-9.1-11.3 8.2.6 6.2z" fill="#b1b1ff" />
      </svg>
      Relay
    </div>
  );
}
function Row({
  r,
  selected,
  click,
}: {
  r: Summary;
  selected: boolean;
  click: () => void;
}) {
  return (
    <button
      className={"row " + (selected ? "selected" : "")}
      onClick={click}
      aria-pressed={selected}
    >
      <Avatar name={r.name} />
      <span className="rowBody">
        <span className="rowLine">
          <b>{r.name}</b>
          <time>{clock(r.updated)}</time>
        </span>
        <span className="sub">
          {r.brand} <em>·</em> {r.city}
        </span>
        <span className="rowLine">
          <Badge row={r} />
          <span className="rowLang">{languages[r.lang]}</span>
        </span>
      </span>
    </button>
  );
}
function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="dialogBody">
        <h2>
          {title}
          <button className="icon" aria-label="Close" onClick={onClose}>
            <X size={19} />
          </button>
        </h2>
        {children}
      </div>
    </dialog>
  );
}
const initialFilters = { status: "", reason: "", lang: "", brand: "" };
const batchSize = 60;
type Filters = typeof initialFilters;
export default function Desk({
  initial,
  selected,
}: {
  initial?: Dashboard;
  selected?: Thread;
}) {
  const [data, setData] = useState(initial),
    [thread, setThread] = useState(selected),
    [id, setId] = useState(selected?.id);
  const [search, query] = useState(""),
    [filters, filter] = useState<Filters>(initialFilters);
  const [limit, setLimit] = useState(batchSize);
  const [newId, setNewId] = useState<string>();
  const [view, change] = useState<"desk" | "insights">("desk");
  const [modal, show] = useState(""),
    [working, work] = useState(""),
    [error, fail] = useState(""),
    [toast, notice] = useState("");
  const [mobile, open] = useState(false),
    [details, detail] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const criteria = Object.entries(filters).filter(([, v]) => v);
    const matches = (data?.rows ?? []).filter(
      (row) =>
        criteria.every(([k, v]) => row[k as keyof Filters] === v) &&
        (!term ||
          [row.name, row.awb, row.city, row.brand, reasons[row.reason]]
            .join(" ")
            .toLowerCase()
            .includes(term)),
    );
    // A newly opened chat starts as waiting, below all active shipments.
    if (newId) {
      const index = matches.findIndex(
        (r) => r.id === newId && r.status === "waiting",
      );
      if (index > 0) matches.unshift(...matches.splice(index, 1));
    }
    return matches;
  }, [data, filters, search, newId]);
  const current = rows.find((r) => r.id === id) ?? rows[0];
  const item = thread?.id === current?.id ? thread : undefined;
  const activeId = current?.id;
  const lastUpdate = current?.updated;
  function refresh(since?: string) {
    return api<Dashboard | null>(since ? "desk?since=" + since : "desk").then(
      (snapshot) => {
        if (snapshot) setData(snapshot);
      },
    );
  }
  useEffect(() => {
    if (!data) void refresh().catch((e) => fail(e.message));
    const interval = setInterval(() => {
      if (!document.hidden)
        void refresh(data?.revision).catch(() =>
          fail("Connection interrupted. Try syncing again."),
        );
    }, 12000);
    return () => clearInterval(interval);
  }, [data?.revision]);
  useEffect(() => {
    if (!activeId) return;
    let live = true;
    if (!item || new Date(item.updated) < new Date(lastUpdate!)) {
      api<Thread>("cases/" + activeId)
        .then((t) => {
          if (live)
            setThread((old) =>
              old?.id === t.id && old.updated > t.updated ? old : t,
            );
        })
        .catch((e) => {
          if (live) fail(e.message);
        });
    }
    return () => {
      live = false;
    };
  }, [activeId, lastUpdate]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => notice(""), 3600);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    setLimit(batchSize);
    list.current?.scrollTo(0, 0);
  }, [filters, search, newId]);
  function select(key: string) {
    setId(key);
    open(true);
    detail(false);
    fail("");
  }
  function clear() {
    query("");
    filter(initialFilters);
  }
  function update(t: Thread) {
    setThread(t);
    setId(t.id);
    void refresh().catch(() => fail("Could not refresh the inbox."));
  }
  async function action(name: string, body?: object) {
    if (working) return;
    work(name);
    fail("");
    try {
      if (name === "sync") {
        const { added } = await api<{ added: number }>("sync", {});
        await refresh();
        notice(
          added ? added + " shipments added" : "No new shipments on this page",
        );
      } else if (name === "demo") {
        const result = await api<{ id: string }>("demo", body);
        await refresh();
        clear();
        change("desk");
        setNewId(result.id);
        select(result.id);
        show("");
        notice("Sandbox conversation started");
      } else if (item) {
        update(await api<Thread>("cases/" + item.id, { command: name }));
        if (name === "reconcile") notice("Original update verified in TMS");
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      work("");
    }
  }
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void action("demo", Object.fromEntries(new FormData(e.currentTarget)));
  }
  function navigation(tab: "desk" | "insights") {
    open(false);
    detail(false);
    change(tab);
  }
  const options = {
    status: statuses,
    reason: reasons,
    lang: languages,
    brand: Object.fromEntries(
      Array.from(new Set(data?.rows.map((r) => r.brand)))
        .sort()
        .map((x) => [x, x]),
    ),
  };
  const label = {
    status: "Status",
    lang: "Language",
    brand: "Brand",
    reason: "Failure reason",
  };
  const tab = view === "desk";
  return (
    <div
      className={
        "app " + (mobile ? "mobileOpen " : "") + (details ? "showDetails" : "")
      }
    >
      <header className="top">
        <div className="wrap">
          <Logo />
          <nav>
            <button
              className={tab ? "chosen" : ""}
              onClick={() => navigation("desk")}
            >
              <Inbox />
              Rescue desk
            </button>
            <button
              className={!tab ? "chosen" : ""}
              onClick={() => navigation("insights")}
            >
              <ChartColumn />
              Insights
            </button>
          </nav>
          <div className="account">
            <span
              className={"live " + (!data?.synced || error ? "offline" : "")}
              title={
                data?.synced
                  ? "Last sync " +
                    dateLabel(data.synced) +
                    " " +
                    clock(data.synced)
                  : "Sync shipments to begin"
              }
            >
              <i />
              {error
                ? "Check connection"
                : data?.synced
                  ? "Synced " + clock(data.synced)
                  : "Awaiting sync"}
            </span>
            <button
              className="icon"
              title="Desk guide"
              aria-label="Desk guide"
              onClick={() => show("help")}
            >
              <CircleHelp size={19} />
            </button>
            <span className="self" title="Swar Bhatia · Operator">
              SB
            </span>
          </div>
        </div>
      </header>
      <main className="wrap content">
        <div className="pageHead">
          <div>
            <h1>{tab ? "Rescue desk" : "Insights"}</h1>
            <p>
              {tab
                ? "Manage failed deliveries and customer conversations."
                : "All synced shipments in the sandbox."}
            </p>
          </div>
          <div className="actions">
            <button
              className="btn sync"
              disabled={!!working}
              onClick={() => action("sync")}
              title="Import the next page of failed shipments"
            >
              <RefreshCw className={working === "sync" ? "spin" : ""} />{" "}
              <span>Sync TMS</span>
            </button>
            <button
              className="btn primary"
              onClick={() => {
                fail("");
                show("demo");
              }}
            >
              <Plus />
              New chat
            </button>
          </div>
        </div>
        <Metrics data={data} />
        {error && !modal && (
          <div className="inline-error" role="alert">
            {error}
            <button className="icon" onClick={() => fail("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {!tab && data ? (
          <Analytics
            data={data}
            select={(status) => {
              navigation("desk");
              query("");
              filter({ ...initialFilters, status });
            }}
          />
        ) : (
          <div className="workspace">
            <aside className="inbox">
              <div className="inboxTop">
                <h2>
                  Shipments <span>{rows.length}</span>
                </h2>
                <div className="searchBar">
                  <label>
                    <Search size={16} />
                    <input
                      placeholder="Search name, AWB or brand"
                      aria-label="Search shipments"
                      value={search}
                      onChange={(e) => query(e.target.value)}
                    />
                    {search && (
                      <button
                        className="icon"
                        aria-label="Clear search"
                        onClick={() => query("")}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </label>
                  <button
                    className={
                      "btn square " + (activeFilters ? "highlight" : "")
                    }
                    aria-label="Filter shipments"
                    title="Filter shipments"
                    onClick={() => show("filter")}
                  >
                    <SlidersHorizontal />
                  </button>
                </div>
                {activeFilters > 0 && (
                  <button className="reset" onClick={clear}>
                    Clear {activeFilters} filter{activeFilters !== 1 ? "s" : ""}
                    <X size={13} />
                  </button>
                )}
              </div>
              <div className="queue" ref={list}>
                {rows.slice(0, limit).map((r) => (
                  <Row
                    key={r.id}
                    r={r}
                    selected={current.id === r.id}
                    click={() => select(r.id)}
                  />
                ))}
                {rows.length > limit && (
                  <button
                    className="btn"
                    style={{ margin: "14px auto" }}
                    onClick={() => setLimit((n) => n + batchSize)}
                  >
                    Show {Math.min(batchSize, rows.length - limit)} more
                  </button>
                )}
                {!rows.length && (
                  <div className="empty">
                    <PackageOpen />
                    {!data
                      ? "Loading shipments…"
                      : data.total
                        ? "No matching shipments"
                        : "No shipments yet"}
                    {data?.total ? (
                      <button className="btn" onClick={clear}>
                        Clear filters
                      </button>
                    ) : (
                      <button
                        className="btn"
                        onClick={() => action("sync")}
                        disabled={!!working}
                      >
                        Sync TMS
                      </button>
                    )}
                  </div>
                )}
              </div>
            </aside>
            {item ? (
              <>
                <section className="conversation">
                  <div className="chatHead">
                    <button
                      className="icon back"
                      aria-label="Back to shipments"
                      onClick={() => open(false)}
                    >
                      <ChevronLeft size={20} />
                    </button>
                    <Avatar name={item.name} />
                    <div className="who">
                      <b>{item.name}</b>
                      <small>
                        {languages[item.lang]} <em>·</em>{" "}
                        {item.status === "taken"
                          ? "Operator"
                          : item.status === "human"
                            ? "Awaiting operator"
                            : terminal(item.status)
                              ? statuses[item.status]
                              : "AI agent"}
                      </small>
                    </div>
                    <a
                      href={"/chat/" + item.id}
                      target="_blank"
                      rel="noreferrer"
                      className="icon launch"
                      aria-label="Open customer chat"
                      title="Open customer chat"
                    >
                      <ExternalLink size={17} />
                    </a>
                    <button
                      className="icon toggle"
                      title="Shipment details"
                      onClick={() => detail(true)}
                    >
                      <Info size={18} />
                    </button>
                    {!terminal(item.status) && (
                      <button
                        className="btn take"
                        disabled={!!working || item.status === "pending"}
                        onClick={() =>
                          action(
                            item.status !== "taken"
                              ? "take"
                              : item.reviewRequired
                                ? "reconcile"
                                : "release",
                          )
                        }
                      >
                        {item.status !== "taken" ? (
                          <Headset />
                        ) : item.reviewRequired ? (
                          <RefreshCw />
                        ) : (
                          <Bot />
                        )}
                        {item.status !== "taken"
                          ? "Take over"
                          : item.reviewRequired
                            ? "Check TMS"
                            : "Resume AI"}
                      </button>
                    )}
                  </div>
                  <Chat thread={item} key={item.id} onChange={update} />
                </section>
                <div className="detailWrap">
                  <button
                    className="icon dismiss"
                    title="Back to chat"
                    onClick={() => detail(false)}
                  >
                    <X size={18} />
                  </button>
                  <Details key={item.id} thread={item} />
                </div>
              </>
            ) : (
              <div className="empty placeholder">
                {current ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <MessagesSquare />
                )}
                {current
                  ? "Loading conversation…"
                  : "Select a shipment to view the conversation"}
                <button className="btn back" onClick={() => open(false)}>
                  <ChevronLeft /> Back to shipments
                </button>
              </div>
            )}
          </div>
        )}
      </main>
      {toast && (
        <div role="status" className="toast">
          <Check size={15} />
          {toast}
        </div>
      )}
      {modal && (
        <Dialog
          title={
            modal === "demo"
              ? "New sandbox chat"
              : modal === "filter"
                ? "Filter shipments"
                : "Using the rescue desk"
          }
          onClose={() => {
            show("");
            fail("");
          }}
        >
          {modal === "demo" ? (
            <form onSubmit={create}>
              <p>
                Start a new failed delivery in the TMS sandbox. Use fictional
                details in this shared demo.
              </p>
              <label>
                Failure reason
                <select name="reason">
                  {Object.entries(reasons).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Customer language
                <select name="lang">
                  {Object.entries(languages).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              {error && (
                <div role="alert" className="inline-error">
                  {error}
                </div>
              )}
              <button className="btn primary" disabled={!!working}>
                {working ? <LoaderCircle className="spin" /> : <Plus />}Start
                chat
              </button>
            </form>
          ) : modal === "filter" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                filter(
                  Object.fromEntries(new FormData(e.currentTarget)) as Filters,
                );
                show("");
              }}
            >
              {(Object.keys(options) as (keyof Filters)[]).map((k) => (
                <label key={k}>
                  {label[k]}
                  <select name={k} defaultValue={filters[k]}>
                    <option value="">All</option>
                    {Object.entries(options[k]).map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <div className="actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    clear();
                    show("");
                  }}
                >
                  Reset
                </button>
                <button className="btn primary">Apply filters</button>
              </div>
            </form>
          ) : (
            <>
              <p>
                Choose a shipment or start a new chat. Enter a test reply such
                as “Tomorrow evening”, then confirm the proposed slot. Use
                fictional details only.
              </p>
              <p>
                Open the customer chat in a second tab to play both roles. Take
                over to pause the agent and reply as an operator.
              </p>
              <p>
                Sync TMS imports the next page. All timestamps use India
                Standard Time. This shared sandbox contains simulated shipments.
              </p>
              <button className="btn primary" onClick={() => show("")}>
                Got it
              </button>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
