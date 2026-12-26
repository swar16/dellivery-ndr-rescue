import Desk from "./desk";
import { dashboard } from "../lib/inbox";
import { loadCase, present } from "../lib/cases";

export const dynamic = "force-dynamic";
export default async function Page() {
  try {
    const data = await dashboard();
    const first = data.rows.find((r) => r.status === "active") ?? data.rows[0];
    const thread = first ? present(await loadCase(first.id)) : undefined;
    return <Desk initial={data} selected={thread} />;
  } catch {
    return <Desk />;
  }
}
