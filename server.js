const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const FALLBACK_DATA_DIR = path.join(process.env.TMPDIR || process.env.TEMP || process.env.TMP || __dirname, "estateflow-data");

const sessions = new Map();
const storage = resolveStorage();
const DATA_DIR = storage.dataDir;
const DB_PATH = path.join(DATA_DIR, "realestate.db.json");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function testWritableDirectory(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const testFile = path.join(dataDir, `.estateflow-write-test-${process.pid}`);
  fs.writeFileSync(testFile, "ok");
  fs.unlinkSync(testFile);
}

function resolveStorage() {
  const requestedDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));

  try {
    testWritableDirectory(requestedDir);
    return {
      dataDir: requestedDir,
      mode: process.env.DATA_DIR ? "configured DATA_DIR" : "local data directory"
    };
  } catch (error) {
    const fallbackDir = path.resolve(FALLBACK_DATA_DIR);

    try {
      testWritableDirectory(fallbackDir);
      console.warn(`DATA_DIR "${requestedDir}" is not writable (${error.code || error.message}).`);
      console.warn(`Using temporary database directory "${fallbackDir}". Accounts and bookings will not survive Render restarts unless you add a persistent disk or choose a writable DATA_DIR.`);
      return {
        dataDir: fallbackDir,
        mode: "temporary fallback"
      };
    } catch (fallbackError) {
      throw new Error(`No writable database directory was found. DATA_DIR failed with "${error.message}" and fallback "${fallbackDir}" failed with "${fallbackError.message}".`);
    }
  }
}

function ensureDataDir() {
  testWritableDirectory(DATA_DIR);
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPassword(password, user) {
  if (!user || !user.passwordSalt || !user.passwordHash) return false;
  const attempted = crypto.scryptSync(password, user.passwordSalt, 64);
  const stored = Buffer.from(user.passwordHash, "hex");
  return attempted.length === stored.length && crypto.timingSafeEqual(attempted, stored);
}

function seedUser(username, password, role, displayName, email) {
  const passwordData = hashPassword(password);
  return {
    id: makeId("usr"),
    username,
    email,
    name: displayName,
    role,
    passwordHash: passwordData.hash,
    passwordSalt: passwordData.salt,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
}

function normalizeDb(db) {
  const normalized = {
    meta: db.meta && typeof db.meta === "object" ? db.meta : {},
    users: Array.isArray(db.users) ? db.users : [],
    properties: Array.isArray(db.properties) ? db.properties : [],
    viewingSlots: Array.isArray(db.viewingSlots) ? db.viewingSlots : [],
    bookings: Array.isArray(db.bookings) ? db.bookings : []
  };

  normalized.meta.createdAt = normalized.meta.createdAt || nowIso();
  normalized.meta.updatedAt = nowIso();
  normalized.meta.botVersion = Number(normalized.meta.botVersion || 1);
  normalized.meta.botRefreshedAt = normalized.meta.botRefreshedAt || null;

  for (const user of normalized.users) {
    user.id = user.id || makeId("usr");
    user.username = String(user.username || "").trim().toLowerCase();
    user.email = String(user.email || "").trim().toLowerCase();
    user.name = String(user.name || user.username || "User").trim();
    user.role = ["user", "manager", "admin", "superadmin"].includes(user.role) ? user.role : "user";
    user.createdAt = user.createdAt || nowIso();
    user.updatedAt = user.updatedAt || user.createdAt;
  }

  const seedAccounts = [
    ["demoadmin", "adminpass", "admin", "Demo Admin", "demoadmin@estateflow.local"],
    ["superadmin", "pass1234$", "superadmin", "Super Admin", "superadmin@estateflow.local"]
  ];

  for (const [username, password, role, name, email] of seedAccounts) {
    const existing = normalized.users.find((user) => user.username === username);
    if (existing) {
      const passwordData = hashPassword(password, existing.passwordSalt);
      existing.passwordHash = passwordData.hash;
      existing.passwordSalt = passwordData.salt;
      existing.role = role;
      existing.name = existing.name || name;
      existing.email = existing.email || email;
      existing.updatedAt = nowIso();
    } else {
      normalized.users.push(seedUser(username, password, role, name, email));
    }
  }

  if (!normalized.properties.length) {
    normalized.properties.push(
      {
        id: makeId("prop"),
        title: "Willow Park Townhouse",
        address: "14 Willow Lane, Sandton",
        price: "R 2,450,000",
        deposit: "Deposit feature coming soon",
        imageUrl: "https://images.unsplash.com/photo-1564013799919-ab600027ffc6?auto=format&fit=crop&w=1100&q=80",
        summary: "A bright three-bedroom home with open-plan living, secure parking, and a quiet garden patio.",
        features: ["3 beds", "2 baths", "Secure estate", "Garden patio"],
        status: "active"
      },
      {
        id: makeId("prop"),
        title: "Harbour View Apartment",
        address: "8 Dockside Road, Cape Town",
        price: "R 3,150,000",
        deposit: "Deposit feature coming soon",
        imageUrl: "https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=1100&q=80",
        summary: "A modern two-bedroom apartment with mountain light, balcony views, and concierge access.",
        features: ["2 beds", "2 baths", "Balcony", "Concierge"],
        status: "active"
      },
      {
        id: makeId("prop"),
        title: "Cedar Ridge Family Home",
        address: "33 Cedar Ridge, Pretoria East",
        price: "R 4,800,000",
        deposit: "Deposit feature coming soon",
        imageUrl: "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1100&q=80",
        summary: "A spacious family home with a pool, home office, solar backup, and generous entertainment areas.",
        features: ["4 beds", "3 baths", "Pool", "Solar backup"],
        status: "active"
      }
    );
  }

  for (const property of normalized.properties) {
    property.id = property.id || makeId("prop");
    property.title = String(property.title || "Untitled property").trim();
    property.address = String(property.address || "").trim();
    property.price = String(property.price || "Price on request").trim();
    property.deposit = String(property.deposit || "Deposit feature coming soon").trim();
    property.summary = String(property.summary || "").trim();
    property.imageUrl = String(property.imageUrl || "").trim();
    property.features = Array.isArray(property.features) ? property.features : [];
    property.status = property.status || "active";
  }

  if (!normalized.viewingSlots.length && normalized.properties.length) {
    const base = Date.now();
    const starts = [
      base - 10 * 60 * 1000,
      base + 2 * 60 * 60 * 1000,
      base + 24 * 60 * 60 * 1000,
      base + 26 * 60 * 60 * 1000,
      base + 48 * 60 * 60 * 1000
    ];

    starts.forEach((start, index) => {
      const property = normalized.properties[index % normalized.properties.length];
      normalized.viewingSlots.push({
        id: makeId("slot"),
        propertyId: property.id,
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 45 * 60 * 1000).toISOString(),
        capacity: 3,
        status: "open",
        notes: index === 0 ? "Live demo viewing slot" : "Agent-hosted viewing",
        createdAt: nowIso(),
        updatedAt: nowIso()
      });
    });
  }

  for (const slot of normalized.viewingSlots) {
    slot.id = slot.id || makeId("slot");
    slot.propertyId = slot.propertyId || normalized.properties[0]?.id || "";
    slot.startsAt = new Date(slot.startsAt || Date.now()).toISOString();
    slot.endsAt = new Date(slot.endsAt || Date.now() + 45 * 60 * 1000).toISOString();
    slot.capacity = Math.max(1, Number(slot.capacity || 3));
    slot.status = ["open", "closed", "cancelled"].includes(slot.status) ? slot.status : "open";
    slot.notes = String(slot.notes || "").trim();
    slot.createdAt = slot.createdAt || nowIso();
    slot.updatedAt = slot.updatedAt || slot.createdAt;
  }

  for (const booking of normalized.bookings) {
    booking.id = booking.id || makeId("book");
    booking.userId = booking.userId || "";
    booking.slotId = booking.slotId || "";
    booking.status = ["confirmed", "pending", "cancelled"].includes(booking.status) ? booking.status : "confirmed";
    booking.notes = String(booking.notes || "").trim();
    booking.createdAt = booking.createdAt || nowIso();
    booking.updatedAt = booking.updatedAt || booking.createdAt;
  }

  return normalized;
}

function loadDb() {
  ensureDataDir();
  if (!fs.existsSync(DB_PATH)) {
    const seeded = normalizeDb({});
    saveDb(seeded);
    return seeded;
  }

  const file = fs.readFileSync(DB_PATH, "utf8");
  const parsed = file.trim() ? JSON.parse(file) : {};
  const normalized = normalizeDb(parsed);
  saveDb(normalized);
  return normalized;
}

function saveDb(nextDb = db) {
  ensureDataDir();
  nextDb.meta.updatedAt = nowIso();
  const tempPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(nextDb, null, 2)}\n`);
  fs.renameSync(tempPath, DB_PATH);
}

let db = loadDb();

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt
  };
}

function isStaff(user) {
  return user && ["manager", "admin", "superadmin"].includes(user.role);
}

function isAdmin(user) {
  return user && ["admin", "superadmin"].includes(user.role);
}

function isSuperAdmin(user) {
  return user && user.role === "superadmin";
}

function parseCookies(header) {
  const cookies = {};
  String(header || "")
    .split(";")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .forEach((pair) => {
      const index = pair.indexOf("=");
      if (index > -1) cookies[pair.slice(0, index)] = decodeURIComponent(pair.slice(index + 1));
    });
  return cookies;
}

function getSessionUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const session = sessions.get(cookies.sessionId);
  if (!session) return null;
  const user = db.users.find((candidate) => candidate.id === session.userId);
  if (!user) {
    sessions.delete(cookies.sessionId);
    return null;
  }
  session.lastSeenAt = nowIso();
  return user;
}

function sendJson(res, status, payload, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers
  });
  res.end(JSON.stringify(payload));
}

function sendError(res, status, message) {
  sendJson(res, status, { message });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        reject(new Error("Body is too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON payload."));
      }
    });
    req.on("error", reject);
  });
}

function activeBookingsForSlot(slotId, excludingBookingId = null) {
  return db.bookings.filter((booking) => {
    return booking.slotId === slotId && booking.status !== "cancelled" && booking.id !== excludingBookingId;
  });
}

function slotAvailability(slot, excludingBookingId = null) {
  const activeBookings = activeBookingsForSlot(slot.id, excludingBookingId);
  return {
    bookedCount: activeBookings.length,
    availableCount: Math.max(0, Number(slot.capacity || 3) - activeBookings.length)
  };
}

function enrichSlot(slot) {
  const property = db.properties.find((candidate) => candidate.id === slot.propertyId);
  const availability = slotAvailability(slot);
  const starts = new Date(slot.startsAt).getTime();
  const ends = new Date(slot.endsAt).getTime();
  const current = Date.now();
  return {
    ...slot,
    property,
    bookedCount: availability.bookedCount,
    availableCount: availability.availableCount,
    isLive: current >= starts && current <= ends && slot.status === "open",
    isPast: current > ends
  };
}

function enrichBooking(booking) {
  const user = db.users.find((candidate) => candidate.id === booking.userId);
  const slot = db.viewingSlots.find((candidate) => candidate.id === booking.slotId);
  return {
    ...booking,
    user: publicUser(user),
    slot: slot ? enrichSlot(slot) : null
  };
}

function sortSlots(slots) {
  return [...slots].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
}

function dashboardPayload(user = null) {
  const enrichedSlots = sortSlots(db.viewingSlots.map(enrichSlot));
  const payload = {
    user: publicUser(user),
    meta: db.meta,
    properties: db.properties,
    viewings: enrichedSlots,
    myBookings: user
      ? db.bookings
          .filter((booking) => booking.userId === user.id)
          .map(enrichBooking)
          .sort((a, b) => new Date(a.slot?.startsAt || a.createdAt) - new Date(b.slot?.startsAt || b.createdAt))
      : []
  };

  if (isStaff(user)) {
    payload.staffBookings = db.bookings
      .map(enrichBooking)
      .sort((a, b) => new Date(a.slot?.startsAt || a.createdAt) - new Date(b.slot?.startsAt || b.createdAt));
  }

  if (isAdmin(user)) {
    payload.users = db.users.map(publicUser).sort((a, b) => a.username.localeCompare(b.username));
  }

  return payload;
}

function requireUser(req, res) {
  const user = getSessionUser(req);
  if (!user) {
    sendError(res, 401, "Please sign in first.");
    return null;
  }
  return user;
}

function requireStaff(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (!isStaff(user)) {
    sendError(res, 403, "A manager or admin role is required.");
    return null;
  }
  return user;
}

function requireAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (!isAdmin(user)) {
    sendError(res, 403, "An admin role is required.");
    return null;
  }
  return user;
}

function requireSuperAdmin(req, res) {
  const user = requireUser(req, res);
  if (!user) return null;
  if (!isSuperAdmin(user)) {
    sendError(res, 403, "A super admin role is required.");
    return null;
  }
  return user;
}

function createBooking({ userId, slotId, notes = "", createdBy = null }) {
  const user = db.users.find((candidate) => candidate.id === userId);
  if (!user) throw new Error("User was not found.");

  const slot = db.viewingSlots.find((candidate) => candidate.id === slotId);
  if (!slot) throw new Error("Viewing slot was not found.");
  if (slot.status !== "open") throw new Error("This viewing slot is not open for bookings.");

  const existing = db.bookings.find((booking) => {
    return booking.userId === userId && booking.slotId === slotId && booking.status !== "cancelled";
  });
  if (existing) throw new Error("This user is already booked for that viewing.");

  const availability = slotAvailability(slot);
  if (availability.availableCount <= 0) throw new Error("That viewing is full. Only 3 users can book each slot.");

  const booking = {
    id: makeId("book"),
    userId,
    slotId,
    status: "confirmed",
    notes: String(notes || "").trim(),
    createdBy,
    createdAt: nowIso(),
    updatedAt: nowIso()
  };
  db.bookings.push(booking);
  saveDb();
  return booking;
}

function updateBooking(booking, updates) {
  const nextSlotId = updates.slotId || booking.slotId;
  const slot = db.viewingSlots.find((candidate) => candidate.id === nextSlotId);
  if (!slot) throw new Error("Viewing slot was not found.");

  const nextStatus = updates.status || booking.status;
  if (!["confirmed", "pending", "cancelled"].includes(nextStatus)) throw new Error("Unsupported booking status.");

  if (nextStatus !== "cancelled") {
    const availability = slotAvailability(slot, booking.id);
    if (availability.availableCount <= 0) throw new Error("That viewing is full. Only 3 users can book each slot.");
  }

  booking.slotId = nextSlotId;
  booking.status = nextStatus;
  booking.notes = typeof updates.notes === "string" ? updates.notes.trim() : booking.notes;
  booking.updatedAt = nowIso();
  saveDb();
  return booking;
}

function validateSlotPayload(payload) {
  const property = db.properties.find((candidate) => candidate.id === payload.propertyId);
  if (!property) throw new Error("Choose a valid property.");

  const startsAt = new Date(payload.startsAt);
  const endsAt = new Date(payload.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
    throw new Error("Enter valid start and end times.");
  }
  if (endsAt <= startsAt) throw new Error("The end time must be after the start time.");

  const capacity = Math.max(1, Math.min(12, Number(payload.capacity || 3)));
  const status = ["open", "closed", "cancelled"].includes(payload.status) ? payload.status : "open";
  return {
    propertyId: property.id,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    capacity,
    status,
    notes: String(payload.notes || "").trim()
  };
}

function validatePropertyPayload(payload) {
  const title = String(payload.title || "").trim();
  const address = String(payload.address || "").trim();
  if (!title || !address) throw new Error("Property title and address are required.");
  return {
    title,
    address,
    price: String(payload.price || "Price on request").trim(),
    deposit: String(payload.deposit || "Deposit feature coming soon").trim(),
    imageUrl: String(payload.imageUrl || "").trim(),
    summary: String(payload.summary || "").trim(),
    features: String(payload.features || "")
      .split(",")
      .map((feature) => feature.trim())
      .filter(Boolean),
    status: ["active", "inactive"].includes(payload.status) ? payload.status : "active"
  };
}

function botReply(message, user, slotId = null) {
  const text = String(message || "").toLowerCase();
  const openSlots = sortSlots(db.viewingSlots)
    .filter((slot) => slot.status === "open" && new Date(slot.endsAt).getTime() > Date.now())
    .map(enrichSlot)
    .filter((slot) => slot.availableCount > 0)
    .slice(0, 4);

  if (slotId) {
    if (!user) {
      return {
        reply: "I can book that viewing for you after you sign in or create an account.",
        suggestedSlots: openSlots
      };
    }
    try {
      const booking = createBooking({ userId: user.id, slotId, notes: "Booked through chatbot", createdBy: "chatbot" });
      return {
        reply: "Done. Your viewing is booked and saved to the database.",
        booking: enrichBooking(booking),
        suggestedSlots: openSlots.filter((slot) => slot.id !== slotId)
      };
    } catch (error) {
      return {
        reply: error.message,
        suggestedSlots: openSlots
      };
    }
  }

  if (text.includes("deposit")) {
    return {
      reply: "Deposit payments are marked as coming soon. For now, I can help you choose a property and book a viewing slot.",
      suggestedSlots: openSlots
    };
  }

  if (text.includes("book") || text.includes("view") || text.includes("slot") || text.includes("time")) {
    return {
      reply: openSlots.length
        ? "Here are the next viewing slots with space available. Each slot allows up to 3 users."
        : "There are no open viewing slots right now. An admin can add more from the portal.",
      suggestedSlots: openSlots
    };
  }

  if (text.includes("admin") || text.includes("manager")) {
    return {
      reply: "Admins can manage users, viewings, and bookings. Managers can see upcoming bookings once an admin assigns the role.",
      suggestedSlots: openSlots
    };
  }

  return {
    reply: "I can help you compare listings, find upcoming viewing times, or book a viewing. Ask me for available slots when you are ready.",
    suggestedSlots: openSlots
  };
}

async function handleApi(req, res, url) {
  const method = req.method;
  const user = getSessionUser(req);

  if (method === "GET" && url.pathname === "/api/session") {
    sendJson(res, 200, dashboardPayload(user));
    return;
  }

  if (method === "POST" && url.pathname === "/api/register") {
    const payload = await readJson(req);
    const username = String(payload.username || "").trim().toLowerCase();
    const email = String(payload.email || "").trim().toLowerCase();
    const name = String(payload.name || username).trim();
    const password = String(payload.password || "");

    if (!/^[a-z0-9_.-]{3,30}$/.test(username)) {
      sendError(res, 400, "Username must be 3-30 characters and use letters, numbers, dots, hyphens, or underscores.");
      return;
    }
    if (!email.includes("@")) {
      sendError(res, 400, "Enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      sendError(res, 400, "Password must be at least 6 characters.");
      return;
    }
    if (db.users.some((candidate) => candidate.username === username || candidate.email === email)) {
      sendError(res, 409, "That username or email is already registered.");
      return;
    }

    const passwordData = hashPassword(password);
    const created = {
      id: makeId("usr"),
      username,
      email,
      name,
      role: "user",
      passwordHash: passwordData.hash,
      passwordSalt: passwordData.salt,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    db.users.push(created);
    saveDb();

    const sessionId = crypto.randomBytes(32).toString("hex");
    sessions.set(sessionId, { userId: created.id, createdAt: nowIso(), lastSeenAt: nowIso() });
    sendJson(res, 201, dashboardPayload(created), {
      "Set-Cookie": `sessionId=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/login") {
    const payload = await readJson(req);
    const username = String(payload.username || "").trim().toLowerCase();
    const password = String(payload.password || "");
    const found = db.users.find((candidate) => candidate.username === username || candidate.email === username);

    if (!verifyPassword(password, found)) {
      sendError(res, 401, "Username or password is incorrect.");
      return;
    }

    const sessionId = crypto.randomBytes(32).toString("hex");
    sessions.set(sessionId, { userId: found.id, createdAt: nowIso(), lastSeenAt: nowIso() });
    sendJson(res, 200, dashboardPayload(found), {
      "Set-Cookie": `sessionId=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/logout") {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.sessionId) sessions.delete(cookies.sessionId);
    sendJson(res, 200, { ok: true }, {
      "Set-Cookie": "sessionId=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/bookings") {
    const signedIn = requireUser(req, res);
    if (!signedIn) return;
    const payload = await readJson(req);
    try {
      const booking = createBooking({
        userId: signedIn.id,
        slotId: payload.slotId,
        notes: payload.notes,
        createdBy: signedIn.id
      });
      sendJson(res, 201, { booking: enrichBooking(booking), dashboard: dashboardPayload(signedIn) });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  const bookingCancelMatch = url.pathname.match(/^\/api\/bookings\/([^/]+)$/);
  if (method === "DELETE" && bookingCancelMatch) {
    const signedIn = requireUser(req, res);
    if (!signedIn) return;
    const booking = db.bookings.find((candidate) => candidate.id === bookingCancelMatch[1]);
    if (!booking) {
      sendError(res, 404, "Booking was not found.");
      return;
    }
    if (booking.userId !== signedIn.id && !isAdmin(signedIn)) {
      sendError(res, 403, "You can only cancel your own booking.");
      return;
    }
    booking.status = "cancelled";
    booking.updatedAt = nowIso();
    saveDb();
    sendJson(res, 200, { booking: enrichBooking(booking), dashboard: dashboardPayload(signedIn) });
    return;
  }

  if (method === "POST" && url.pathname === "/api/chat") {
    const payload = await readJson(req);
    sendJson(res, 200, botReply(payload.message, user, payload.slotId));
    return;
  }

  if (method === "GET" && url.pathname === "/api/admin/summary") {
    const staff = requireStaff(req, res);
    if (!staff) return;
    sendJson(res, 200, dashboardPayload(staff));
    return;
  }

  if (method === "POST" && url.pathname === "/api/admin/properties") {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const payload = await readJson(req);
    try {
      const property = {
        id: makeId("prop"),
        ...validatePropertyPayload(payload),
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      db.properties.push(property);
      saveDb();
      sendJson(res, 201, { property, dashboard: dashboardPayload(admin) });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  const propertyMatch = url.pathname.match(/^\/api\/admin\/properties\/([^/]+)$/);
  if (method === "PUT" && propertyMatch) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const property = db.properties.find((candidate) => candidate.id === propertyMatch[1]);
    if (!property) {
      sendError(res, 404, "Property was not found.");
      return;
    }
    const payload = await readJson(req);
    try {
      Object.assign(property, validatePropertyPayload(payload), { updatedAt: nowIso() });
      saveDb();
      sendJson(res, 200, { property, dashboard: dashboardPayload(admin) });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/admin/viewings") {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const payload = await readJson(req);
    try {
      const slot = {
        id: makeId("slot"),
        ...validateSlotPayload(payload),
        createdBy: admin.id,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      db.viewingSlots.push(slot);
      saveDb();
      sendJson(res, 201, { viewing: enrichSlot(slot), dashboard: dashboardPayload(admin) });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  const viewingMatch = url.pathname.match(/^\/api\/admin\/viewings\/([^/]+)$/);
  if ((method === "PUT" || method === "DELETE") && viewingMatch) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const slot = db.viewingSlots.find((candidate) => candidate.id === viewingMatch[1]);
    if (!slot) {
      sendError(res, 404, "Viewing slot was not found.");
      return;
    }
    if (method === "DELETE") {
      slot.status = "cancelled";
      slot.updatedAt = nowIso();
      saveDb();
      sendJson(res, 200, { viewing: enrichSlot(slot), dashboard: dashboardPayload(admin) });
      return;
    }
    const payload = await readJson(req);
    try {
      const next = validateSlotPayload(payload);
      const activeBookingCount = activeBookingsForSlot(slot.id).length;
      if (next.capacity < activeBookingCount) {
        throw new Error(`Capacity cannot be lower than the ${activeBookingCount} active booking(s).`);
      }
      Object.assign(slot, next, { updatedAt: nowIso() });
      saveDb();
      sendJson(res, 200, { viewing: enrichSlot(slot), dashboard: dashboardPayload(admin) });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/admin/bookings") {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const payload = await readJson(req);
    try {
      const booking = createBooking({
        userId: payload.userId,
        slotId: payload.slotId,
        notes: payload.notes,
        createdBy: admin.id
      });
      sendJson(res, 201, { booking: enrichBooking(booking), dashboard: dashboardPayload(admin) });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  const adminBookingMatch = url.pathname.match(/^\/api\/admin\/bookings\/([^/]+)$/);
  if ((method === "PUT" || method === "DELETE") && adminBookingMatch) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const booking = db.bookings.find((candidate) => candidate.id === adminBookingMatch[1]);
    if (!booking) {
      sendError(res, 404, "Booking was not found.");
      return;
    }
    if (method === "DELETE") {
      booking.status = "cancelled";
      booking.updatedAt = nowIso();
      saveDb();
      sendJson(res, 200, { booking: enrichBooking(booking), dashboard: dashboardPayload(admin) });
      return;
    }
    const payload = await readJson(req);
    try {
      updateBooking(booking, payload);
      sendJson(res, 200, { booking: enrichBooking(booking), dashboard: dashboardPayload(admin) });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  const userRoleMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (method === "PUT" && userRoleMatch) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const target = db.users.find((candidate) => candidate.id === userRoleMatch[1]);
    if (!target) {
      sendError(res, 404, "User was not found.");
      return;
    }
    const payload = await readJson(req);
    const nextRole = String(payload.role || "").trim();
    if (!["user", "manager", "admin", "superadmin"].includes(nextRole)) {
      sendError(res, 400, "Choose a valid role.");
      return;
    }
    if (["admin", "superadmin"].includes(nextRole) && !isSuperAdmin(admin)) {
      sendError(res, 403, "Only the super admin can assign admin roles.");
      return;
    }
    if (target.id === admin.id && nextRole === "user") {
      sendError(res, 400, "You cannot remove your own staff access.");
      return;
    }
    target.role = nextRole;
    target.updatedAt = nowIso();
    saveDb();
    sendJson(res, 200, { user: publicUser(target), dashboard: dashboardPayload(admin) });
    return;
  }

  if (method === "POST" && url.pathname === "/api/super/bot/refresh") {
    const superAdmin = requireSuperAdmin(req, res);
    if (!superAdmin) return;
    db.meta.botVersion = Number(db.meta.botVersion || 1) + 1;
    db.meta.botRefreshedAt = nowIso();
    saveDb();
    sendJson(res, 200, { meta: db.meta, dashboard: dashboardPayload(superAdmin) });
    return;
  }

  if (method === "GET" && url.pathname === "/api/super/export-db") {
    const superAdmin = requireSuperAdmin(req, res);
    if (!superAdmin) return;
    sendJson(res, 200, db, {
      "Content-Disposition": `attachment; filename="estateflow-db-${new Date().toISOString().slice(0, 10)}.json"`
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/super/import-db") {
    const superAdmin = requireSuperAdmin(req, res);
    if (!superAdmin) return;
    const payload = await readJson(req);
    if (!payload || typeof payload !== "object" || !Array.isArray(payload.users) || !Array.isArray(payload.properties)) {
      sendError(res, 400, "Import a valid EstateFlow database JSON file.");
      return;
    }
    try {
      db = normalizeDb(payload);
      saveDb();
      const freshSuperAdmin = db.users.find((candidate) => candidate.username === "superadmin") || db.users.find((candidate) => candidate.role === "superadmin");
      const cookies = parseCookies(req.headers.cookie);
      if (cookies.sessionId && freshSuperAdmin) {
        sessions.set(cookies.sessionId, { userId: freshSuperAdmin.id, createdAt: nowIso(), lastSeenAt: nowIso() });
      }
      sendJson(res, 200, { dashboard: dashboardPayload(freshSuperAdmin), message: "Database imported successfully." });
    } catch (error) {
      sendError(res, 400, error.message);
    }
    return;
  }

  sendError(res, 404, "API route was not found.");
}

function getMimeType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp"
  }[extension] || "application/octet-stream";
}

function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, file) => {
    if (error) {
      fs.readFile(path.join(PUBLIC_DIR, "index.html"), (indexError, indexFile) => {
        if (indexError) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(indexFile);
      });
      return;
    }
    res.writeHead(200, {
      "Content-Type": getMimeType(filePath),
      "Cache-Control": filePath.endsWith("index.html") ? "no-store" : "public, max-age=300"
    });
    res.end(file);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (error) {
    if (!res.headersSent) sendError(res, 500, error.message || "Unexpected server error.");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`EstateFlow listening on http://${HOST}:${PORT}`);
  console.log(`Database file: ${DB_PATH}`);
  console.log(`Database storage: ${storage.mode}`);
});
