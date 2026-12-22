/**
 * Order lifecycle simulator. Status is a pure function of time, so there is no
 * background worker and nothing to lose on restart.
 *
 *   minute 0-1                PLACED
 *   minute 1-2                ACCEPTED
 *   next ETA/2 minutes        PREPARING
 *   next ETA/2 minutes        OUT_FOR_DELIVERY
 *   after that                DELIVERED
 *
 * "Minutes" are simulated minutes: elapsed real time multiplied by SIM_SPEED.
 * CANCELLED is stored explicitly (cancelledAt) and only possible early on.
 */
import { config } from "./config";

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderTimes {
  placedAt: Date;
  etaMinutes: number;
  cancelledAt?: Date | null;
}

export interface LiveStatus {
  status: OrderStatus;
  elapsedSimMinutes: number;
  /** Simulated minutes until delivery; 0 once delivered or cancelled. */
  minutesRemaining: number;
}

export const PLACED_MINUTES = 1;
export const ACCEPTED_UNTIL_MINUTES = 2;

export function computeStatus(order: OrderTimes, now: Date = new Date(), speed: number = config.simSpeed()): LiveStatus {
  const elapsed = Math.max(0, ((now.getTime() - order.placedAt.getTime()) / 60000) * speed);
  const total = ACCEPTED_UNTIL_MINUTES + order.etaMinutes;
  const remaining = Math.max(0, Math.ceil(total - elapsed));

  if (order.cancelledAt) return { status: "CANCELLED", elapsedSimMinutes: elapsed, minutesRemaining: 0 };

  const half = order.etaMinutes / 2;
  let status: OrderStatus;
  if (elapsed < PLACED_MINUTES) status = "PLACED";
  else if (elapsed < ACCEPTED_UNTIL_MINUTES) status = "ACCEPTED";
  else if (elapsed < ACCEPTED_UNTIL_MINUTES + half) status = "PREPARING";
  else if (elapsed < total) status = "OUT_FOR_DELIVERY";
  else status = "DELIVERED";

  return { status, elapsedSimMinutes: elapsed, minutesRemaining: status === "DELIVERED" ? 0 : remaining };
}

export function isCancellable(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}
