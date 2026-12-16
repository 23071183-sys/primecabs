import multipart from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MAX_UPLOAD_BYTES } from "../adapters/storage.js";
import { uuid } from "../domain/validators.js";
import { prisma } from "../db.js";
import { partnerBp, priceBooking } from "../domain/fare.js";
import { getSettings } from "../services/settings.js";
import { badRequest, notFound, parse } from "../errors.js";
import { requireUser } from "../plugins/auth.js";
import { listMessages, messageInput, sendMessage, unreadMessages } from "../services/messages.js";
import {
  addVehicle,
  assertNotFleet,
  getMyDriverProfile,
  profileInput,
  submitForReview,
  updateMyDriverProfile,
  updateVehicle,
  uploadDocument,
  vehicleInput,
} from "../services/drivers.js";
import { createListing, listingInput, listingUpdate, myListings, updateListing } from "../services/rentalListings.js";
import { cancelRide, createRide, driverEarnings, listDriverRides, rideInput, rideUpdate, updateRide } from "../services/rides.js";
import { boardPassenger, completeRide, dropPassenger, getDriverRide, markNoShow } from "../services/trips.js";
import {
  acceptTripRequest,
  cancelTripRequest,
  completeTripRequest,
  getDriverRequest,
  listDriverRequests,
  listOpenRequestsForDriver,
  startTripRequest,
} from "../services/tripRequests.js";

const idParam = z.object({ id: uuid });
const passengerParams = z.object({ id: uuid, pid: uuid });
const otpBody = z.object({ otp: z.string().regex(/^\d{4}$/, "Enter the 4-digit code") });

export async function driverRoutes(r: FastifyInstance) {
  await r.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 1, fields: 5 } });

  r.get("/me", async (req) => getMyDriverProfile(await requireUser(req, "driver")));

  r.put("/me", async (req) => {
    const id = await requireUser(req, "driver");
    const body = parse(profileInput, req.body);
    if (body.homeCityId || body.bankAccountNo || body.bankAccountName || body.bankIfsc || body.upiId) await assertNotFleet(id, "your town and pay");
    return updateMyDriverProfile(id, body);
  });

  r.post("/vehicles", async (req, reply) => {
    const id = await requireUser(req, "driver");
    await assertNotFleet(id, "the cars");
    return reply.status(201).send(await addVehicle(id, parse(vehicleInput, req.body)));
  });

  r.put("/vehicles/:id", async (req) => {
    const id = await requireUser(req, "driver");
    await assertNotFleet(id, "the cars");
    return updateVehicle(id, parse(idParam, req.params).id, parse(vehicleInput.partial(), req.body));
  });

  /** multipart/form-data: file, documentTypeId, vehicleId (vehicle documents), expiryDate (YYYY-MM-DD, when required). */
  r.post("/documents", async (req, reply) => {
    const id = await requireUser(req, "driver");
    const part = await req.file();
    if (!part) throw badRequest("FILE_REQUIRED", "Choose a file to upload");
    const data = await part.toBuffer().catch(() => {
      throw badRequest("FILE_TOO_LARGE", "Files must be 5 MB or smaller");
    });
    const field = (name: string) => {
      const f = part.fields[name];
      return f && !Array.isArray(f) && f.type === "field" ? String(f.value) : undefined;
    };
    const meta = parse(
      z.object({ documentTypeId: uuid, vehicleId: uuid.optional(), expiryDate: z.coerce.date().optional() }),
      { documentTypeId: field("documentTypeId"), vehicleId: field("vehicleId") || undefined, expiryDate: field("expiryDate") || undefined },
    );
    // A fleet driver uploads their own papers; the owner uploads the cars'.
    if (meta.vehicleId) await assertNotFleet(id, "the car's papers");
    return reply.status(201).send(await uploadDocument(id, meta, { data, declaredMime: part.mimetype }));
  });

  r.post("/submit", async (req) => {
    return submitForReview(await requireUser(req, "driver"));
  });

  r.get("/rides", async (req) => {
    const id = await requireUser(req, "driver");
    const { scope } = parse(z.object({ scope: z.enum(["upcoming", "past"]).default("upcoming") }), req.query);
    return listDriverRides(id, scope);
  });

  r.post("/rides", async (req, reply) => {
    const id = await requireUser(req, "driver");
    return reply.status(201).send(await createRide(id, parse(rideInput, req.body)));
  });

  r.get("/rides/:id", async (req) => getDriverRide(await requireUser(req, "driver"), parse(idParam, req.params).id));

  r.put("/rides/:id", async (req) => {
    const id = await requireUser(req, "driver");
    return updateRide(id, parse(idParam, req.params).id, parse(rideUpdate, req.body));
  });

  r.post("/rides/:id/cancel", async (req) => {
    const id = await requireUser(req, "driver");
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) }), req.body);
    return cancelRide(parse(idParam, req.params).id, { type: "DRIVER", id }, reason, req.ip);
  });

  r.post("/rides/:id/passengers/:pid/start", async (req) => {
    const id = await requireUser(req, "driver");
    const p = parse(passengerParams, req.params);
    return boardPassenger(id, p.id, p.pid, parse(otpBody, req.body).otp);
  });

  r.post("/rides/:id/passengers/:pid/end", async (req) => {
    const id = await requireUser(req, "driver");
    const p = parse(passengerParams, req.params);
    return dropPassenger(id, p.id, p.pid, parse(otpBody, req.body).otp);
  });

  r.post("/rides/:id/passengers/:pid/no-show", async (req) => {
    const id = await requireUser(req, "driver");
    const p = parse(passengerParams, req.params);
    return markNoShow(id, p.id, p.pid);
  });

  r.post("/rides/:id/complete", async (req) => completeRide(await requireUser(req, "driver"), parse(idParam, req.params).id));

  r.get("/earnings", async (req) => driverEarnings(await requireUser(req, "driver")));

  // ---- Phase 2 trip requests

  /** Open requests for the driver's home city and approved cars. */
  r.get("/requests/open", async (req) => listOpenRequestsForDriver(await requireUser(req, "driver")));

  /** Requests this driver accepted. */
  r.get("/requests", async (req) => {
    const id = await requireUser(req, "driver");
    const { scope } = parse(z.object({ scope: z.enum(["upcoming", "past"]).default("upcoming") }), req.query);
    return listDriverRequests(id, scope);
  });

  r.get("/requests/:id", async (req) => getDriverRequest(await requireUser(req, "driver"), parse(idParam, req.params).id));

  // Rental chat with the customer
  r.get("/requests/:id/messages", async (req) => listMessages("DRIVER", await requireUser(req, "driver"), parse(idParam, req.params).id));
  r.get("/requests/:id/messages/unread", async (req) => unreadMessages("DRIVER", await requireUser(req, "driver"), parse(idParam, req.params).id));
  r.post("/requests/:id/messages", async (req, reply) => {
    const userId = await requireUser(req, "driver");
    return reply.status(201).send(await sendMessage("DRIVER", userId, parse(idParam, req.params).id, parse(messageInput, req.body).body));
  });

  r.post("/requests/:id/accept", async (req) => {
    const id = await requireUser(req, "driver");
    const { vehicleId } = parse(z.object({ vehicleId: uuid }), req.body);
    return acceptTripRequest(id, parse(idParam, req.params).id, vehicleId);
  });

  r.post("/requests/:id/start", async (req) => {
    const id = await requireUser(req, "driver");
    return startTripRequest(id, parse(idParam, req.params).id, parse(otpBody, req.body).otp);
  });

  r.post("/requests/:id/complete", async (req) => {
    const id = await requireUser(req, "driver");
    return completeTripRequest(id, parse(idParam, req.params).id, parse(otpBody, req.body).otp);
  });

  r.post("/requests/:id/cancel", async (req) => {
    const id = await requireUser(req, "driver");
    const { reason } = parse(z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) }), req.body);
    return cancelTripRequest(parse(idParam, req.params).id, { type: "DRIVER", id }, { reason, ip: req.ip });
  });

  // ---- Rental listings: the driver's car, with them driving, for rent at their own price per day
  r.get("/rental-listings", async (req) => myListings(await requireUser(req, "driver")));
  r.post("/rental-listings", async (req, reply) => {
    const userId = await requireUser(req, "driver");
    await assertNotFleet(userId, "rentals");
    return reply.status(201).send(await createListing(userId, parse(listingInput, req.body)));
  });
  r.put("/rental-listings/:id", async (req) => {
    const userId = await requireUser(req, "driver");
    await assertNotFleet(userId, "rentals");
    return updateListing(userId, parse(idParam, req.params).id, parse(listingUpdate, req.body));
  });

  /** Admin's reference seat fare for a route and one of the driver's vehicles, shown while publishing. */
  r.get("/reference-fare", async (req) => {
    const userId = await requireUser(req, "driver");
    const q = parse(z.object({ routeId: uuid, vehicleId: uuid, seatFare: z.coerce.number().int().positive().max(10_000_000).optional() }), req.query);
    const vehicle = await prisma.vehicle.findFirst({ where: { id: q.vehicleId, driver: { userId } }, include: { vehicleType: true, partner: { select: { commissionBp: true } } } });
    if (!vehicle) throw notFound("Vehicle");
    const fare = await prisma.routeFare.findUnique({ where: { routeId_vehicleTypeId: { routeId: q.routeId, vehicleTypeId: vehicle.vehicleTypeId } } });
    // A fleet car runs at its owner's fare; the driver can't change it.
    const fleetFare = vehicle.partnerId
      ? await prisma.partnerFare.findUnique({ where: { partnerId_routeId_vehicleTypeId: { partnerId: vehicle.partnerId, routeId: q.routeId, vehicleTypeId: vehicle.vehicleTypeId } } })
      : null;
    // What the driver keeps from one seat at the proposed fare, using the same pricing code as bookings.
    const seatFare = vehicle.partnerId ? fleetFare?.seatFare : (q.seatFare ?? fare?.referenceSeatFare);
    const settings = await getSettings();
    const estimate = seatFare
      ? priceBooking({ seatFare, seats: 1, pickupExtra: 0, dropExtra: 0, plateType: vehicle.plateType, gst: settings.gst, commission: settings.commission, partnerCommissionBp: partnerBp(vehicle) })
      : null;
    return {
      referenceSeatFare: fare?.referenceSeatFare ?? null,
      // Fares in this range go live without review; null when the admin hasn't set one.
      fareRange: fare && fare.maxSeatFare > 0 ? { min: fare.minSeatFare, max: fare.maxSeatFare } : null,
      passengerSeats: vehicle.vehicleType.passengerSeats,
      // Fleet cars only: the owner's seat fare, or null when they haven't set one for this route.
      fleetSeatFare: vehicle.partnerId ? (fleetFare?.seatFare ?? null) : undefined,
      perSeat: estimate && { customerPays: estimate.total, gst: estimate.gstAmount, commission: estimate.commissionAmount, commissionPercent: estimate.commissionRateBp / 100, driverEarns: estimate.driverEarning },
    };
  });
}
