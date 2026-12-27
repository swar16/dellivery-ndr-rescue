// Local alternative to the scheduled Worker. Only send credentials to loopback.
const port = Number(process.argv[2] || 3000);
const secret = process.env.JOB_SECRET;
if (!secret || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Set JOB_SECRET and pass the local port number.");
}

async function tick() {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/jobs`, {
      method: "POST",
      headers: { authorization: "Bearer " + secret },
      redirect: "error",
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error();
    const { processed, added } = await response.json();
    console.log(new Date().toISOString(), { processed, added });
  } catch {
    console.error("Scheduled run failed. Retrying on the next tick.");
  }
}

void tick();
setInterval(tick, 5 * 60_000);
