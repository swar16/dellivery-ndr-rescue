import { useState, type ReactNode } from "react";
import {
  Package,
  Copy,
  Check,
  History,
  MessageSquare,
  PackageCheck,
  Sparkles,
  UserRound,
  Truck,
  ArrowRight,
  Hand,
  CircleAlert,
  Clock3,
  MessagesSquare,
  CircleCheck,
  LifeBuoy,
  ChartNoAxesColumn,
} from "lucide-react";
import {
  type Dashboard,
  type Thread,
  type Item,
  reasons,
  languages,
  statuses,
  outcomes,
} from "../lib/view";
import { dateLabel, clock } from "./common";

export function Metrics({ data: d }: { data?: Dashboard }) {
  const s = d?.median;
  const duration =
    s == null
      ? "—"
      : s < 60
        ? s + "s"
        : s < 3600
          ? Math.floor(s / 60) + "m"
          : Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m";
  const metrics = [
    [
      "Contacted",
      d?.contacted.toLocaleString("en-IN"),
      <MessagesSquare key="a" />,
      "Conversations started",
    ],
    [
      "Resolved",
      d?.resolved,
      <CircleCheck key="b" />,
      "Confirmed TMS outcomes, including returns",
    ],
    [
      "Rescue rate",
      d?.contacted
        ? Math.round((d.rescued / d.contacted) * 1000) / 10 + "%"
        : "—",
      <LifeBuoy key="c" />,
      "Reattempts, address updates and payment links divided by contacted cases. Delivery is unverified.",
    ],
    [
      "Median resolution",
      duration,
      <Clock3 key="d" />,
      "Time from failed attempt to confirmed TMS outcome",
    ],
  ];
  return (
    <section className="metrics">
      {metrics.map(([name, value, icon, hint], i) => (
        <div key={i} title={String(hint)} className={"metric m" + i}>
          <span>{icon}</span>
          <div>
            <div>{name}</div>
            <b>{value ?? "—"}</b>
          </div>
        </div>
      ))}
    </section>
  );
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="field">
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}
function Trail({ item: m }: { item: Item }) {
  const confirmed = m.text.startsWith("TMS confirmed");
  const Icon =
    m.type === "agent"
      ? Sparkles
      : m.type === "operator"
        ? Hand
        : m.type === "customer"
          ? MessageSquare
          : confirmed
            ? PackageCheck
            : m.text.includes("failed")
              ? CircleAlert
              : m.text.includes("TMS")
                ? Truck
                : UserRound;
  const title =
    m.type === "event"
      ? m.text
      : {
          agent: "Agent replied",
          customer: "Customer replied",
          operator: "Operator replied",
        }[m.type];
  return (
    <li className={confirmed ? "ok" : m.type}>
      <i>
        <Icon size={13} />
      </i>
      <div>
        {title}
        <small>
          {dateLabel(m.at)} · {clock(m.at)}
        </small>
      </div>
    </li>
  );
}
export function Details({ thread: t }: { thread: Thread }) {
  const [copied, copy] = useState(false);
  return (
    <aside className="details">
      <h3>
        <Package size={18} />
        Shipment details
      </h3>
      <dl>
        <Field name="AWB">
          <span className="awb">{t.awb}</span>
          <button
            className="icon"
            title="Copy AWB"
            onClick={async () => {
              await navigator.clipboard.writeText(t.awb);
              copy(true);
              setTimeout(() => copy(false), 1400);
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </Field>
        <Field name="Brand">{t.brand}</Field>
        <Field name="Destination">{t.city}</Field>
        <Field name="Payment">
          {t.payment === "COD"
            ? "₹" + t.amount.toLocaleString("en-IN") + " · COD"
            : t.payment.replaceAll("_", " ")}
        </Field>
        <Field name="Attempt">
          {t.attempt} · {dateLabel(t.attempted)}
        </Field>
      </dl>
      <div className="reason">
        <b>{reasons[t.reason]}</b>
        <p>{t.remark || "No courier note"}</p>
      </div>
      {t.outcome && (
        <div className="result">
          <PackageCheck size={16} /> {outcomes[t.outcome]} {t.next}
        </div>
      )}
      <div className="timeline">
        <h3>
          <History size={18} />
          Timeline
        </h3>
        <ol>
          {[...t.history].reverse().map((m, i) => (
            <Trail item={m} key={i} />
          ))}
        </ol>
      </div>
    </aside>
  );
}
function RescueCost({ recoveries }: { recoveries: number }) {
  const [spend, setSpend] = useState("0");
  const [lift, setLift] = useState("");
  const rupees = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
  });
  const amount = Number(spend);
  const deliveries = Number(lift);
  const validCost = spend !== "" && Number.isFinite(amount) && amount >= 0;
  const validLift =
    Number.isInteger(deliveries) && deliveries > 0 && deliveries <= recoveries;
  return (
    <section className="report">
      <h3>Cost per rescue</h3>
      <div className="costGrid">
        <label>
          Total pilot cost (₹)
          <input
            type="number"
            min="0"
            step="0.01"
            value={spend}
            onChange={(e) => setSpend(e.target.value)}
          />
        </label>
        <label>
          Extra deliveries vs control
          <input
            type="number"
            min="0"
            max={recoveries}
            placeholder="Unknown"
            value={lift}
            onChange={(e) => setLift(e.target.value)}
          />
        </label>
        <div>
          Per recovery action ({recoveries})
          <output>
            {validCost && recoveries ? rupees.format(amount / recoveries) : "—"}
          </output>
        </div>
        <div>
          Per extra delivery
          <output>
            {validCost && validLift ? rupees.format(amount / deliveries) : "—"}
          </output>
        </div>
      </div>
      <p>
        {!validCost
          ? "Enter a nonnegative cost."
          : lift && !validLift
            ? deliveries === 0
              ? "No measured delivery lift."
              : "Enter a whole number up to the recovery count."
            : validLift && amount / deliveries > 10
              ? "Above the ₹10 review threshold."
              : "The sandbox starts with ₹0 in service fees."}{" "}
        These estimates stay in this view. Use delivery scans and a comparable
        control group to measure extra deliveries.
      </p>
    </section>
  );
}

export function Analytics({
  data,
  select,
}: {
  data: Dashboard;
  select: (r: string) => void;
}) {
  function list(
    label: string,
    map: Record<string, string>,
    key: "lang" | "status" | "reason",
  ) {
    return (
      <section className="report">
        <h3>
          <ChartNoAxesColumn size={18} />
          {label}
        </h3>
        {Object.entries(map).map(([code, name]) => {
          const count = data.rows.filter((r) => r[key] === code).length;
          const pct = data.total ? (count / data.total) * 100 : 0;
          return (
            <div className="bar" key={code}>
              <div>
                {name}
                <b>{count.toLocaleString("en-IN")}</b>
              </div>
              <div>
                <div style={{ width: pct + "%" }} />
              </div>
            </div>
          );
        })}
      </section>
    );
  }
  return (
    <>
      <div className="reports">
        {list("Failure reasons", reasons, "reason")}
        {list("Conversation status", statuses, "status")}
        {list("Language", languages, "lang")}
      </div>
      <RescueCost recoveries={data.rescued} />
      <section className="report">
        <h3>How to read these metrics</h3>
        <p>
          Contacted counts cases with an opening message. Resolved includes
          every confirmed delivery action, including returns. Median resolution
          runs from the failed attempt to the confirmed update.
        </p>
        <p>
          Rescue rate tracks {data.rescued} reattempts, corrected addresses or
          prepaid links across {data.contacted} contacted shipments. A courier
          delivery scan is still needed to verify the final result.
        </p>
        <button className="btn" onClick={() => select("human")}>
          Review cases needing attention
          <ArrowRight size={15} />
        </button>
      </section>
    </>
  );
}
