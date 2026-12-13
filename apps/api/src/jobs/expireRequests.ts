// Every minute: lapse unpaid trip requests and refund paid ones no driver accepted in time.
import type { FastifyBaseLogger } from "fastify";
import { expireTripRequests } from "../services/tripRequests.js";

export function startRequestExpiryJob(log: FastifyBaseLogger, everyMs = 60_000) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const n = await expireTripRequests();
      if (n > 0) log.info({ closed: n }, "expired trip requests");
    } catch (err) {
      log.error(err, "request expiry job failed");
    } finally {
      running = false;
    }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
