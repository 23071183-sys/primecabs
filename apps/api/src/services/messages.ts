// Messages between the customer and the driver of a rental. Only RENTAL trips with a driver have a
// chat: from when it is paid and confirmed until a few days after it ends (for things left in the car).
import type { TripRequestStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db.js";
import { conflict, notFound, tooMany } from "../errors.js";

type Side = "CUSTOMER" | "DRIVER";

/** Statuses whose chat can be read; sending also needs canSend. */
const READABLE: TripRequestStatus[] = ["ACCEPTED", "STARTED", "COMPLETED", "CANCELLED"];
/** After the trip ends, either side can still write for this long (for things left in the car). */
const AFTER_TRIP_DAYS = 3;
const MAX_PER_10_MIN = 30;

export const messageInput = z.object({ body: z.string().trim().min(1, "Type a message").max(1000, "Keep it under 1000 characters") });

async function chat(side: Side, userId: string, requestId: string) {
  const req = await prisma.tripRequest.findUnique({ where: { id: requestId }, include: { acceptedDriver: { select: { userId: true } } } });
  const own = side === "CUSTOMER" ? req?.customerId === userId : req?.acceptedDriver?.userId === userId;
  if (!req || !own || req.type !== "RENTAL" || !req.acceptedDriverId || !READABLE.includes(req.status)) throw notFound("Chat");
  const endedAt = req.completedAt ?? req.cancelledAt;
  const canSend =
    req.status === "ACCEPTED" || req.status === "STARTED" || (!!endedAt && Date.now() - endedAt.getTime() < AFTER_TRIP_DAYS * 86_400_000);
  return { req, canSend };
}

/** The whole chat, oldest first. Opening it marks the other side's messages read. */
export async function listMessages(side: Side, userId: string, requestId: string) {
  const { canSend } = await chat(side, userId, requestId);
  await prisma.requestMessage.updateMany({ where: { requestId, senderType: { not: side }, readAt: null }, data: { readAt: new Date() } });
  const rows = await prisma.requestMessage.findMany({ where: { requestId }, orderBy: { createdAt: "asc" }, take: 500 });
  return {
    canSend,
    items: rows.map((m) => ({ id: m.id, mine: m.senderType === side, body: m.body, createdAt: m.createdAt, readAt: m.readAt })),
  };
}

export async function sendMessage(side: Side, userId: string, requestId: string, body: string) {
  const { canSend } = await chat(side, userId, requestId);
  if (!canSend) throw conflict("CHAT_CLOSED", "This chat has closed");
  const recent = await prisma.requestMessage.count({ where: { requestId, senderId: userId, createdAt: { gt: new Date(Date.now() - 10 * 60_000) } } });
  if (recent >= MAX_PER_10_MIN) throw tooMany("TOO_MANY_MESSAGES", "You're sending a lot of messages. Wait a few minutes.");
  const m = await prisma.requestMessage.create({ data: { requestId, senderType: side, senderId: userId, body } });
  return { id: m.id, mine: true, body: m.body, createdAt: m.createdAt, readAt: null };
}

/** Messages from the other side not read yet (for the badge on the trip screen). */
export async function unreadMessages(side: Side, userId: string, requestId: string) {
  await chat(side, userId, requestId);
  return { count: await prisma.requestMessage.count({ where: { requestId, senderType: { not: side }, readAt: null } }) };
}
