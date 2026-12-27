"use client";
import { useState, useRef, useEffect } from "react";
import {
  CheckCheck,
  Send,
  LoaderCircle,
  MessageCircle,
  Package,
  UserRound,
  Sparkles,
  LockKeyhole,
} from "lucide-react";
import {
  type Thread,
  type Summary,
  type Item,
  statuses,
  languages,
} from "../lib/view";

const time = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
export const clock = (at: string) => time.format(new Date(at)).toUpperCase();
export const dateLabel = (at: string) =>
  new Date(at).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  });
export const terminal = (s: string) =>
  ["resolved", "closed", "stopped"].includes(s);

const support = {
  en: {
    human: "Waiting for an operator",
    taken: "Operator connected",
    paused: "Automatic replies paused",
  },
  hi: {
    human: "ऑपरेटर का इंतज़ार है",
    taken: "ऑपरेटर जुड़ गए हैं",
    paused: "स्वचालित जवाब रुके हुए हैं",
  },
  hinglish: {
    human: "Operator ka intezaar hai",
    taken: "Operator jud gaye hain",
    paused: "Auto-replies ruk gaye hain",
  },
  ta: {
    human: "உதவியாளருக்காகக் காத்திருக்கிறோம்",
    taken: "உதவியாளர் இணைந்துள்ளார்",
    paused: "தானியங்கு பதில்கள் இடைநிறுத்தப்பட்டுள்ளன",
  },
};

export async function api<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  if (!res.ok)
    throw new Error(
      (await res.json().catch(() => null))?.error ??
        "Connection lost. Please retry.",
    );
  return res.json();
}
export function Avatar({ name }: { name: string }) {
  const initials = name
    .split(" ")
    .map((s) => s[0])
    .slice(0, 2)
    .join("");
  return (
    <span
      aria-hidden
      className={
        "avatar tone" +
        (Array.from(name).reduce((n, c) => n + c.charCodeAt(0), 0) % 6)
      }
    >
      {initials}
    </span>
  );
}
export function Badge({ row }: { row: Summary }) {
  return (
    <span className={"badge " + row.status}>
      <i />
      {statuses[row.status]}
    </span>
  );
}
function Bubble({ m, customer }: { m: Item; customer: boolean }) {
  const mine = customer ? m.type === "customer" : m.type !== "customer";
  return (
    <div className={"bubble " + (mine ? "mine" : "")}>
      {!customer && m.type !== "customer" && (
        <strong>
          {m.type === "agent" ? (
            <Sparkles size={13} />
          ) : (
            <UserRound size={13} />
          )}
          {m.type === "agent" ? "Relay AI" : "Operator"}
        </strong>
      )}
      <span dir="auto">
        {m.text.split("\n").map((line, i) => (
          <span key={i}>
            {i > 0 && <br />}
            {m.type === "agent" && /^https:\/\/[^\s]+$/.test(line) ? (
              <a href={line} target="_blank" rel="noreferrer">
                Open payment link ↗
              </a>
            ) : (
              line
            )}
          </span>
        ))}
      </span>
      <small>
        {clock(m.at)}
        {mine && <CheckCheck size={15} />}
      </small>
    </div>
  );
}

export function Chat({
  thread,
  onChange,
  customer = false,
}: {
  thread: Thread;
  onChange: (t: Thread) => void;
  customer?: boolean;
}) {
  const [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pane = useRef<HTMLDivElement>(null);
  const operator = thread.status === "taken" && !customer;
  const closed = terminal(thread.status);
  const labels = support[thread.lang];
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = pane.current.scrollHeight;
  }, [thread.history.length, busy]);
  useEffect(() => {
    setText("");
    setError("");
  }, [operator]);
  async function send(message: string) {
    if (!message.trim() || busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await api<Thread>("cases/" + thread.id, {
        command: operator ? "operator" : "customer",
        text: message,
      });
      onChange(result);
      setText("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const messages = thread.history.filter((m) => m.type !== "event");
  return (
    <>
      <div className="messages" role="log" ref={pane}>
        {messages.map((m, i) => (
          <div className="turn" key={i}>
            {(!i || dateLabel(messages[i - 1].at) !== dateLabel(m.at)) && (
              <div className="day">
                {dateLabel(m.at) === dateLabel(new Date().toISOString())
                  ? "Today"
                  : dateLabel(m.at)}
              </div>
            )}
            <Bubble m={m} customer={customer} />
          </div>
        ))}
        {busy && (
          <div className="typing">
            <LoaderCircle className="spin" size={15} /> Sending…
          </div>
        )}
      </div>
      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}
      {closed ? (
        <div className="locked" role="status">
          <LockKeyhole size={15} />
          {statuses[thread.status]} · Chat closed
          {customer && thread.status !== "stopped" && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => send("STOP")}
            >
              STOP messages
            </button>
          )}
        </div>
      ) : (
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          {customer &&
            (thread.status === "human" || thread.status === "taken") && (
              <div className="role" role="status">
                <UserRound />
                {labels[thread.status]} · {labels.paused}
              </div>
            )}
          {!customer && (
            <div className="role">
              {operator ? <UserRound /> : <MessageCircle />}
              {operator ? "Replying as operator" : "Customer simulator"}
              <span>
                {operator
                  ? "Automation paused"
                  : thread.status === "human"
                    ? "AI paused · Take over to reply"
                    : "Send a test reply"}
              </span>
            </div>
          )}
          <div className="sendbox">
            <input
              maxLength={1500}
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
              aria-label="Message"
              placeholder={
                customer || operator
                  ? "Type a message…"
                  : "Type a customer reply…"
              }
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={!text.trim() || busy}
            >
              <Send size={17} />
            </button>
          </div>
        </form>
      )}
    </>
  );
}
export function Customer({ id }: { id: string }) {
  const [thread, set] = useState<Thread>(),
    [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    async function refresh() {
      try {
        const t = await api<Thread>("cases/" + id);
        if (live) {
          set((prev) => (prev && prev.updated > t.updated ? prev : t));
          fail("");
        }
      } catch (e) {
        if (live) fail((e as Error).message);
      }
    }
    void refresh();
    const interval = setInterval(refresh, 5000);
    return () => {
      live = false;
      clearInterval(interval);
    };
  }, [id]);
  return (
    <main className="customer">
      <section>
        <header>
          <span className="parcel">
            <Package />
          </span>
          <div>
            <b>Dellivery</b>
            <small>
              {thread
                ? thread.brand + " · " + languages[thread.lang]
                : "Delivery support"}
            </small>
          </div>
        </header>
        {error && <div className="inline-error">{error}</div>}
        {thread ? (
          <Chat thread={thread} onChange={set} customer />
        ) : (
          <div className="empty">
            {error ? "Chat unavailable" : "Opening chat…"}
          </div>
        )}
      </section>
    </main>
  );
}
