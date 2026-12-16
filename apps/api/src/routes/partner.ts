// Spoke partner (fleet owner) website API: /api/v1/partner/...
import multipart from "@fastify/multipart";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { MAX_UPLOAD_BYTES } from "../adapters/storage.js";
import { indianMobile, uuid } from "../domain/validators.js";
import { badRequest, parse } from "../errors.js";
import { requirePartner } from "../plugins/auth.js";
import { requestOtp, verifyOtp } from "../services/auth.js";
import { bookingInput, cancelBooking, cancelPreview, createBooking, getTicket, quote, quoteInput } from "../services/bookings.js";
import {
  addFleetDriver,
  addFleetVehicle,
  assignVehicle,
  cancelFleetRide,
  createFleetListing,
  customerFor,
  faresInput,
  fleetDriverInput,
  fleetDriverUpdate,
  fleetRideInput,
  fleetVehicleInput,
  getFleetDriver,
  getPartnerMe,
  listFares,
  listFleetBookings,
  listFleetDrivers,
  listFleetListings,
  listFleetRequests,
  listFleetRides,
  listFleetVehicles,
  partnerBooking,
  partnerEarnings,
  partnerLogin,
  partnerOverview,
  partnerRequest,
  profileUpdate,
  publishFleetRide,
  registerInput,
  registerPartner,
  resetInput,
  resetPartnerPassword,
  setFares,
  submitFleetDriver,
  updateFleetDriver,
  updateFleetListing,
  updateFleetVehicle,
  updatePartnerProfile,
  uploadFleetDocument,
  walkInCustomer,
} from "../services/partners.js";
import { createPaymentOrder, fakeCheckout, verifyPayment } from "../services/payments.js";
import { listingInput, listingUpdate } from "../services/rentalListings.js";
import {
  cancelTripRequest,
  createRequestPaymentOrder,
  createTripRequest,
  fakeRequestCheckout,
  getCustomerRequest,
  quoteRequest,
  requestCancelPreview,
  requestInput,
  verifyRequestPayment,
} from "../services/tripRequests.js";
import { vehicleInput } from "../services/drivers.js";

const TOKEN_HOURS = "12h";
const idParam = z.object({ id: uuid });
const reasonBody = z.object({ reason: z.string().trim().min(3, "Give a reason").max(300) });
const orderBody = z.object({ orderId: z.string().min(1) });
const signatureBody = z.object({ razorpayOrderId: z.string().min(1), razorpayPaymentId: z.string().min(1), razorpaySignature: z.string().min(1) });

/** The approved partner making this request. */
const partner = async (req: FastifyRequest) => (await requirePartner(req)).partner;

export async function partnerRoutes(r: FastifyInstance) {
  await r.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 1, fields: 6 } });

  // ---- sign-up and sign-in

  /** Step 1 of sign-up, or "Forgot password": a code to the owner's phone. */
  r.post("/auth/otp/request", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const body = parse(z.object({ phone: indianMobile }), req.body);
    return requestOtp(body.phone, "partner", req.ip);
  });

  /** Step 2: the phone is verified. The token lets a new owner register, or an existing one set a new password. */
  r.post("/auth/otp/verify", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const body = parse(z.object({ phone: indianMobile, otp: z.string().regex(/^\d{4,8}$/, "Enter the code from the SMS") }), req.body);
    const { user } = await verifyOtp(body.phone, body.otp, "partner");
    const me = await getPartnerMe(user.id);
    return { token: r.jwt.sign({ sub: user.id, kind: "partner" }, { expiresIn: TOKEN_HOURS }), registered: !!me.partner, ...me };
  });

  /** Step 3: business details, email and password. The partner then waits for approval. */
  r.post("/auth/register", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { userId } = await requirePartner(req, { approved: false });
    return reply.status(201).send(await registerPartner(userId, parse(registerInput, req.body), req.ip));
  });

  r.post("/auth/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const body = parse(z.object({ email: z.string().email(), password: z.string().min(1).max(200) }), req.body);
    const p = await partnerLogin(body.email, body.password, req.ip);
    return { token: r.jwt.sign({ sub: p.userId, kind: "partner" }, { expiresIn: TOKEN_HOURS }), ...(await getPartnerMe(p.userId)) };
  });

  /** After verifying the phone again. */
  r.post("/auth/reset-password", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const { userId } = await requirePartner(req, { approved: false });
    return resetPartnerPassword(userId, parse(resetInput, req.body).password, req.ip);
  });

  // ---- profile (any status, so pending partners can see where they stand)

  r.get("/me", async (req) => getPartnerMe((await requirePartner(req, { approved: false })).userId));
  r.put("/me", async (req) => updatePartnerProfile(await partner(req), parse(profileUpdate, req.body)));

  r.get("/overview", async (req) => partnerOverview(await partner(req)));

  // ---- drivers

  r.get("/drivers", async (req) => listFleetDrivers(await partner(req)));
  r.post("/drivers", async (req, reply) => reply.status(201).send(await addFleetDriver(await partner(req), parse(fleetDriverInput, req.body))));
  r.get("/drivers/:id", async (req) => getFleetDriver(await partner(req), parse(idParam, req.params).id));
  r.put("/drivers/:id", async (req) => updateFleetDriver(await partner(req), parse(idParam, req.params).id, parse(fleetDriverUpdate, req.body)));
  r.post("/drivers/:id/submit", async (req) => submitFleetDriver(await partner(req), parse(idParam, req.params).id));

  /** multipart/form-data: driverId or vehicleId, documentTypeId, expiryDate (YYYY-MM-DD, when required), then file. */
  r.post("/documents", async (req, reply) => {
    const p = await partner(req);
    const part = await req.file();
    if (!part) throw badRequest("FILE_REQUIRED", "Choose a file to upload");
    const data = await part.toBuffer().catch(() => {
      throw badRequest("FILE_TOO_LARGE", "Files must be 5 MB or smaller");
    });
    const field = (name: string) => {
      const f = part.fields[name];
      return f && !Array.isArray(f) && f.type === "field" ? String(f.value) || undefined : undefined;
    };
    const meta = parse(
      z.object({ driverId: uuid.optional(), vehicleId: uuid.optional(), documentTypeId: uuid, expiryDate: z.coerce.date().optional() }),
      { driverId: field("driverId"), vehicleId: field("vehicleId"), documentTypeId: field("documentTypeId"), expiryDate: field("expiryDate") },
    );
    return reply.status(201).send(await uploadFleetDocument(p, meta, { data, declaredMime: part.mimetype }));
  });

  // ---- cars

  r.get("/vehicles", async (req) => listFleetVehicles(await partner(req)));
  r.post("/vehicles", async (req, reply) => reply.status(201).send(await addFleetVehicle(await partner(req), parse(fleetVehicleInput, req.body))));
  r.put("/vehicles/:id", async (req) => updateFleetVehicle(await partner(req), parse(idParam, req.params).id, parse(vehicleInput.partial(), req.body)));
  r.post("/vehicles/:id/assign", async (req) =>
    assignVehicle(await partner(req), parse(idParam, req.params).id, parse(z.object({ driverId: uuid }), req.body).driverId),
  );

  // ---- fares and rides

  r.get("/fares", async (req) => listFares(await partner(req)));
  r.put("/fares", async (req) => setFares(await partner(req), parse(faresInput, req.body)));

  r.get("/rides", async (req) => {
    const { scope } = parse(z.object({ scope: z.enum(["upcoming", "past"]).default("upcoming") }), req.query);
    return listFleetRides(await partner(req), scope);
  });
  r.post("/rides", async (req, reply) => reply.status(201).send(await publishFleetRide(await partner(req), parse(fleetRideInput, req.body))));
  r.post("/rides/:id/cancel", async (req) =>
    cancelFleetRide(await partner(req), parse(idParam, req.params).id, parse(reasonBody, req.body).reason, req.ip),
  );

  // ---- rentals

  r.get("/rental-listings", async (req) => listFleetListings(await partner(req)));
  r.post("/rental-listings", async (req, reply) => reply.status(201).send(await createFleetListing(await partner(req), parse(listingInput, req.body))));
  r.put("/rental-listings/:id", async (req) => updateFleetListing(await partner(req), parse(idParam, req.params).id, parse(listingUpdate, req.body)));

  // ---- bookings, requests, money

  r.get("/bookings", async (req) => listFleetBookings(await partner(req)));
  r.get("/requests", async (req) => listFleetRequests(await partner(req)));
  r.get("/earnings", async (req) => partnerEarnings(await partner(req)));

  // ---- booking for walk-in customers (the partner pays online, as the customer would)

  r.post("/book/seats/quote", async (req) => {
    await partner(req);
    return quote(parse(quoteInput, req.body));
  });
  r.post("/book/seats", async (req, reply) => {
    const p = await partner(req);
    const body = parse(bookingInput.extend({ customer: walkInCustomer }), req.body);
    const { customer, ...input } = body;
    const c = await customerFor(customer);
    return reply.status(201).send(await createBooking(c.id, input, p.id));
  });
  r.get("/book/seats/:id", async (req) => {
    const b = await partnerBooking(await partner(req), parse(idParam, req.params).id);
    return getTicket(b.id, b.customerId);
  });
  r.post("/book/seats/:id/pay", async (req) => {
    const b = await partnerBooking(await partner(req), parse(idParam, req.params).id);
    return createPaymentOrder(b.id, b.customerId);
  });
  r.post("/book/seats/:id/verify-payment", async (req) => {
    const b = await partnerBooking(await partner(req), parse(idParam, req.params).id);
    return verifyPayment(b.customerId, { bookingId: b.id, ...parse(signatureBody, req.body) });
  });
  /** Development only (PAYMENT_PROVIDER=fake). */
  r.post("/book/seats/:id/fake-checkout", async (req) => {
    const b = await partnerBooking(await partner(req), parse(idParam, req.params).id);
    return fakeCheckout(b.id, b.customerId, parse(orderBody, req.body).orderId);
  });
  r.get("/book/seats/:id/cancel-preview", async (req) => {
    const b = await partnerBooking(await partner(req), parse(idParam, req.params).id);
    return cancelPreview(b.id, b.customerId);
  });
  /** Cancelled for the customer: their refund follows the usual policy. */
  r.post("/book/seats/:id/cancel", async (req) => {
    const b = await partnerBooking(await partner(req), parse(idParam, req.params).id);
    return cancelBooking(b.id, { type: "CUSTOMER", id: b.customerId }, { reason: "Cancelled by the booking partner", ip: req.ip });
  });

  r.post("/book/requests/quote", async (req) => {
    await partner(req);
    return quoteRequest(parse(requestInput, req.body));
  });
  r.post("/book/requests", async (req, reply) => {
    const p = await partner(req);
    const body = parse(z.object({ customer: walkInCustomer, request: requestInput }), req.body);
    const c = await customerFor(body.customer);
    return reply.status(201).send(await createTripRequest(c.id, body.request, p.id));
  });
  r.get("/book/requests/:id", async (req) => {
    const x = await partnerRequest(await partner(req), parse(idParam, req.params).id);
    return getCustomerRequest(x.id, x.customerId);
  });
  r.post("/book/requests/:id/pay", async (req) => {
    const x = await partnerRequest(await partner(req), parse(idParam, req.params).id);
    return createRequestPaymentOrder(x.id, x.customerId);
  });
  r.post("/book/requests/:id/verify-payment", async (req) => {
    const x = await partnerRequest(await partner(req), parse(idParam, req.params).id);
    return verifyRequestPayment(x.customerId, { requestId: x.id, ...parse(signatureBody, req.body) });
  });
  /** Development only (PAYMENT_PROVIDER=fake). */
  r.post("/book/requests/:id/fake-checkout", async (req) => {
    const x = await partnerRequest(await partner(req), parse(idParam, req.params).id);
    return fakeRequestCheckout(x.id, x.customerId, parse(orderBody, req.body).orderId);
  });
  r.get("/book/requests/:id/cancel-preview", async (req) => {
    const x = await partnerRequest(await partner(req), parse(idParam, req.params).id);
    return requestCancelPreview(x.id, x.customerId);
  });
  r.post("/book/requests/:id/cancel", async (req) => {
    const x = await partnerRequest(await partner(req), parse(idParam, req.params).id);
    return cancelTripRequest(x.id, { type: "CUSTOMER", id: x.customerId }, { reason: "Cancelled by the booking partner", ip: req.ip });
  });
}
