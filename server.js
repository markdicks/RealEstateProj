const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const FALLBACK_DATA_DIR = path.join(process.env.TMPDIR || process.env.TEMP || process.env.TMP || __dirname, "estateflow-data");
const LEAD_STAGES = ["new", "warm", "hot", "nurture", "cold", "booked"];
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const OPENAI_TIMEOUT_MS = Number(process.env.OPENAI_TIMEOUT_MS || 12000);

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
    bookings: Array.isArray(db.bookings) ? db.bookings : [],
    leads: Array.isArray(db.leads) ? db.leads : []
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

  for (const lead of normalized.leads) {
    lead.id = lead.id || makeId("lead");
    lead.userId = lead.userId || null;
    lead.name = String(lead.name || "").trim();
    lead.email = String(lead.email || "").trim().toLowerCase();
    lead.phone = String(lead.phone || "").trim();
    lead.area = String(lead.area || "").trim();
    lead.propertyType = String(lead.propertyType || "").trim();
    lead.bedrooms = String(lead.bedrooms || "").trim();
    lead.budget = String(lead.budget || "").trim();
    lead.timeframe = String(lead.timeframe || "").trim();
    lead.financing = String(lead.financing || "").trim();
    lead.intent = String(lead.intent || "buy").trim();
    lead.notes = String(lead.notes || "").trim();
    lead.lastMessage = String(lead.lastMessage || "").trim();
    lead.requestedSlotId = lead.requestedSlotId || null;
    lead.bookedSlotId = lead.bookedSlotId || null;
    lead.score = Number(lead.score || 0);
    lead.qualification = lead.qualification || "New";
    lead.stage = LEAD_STAGES.includes(lead.stage) ? lead.stage : "new";
    lead.messages = Array.isArray(lead.messages) ? lead.messages.slice(-50) : [];
    lead.createdAt = lead.createdAt || nowIso();
    lead.updatedAt = lead.updatedAt || lead.createdAt;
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

function publicLead(lead) {
  if (!lead) return null;
  return {
    id: lead.id,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    area: lead.area,
    propertyType: lead.propertyType,
    bedrooms: lead.bedrooms,
    budget: lead.budget,
    timeframe: lead.timeframe,
    financing: lead.financing,
    intent: lead.intent,
    score: lead.score,
    qualification: lead.qualification,
    stage: lead.stage,
    requestedSlotId: lead.requestedSlotId,
    bookedSlotId: lead.bookedSlotId,
    updatedAt: lead.updatedAt
  };
}

function enrichLead(lead) {
  const user = db.users.find((candidate) => candidate.id === lead.userId);
  const requestedSlot = db.viewingSlots.find((candidate) => candidate.id === lead.requestedSlotId);
  const bookedSlot = db.viewingSlots.find((candidate) => candidate.id === lead.bookedSlotId);
  return {
    ...publicLead(lead),
    notes: lead.notes,
    lastMessage: lead.lastMessage,
    user: publicUser(user),
    requestedSlot: requestedSlot ? enrichSlot(requestedSlot) : null,
    bookedSlot: bookedSlot ? enrichSlot(bookedSlot) : null,
    createdAt: lead.createdAt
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
    assistant: {
      aiEnabled: Boolean(OPENAI_API_KEY),
      model: OPENAI_API_KEY ? OPENAI_MODEL : "rule-based"
    },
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
    payload.leads = db.leads
      .map(enrichLead)
      .sort((a, b) => (b.score || 0) - (a.score || 0) || new Date(b.updatedAt) - new Date(a.updatedAt));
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

function titleCase(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function cleanLeadValue(value, maxLength = 120) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function extractLeadSignals(message, user) {
  const raw = String(message || "");
  const text = raw.toLowerCase();
  const signals = {};

  const email = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (email) signals.email = email[0].toLowerCase();

  const phone = raw.match(/(?:\+?\d[\d\s().-]{7,}\d)/);
  if (phone) signals.phone = cleanLeadValue(phone[0], 40);

  const nameMatch = raw.match(/\b(?:my name is|i am|i'm|im)\s+([a-z][a-z\s'-]{1,38})/i);
  if (nameMatch) {
    const possibleName = cleanLeadValue(nameMatch[1], 50);
    if (!/(looking|buying|after|interested|ready|hoping)/i.test(possibleName)) signals.name = titleCase(possibleName);
  } else if (user?.name) {
    signals.name = user.name;
  }

  const areaNames = ["sandton", "cape town", "pretoria east", "pretoria", "johannesburg", "durban", "centurion", "midrand"];
  const knownArea = areaNames.find((area) => text.includes(area));
  if (knownArea) {
    signals.area = titleCase(knownArea);
  } else {
    const areaMatch = raw.match(/\b(?:in|near|around|close to)\s+([a-z][a-z\s-]{2,35})(?=[,.]|$|\swith\s|\sunder\s|\sfor\s|\sand\s|\sbudget\s)/i);
    if (areaMatch) signals.area = titleCase(areaMatch[1]);
  }

  const propertyTypes = [
    ["townhouse", "Townhouse"],
    ["apartment", "Apartment"],
    ["flat", "Apartment"],
    ["family home", "Family home"],
    ["house", "House"],
    ["estate", "Estate home"],
    ["investment", "Investment property"]
  ];
  const propertyType = propertyTypes.find(([keyword]) => text.includes(keyword));
  if (propertyType) signals.propertyType = propertyType[1];

  const bedrooms = raw.match(/\b([1-9])\s*(?:bed|beds|bedroom|bedrooms|bedr+o*m+s?|br)\b/i);
  if (bedrooms) signals.bedrooms = `${bedrooms[1]} bedrooms`;

  const budgetMatch =
    raw.match(/\b(?:budget|under|up to|around|spend|afford|price)\s*(?:is|of|:)?\s*(r?\s?\d+(?:[.,]\d+)?\s*(?:m|million|k|thousand)?(?:\s?-\s?r?\s?\d+(?:[.,]\d+)?\s*(?:m|million|k|thousand)?)?)/i) ||
    raw.match(/\bR\s?\d[\d\s.,]*(?:m|million|k|thousand)?\b/i);
  if (budgetMatch) signals.budget = cleanLeadValue(budgetMatch[1] || budgetMatch[0], 50).replace(/^r/i, "R");

  if (/(asap|today|tomorrow|this week|weekend|urgent|immediately|right away)/i.test(text)) {
    signals.timeframe = "ASAP / this week";
  } else if (/(next week|two weeks|2 weeks|fortnight)/i.test(text)) {
    signals.timeframe = "Next two weeks";
  } else if (/(this month|month|30 days|few weeks)/i.test(text)) {
    signals.timeframe = "This month";
  } else if (/(browsing|just looking|not sure|later|do not know|don't know|dont know|no idea|undecided|still deciding)/i.test(text)) {
    signals.timeframe = "Browsing";
  }

  if (/(cash buyer|cash|no bond)/i.test(text)) {
    signals.financing = "Cash buyer";
  } else if (/(pre[-\s]?approved|approved bond|bond approved)/i.test(text)) {
    signals.financing = "Pre-approved bond";
  } else if (/(bond|finance|loan|bank)/i.test(text)) {
    signals.financing = "Needs finance";
  }

  if (/(rent|rental)/i.test(text)) {
    signals.intent = "rent";
  } else if (/(invest|investment)/i.test(text)) {
    signals.intent = "invest";
  } else if (/(buy|purchase|deposit|viewing|view)/i.test(text)) {
    signals.intent = "buy";
  }

  return signals;
}

function findOrCreateLead(leadId, user) {
  let lead = leadId ? db.leads.find((candidate) => candidate.id === leadId) : null;

  if (!lead && user) {
    lead = db.leads
      .filter((candidate) => candidate.userId === user.id && !["booked", "cold"].includes(candidate.stage))
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
  }

  if (!lead) {
    lead = {
      id: makeId("lead"),
      userId: user?.id || null,
      name: user?.name || "",
      email: user?.email || "",
      phone: "",
      area: "",
      propertyType: "",
      bedrooms: "",
      budget: "",
      timeframe: "",
      financing: "",
      intent: "buy",
      notes: "",
      lastMessage: "",
      requestedSlotId: null,
      bookedSlotId: null,
      score: 0,
      qualification: "New",
      stage: "new",
      messages: [],
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    db.leads.push(lead);
  }

  if (user && !lead.userId) lead.userId = user.id;
  if (user?.name && !lead.name) lead.name = user.name;
  if (user?.email && !lead.email) lead.email = user.email;
  return lead;
}

function mergeLeadSignals(lead, signals) {
  for (const [key, value] of Object.entries(signals)) {
    if (value) lead[key] = cleanLeadValue(value, key === "notes" ? 500 : 120);
  }
}

function rememberLeadMessage(lead, from, text) {
  const cleanText = cleanLeadValue(text, 900);
  if (!lead || !cleanText) return;

  lead.messages.push({
    from,
    text: cleanText,
    at: nowIso()
  });
  lead.messages = lead.messages.slice(-60);
}

function finishBotReply(lead, payload) {
  if (payload?.reply) {
    rememberLeadMessage(lead, "assistant", payload.reply);
    lead.updatedAt = nowIso();
    saveDb();
  }
  return payload;
}

function scoreLead(lead) {
  let score = 10;
  if (lead.name) score += 5;
  if (lead.email || lead.phone) score += 20;
  if (lead.area) score += 10;
  if (lead.propertyType) score += 10;
  if (lead.bedrooms) score += 5;
  if (lead.budget) score += 20;
  if (lead.timeframe) score += lead.timeframe === "Browsing" ? 3 : 15;
  if (lead.financing === "Cash buyer" || lead.financing === "Pre-approved bond") score += 20;
  if (lead.financing === "Needs finance") score += 8;
  if (lead.bookedSlotId) score += 20;
  if (lead.userId) score += 5;

  lead.score = Math.min(100, score);
  lead.qualification = lead.score >= 75 ? "Hot" : lead.score >= 45 ? "Warm" : "New";

  if (lead.bookedSlotId) {
    lead.stage = "booked";
  } else if (!["nurture", "cold"].includes(lead.stage)) {
    if (lead.score >= 75) lead.stage = "hot";
    else if (lead.score >= 45) lead.stage = "warm";
    else lead.stage = "new";
  }
}

function upsertLeadFromChat({ leadId, user, message, slotId }) {
  const lead = findOrCreateLead(leadId, user);
  const signals = extractLeadSignals(message, user);
  mergeLeadSignals(lead, signals);

  if (slotId) lead.requestedSlotId = slotId;
  if (message) {
    lead.lastMessage = cleanLeadValue(message, 280);
    rememberLeadMessage(lead, "visitor", lead.lastMessage);
  }

  lead.updatedAt = nowIso();
  scoreLead(lead);
  saveDb();
  return lead;
}

function leadQuestion(lead) {
  if (lead.bedrooms && !lead.propertyType) {
    return `Great, ${lead.bedrooms}. Are you thinking apartment, townhouse, house, or are you open to anything?`;
  }
  if (lead.bedrooms && !lead.area) {
    return `Which area should I check for ${lead.bedrooms}, or should I show the closest available options first?`;
  }
  if (!lead.area || !lead.propertyType) {
    return "What area are you looking in, and what kind of place should I match you with?";
  }
  if (!lead.budget) {
    return "What budget range should I keep you inside?";
  }
  if (!lead.timeframe) {
    return "How soon are you hoping to view or buy?";
  }
  if (!lead.financing) {
    return "Are you buying cash, already pre-approved, or still sorting finance?";
  }
  if (!lead.email && !lead.phone) {
    return "What phone number or email should the agent use if a good slot opens up?";
  }
  return null;
}

function quickRepliesForLead(lead) {
  if (lead.bedrooms && !lead.propertyType) return ["Apartment", "Townhouse", "House", "Open to anything"];
  if (lead.bedrooms && !lead.area) return ["Sandton", "Cape Town", "Pretoria East", "Show available"];
  if (!lead.area || !lead.propertyType) return ["Townhouse in Sandton", "Apartment in Cape Town", "Family home in Pretoria East"];
  if (!lead.budget) return ["Under R2.5m", "Around R3m", "R4m plus"];
  if (!lead.timeframe) return ["This weekend", "This month", "Just browsing"];
  if (!lead.financing) return ["Cash buyer", "Pre-approved bond", "Need finance"];
  return ["Show viewing times", "I want to book", "Deposit info"];
}

function leadSummary(lead) {
  const bits = [
    lead.propertyType && `${lead.propertyType}`,
    lead.area && `in ${lead.area}`,
    lead.budget && `around ${lead.budget}`,
    lead.timeframe && `(${lead.timeframe})`
  ].filter(Boolean);
  return bits.length ? bits.join(" ") : "your search";
}

function openViewingSlots() {
  return sortSlots(db.viewingSlots)
    .filter((slot) => slot.status === "open" && new Date(slot.endsAt).getTime() > Date.now())
    .map(enrichSlot)
    .filter((slot) => slot.availableCount > 0)
    .slice(0, 4);
}

function isUncertainMessage(message) {
  return /\b(do not know|don't know|dont know|not sure|no idea|undecided|still deciding|anything|open to anything|show me options)\b/i.test(String(message || ""));
}

function propertySearchText(property) {
  return [
    property?.title,
    property?.address,
    property?.summary,
    ...(property?.features || [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function slotMatchesLead(slot, lead) {
  const propertyText = propertySearchText(slot.property);
  const bedroomNumber = String(lead.bedrooms || "").match(/\d+/)?.[0];

  if (bedroomNumber && !propertyText.includes(`${bedroomNumber} bed`)) return false;
  if (lead.area && !propertyText.includes(lead.area.toLowerCase())) return false;

  if (lead.propertyType) {
    const type = lead.propertyType.toLowerCase();
    const typeMatches =
      propertyText.includes(type) ||
      (type.includes("apartment") && propertyText.includes("flat")) ||
      (type.includes("family") && propertyText.includes("home")) ||
      (type.includes("house") && propertyText.includes("home"));
    if (!typeMatches) return false;
  }

  return true;
}

function suggestedSlotsForLead(lead, openSlots) {
  const matchingSlots = openSlots.filter((slot) => slotMatchesLead(slot, lead));
  return (matchingSlots.length ? matchingSlots : openSlots).slice(0, 4);
}

function conversationForAI(lead) {
  return (lead.messages || []).slice(-16).map((message) => ({
    role: message.from === "assistant" ? "assistant" : "user",
    text: message.text
  }));
}

function propertyDatasetForAI(openSlots) {
  return db.properties.map((property) => {
    const relatedSlots = openSlots
      .filter((slot) => slot.propertyId === property.id)
      .map((slot) => ({
        id: slot.id,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        availableCount: slot.availableCount,
        capacity: slot.capacity
      }));

    return {
      id: property.id,
      title: property.title,
      address: property.address,
      price: property.price,
      summary: property.summary,
      features: property.features,
      deposit: property.deposit,
      status: property.status,
      openViewingSlots: relatedSlots
    };
  });
}

function fallbackLeadReply(lead, message, openSlots) {
  const uncertain = isUncertainMessage(message);
  const hasSlots = openSlots.length > 0;

  if (uncertain && !lead.bedrooms && !lead.area && !lead.propertyType) {
    return hasSlots
      ? "No stress. We can start broad. Do you want to begin with bedrooms, budget, or just see the next available viewings?"
      : "No stress. We can start broad. Tell me bedrooms or rough budget first, and I will shape the search from there.";
  }

  if (lead.bedrooms && !lead.propertyType && !lead.area) {
    return `Yes, I can work with ${lead.bedrooms}. Do you prefer an apartment, townhouse, or house? If you are not sure, I can show the closest available options.`;
  }

  if (lead.bedrooms && !lead.area) {
    return `Good start: ${lead.bedrooms}. Which area should I check, or should I show the available viewing times first?`;
  }

  if (lead.area && !lead.propertyType) {
    return `Okay, ${lead.area}. What kind of place should I focus on there: apartment, townhouse, or house?`;
  }

  if (lead.propertyType && !lead.area) {
    return `Okay, ${lead.propertyType.toLowerCase()}. Which area should I check first?`;
  }

  if (!lead.budget) {
    return `That helps. What budget range should I keep ${leadSummary(lead)} inside?`;
  }

  if (!lead.timeframe) {
    return `Makes sense. Are you hoping to view soon, this month, or are you still browsing?`;
  }

  if (!lead.financing) {
    return "Last useful filter: are you buying cash, pre-approved, or still sorting finance?";
  }

  if (!lead.email && !lead.phone) {
    return "This looks like a decent match. What phone number or email should the agent use if a good slot opens up?";
  }

  return `Nice, I have enough to treat this as a ${lead.qualification.toLowerCase()} lead: ${leadSummary(lead)}. Pick a viewing time and I will attach the context for the agent.`;
}

function extractOpenAIText(payload) {
  if (typeof payload?.output_text === "string") return payload.output_text;
  const chunks = [];

  for (const item of payload?.output || []) {
    for (const content of item.content || []) {
      if (typeof content.text === "string") chunks.push(content.text);
    }
  }

  return chunks.join("\n").trim();
}

function parseJsonFromModel(text) {
  const cleaned = String(text || "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("The AI response was not valid JSON.");
  }
}

function sanitizeAiSignals(signals = {}) {
  const allowed = ["name", "email", "phone", "area", "propertyType", "bedrooms", "budget", "timeframe", "financing", "intent"];
  const sanitized = {};

  for (const key of allowed) {
    if (signals[key]) sanitized[key] = cleanLeadValue(signals[key], 120);
  }

  if (sanitized.email) sanitized.email = sanitized.email.toLowerCase();
  if (sanitized.name) sanitized.name = titleCase(sanitized.name);
  if (sanitized.area) sanitized.area = titleCase(sanitized.area);
  return sanitized;
}

async function askOpenAIForLeadReply({ message, user, lead, openSlots, mode = "qualify" }) {
  if (!OPENAI_API_KEY) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OPENAI_TIMEOUT_MS);

  const instructions = [
    "You are Ava, a friendly real estate lead-filtering assistant on a property viewing website.",
    "Speak like a helpful human assistant, not a form. Answer the buyer's latest question directly first, then ask at most one natural follow-up.",
    "Use the supplied property dataset and viewing slots as your source of truth. Mention specific matching properties or say when there is no exact match.",
    "Your business goal is to filter leads: identify real buyers, remove low-intent noise, and surface useful context for agents.",
    "Collect missing buyer details only when it fits the conversation: area, property type, bedrooms, budget, timeframe, finance readiness, contact details, and viewing interest.",
    "If the buyer says they are unsure, do not repeat the same question; offer easy starting points such as bedrooms, budget, or showing available viewings.",
    "If the buyer gives partial info, use it. For example, if they ask for 2 bedrooms, talk about 2-bedroom options before asking area or budget.",
    "If they ask what is available, summarize the closest available properties and viewing slots.",
    "Do not claim a booking is confirmed unless the server context says mode is booking_success.",
    "Deposit payments are coming soon; do not take payments.",
    "Never ask for passwords, ID numbers, card details, or bank details.",
    "Keep replies concise but warm: usually 1-4 short sentences.",
    "Return only JSON with this shape: {\"reply\":\"...\",\"signals\":{},\"quickReplies\":[],\"shouldShowSlots\":true|false}. Signals are any lead fields you inferred."
  ].join(" ");

  const input = {
    mode,
    visitor: {
      signedIn: Boolean(user),
      name: user?.name || "",
      email: user?.email || ""
    },
    currentLead: publicLead(lead),
    conversationHistory: conversationForAI(lead),
    latestMessage: String(message || "").slice(0, 1000),
    propertyDataset: propertyDatasetForAI(openSlots),
    availableViewingSlots: openSlots.map((slot) => ({
      id: slot.id,
      propertyId: slot.propertyId,
      property: slot.property?.title,
      address: slot.property?.address,
      price: slot.property?.price,
      features: slot.property?.features,
      startsAt: slot.startsAt,
      availableCount: slot.availableCount
    })),
    siteRules: {
      maxUsersPerViewing: 3,
      userCanOnlyBookViewings: true,
      depositFeature: "coming soon",
      leadFilteringProblem: "filter low-intent leads and surface high-fit buyers to staff"
    }
  };

  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        instructions,
        input: JSON.stringify(input)
      })
    });

    if (!response.ok) {
      const details = await response.text();
      console.warn(`OpenAI lead assistant failed (${response.status}): ${details.slice(0, 240)}`);
      return null;
    }

    const payload = await response.json();
    const parsed = parseJsonFromModel(extractOpenAIText(payload));
    const reply = cleanLeadValue(parsed.reply, 520);
    if (!reply) return null;

    return {
      reply,
      signals: sanitizeAiSignals(parsed.signals),
      quickReplies: Array.isArray(parsed.quickReplies)
        ? parsed.quickReplies.map((replyText) => cleanLeadValue(replyText, 45)).filter(Boolean).slice(0, 4)
        : [],
      shouldShowSlots: Boolean(parsed.shouldShowSlots)
    };
  } catch (error) {
    console.warn(`OpenAI lead assistant unavailable: ${error.message}`);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function botReply(message, user, options = {}) {
  const slotId = options.slotId || null;
  const lead = upsertLeadFromChat({ leadId: options.leadId, user, message, slotId });
  const text = String(message || "").toLowerCase();
  const openSlots = openViewingSlots();
  let missingQuestion = leadQuestion(lead);
  let leadPayload = publicLead(lead);
  const slotsForCurrentLead = () => suggestedSlotsForLead(lead, openSlots);

  if (slotId) {
    if (!user) {
      return finishBotReply(lead, {
        reply: `I can hold that viewing once you sign in. ${missingQuestion || "You look ready for an agent to follow up."}`,
        leadId: lead.id,
        lead: leadPayload,
        quickReplies: quickRepliesForLead(lead),
        suggestedSlots: slotsForCurrentLead()
      });
    }
    try {
      const booking = createBooking({ userId: user.id, slotId, notes: `Chat-qualified lead: ${leadSummary(lead)}`, createdBy: "chatbot" });
      lead.bookedSlotId = slotId;
      lead.userId = user.id;
      lead.updatedAt = nowIso();
      scoreLead(lead);
      saveDb();
      return finishBotReply(lead, {
        reply: `Done, I booked that viewing for you. I have you marked as a ${lead.qualification.toLowerCase()} match, so the team can focus on the right follow-up instead of guessing.`,
        leadId: lead.id,
        lead: publicLead(lead),
        booking: enrichBooking(booking),
        quickReplies: quickRepliesForLead(lead),
        suggestedSlots: slotsForCurrentLead().filter((slot) => slot.id !== slotId)
      });
    } catch (error) {
      return finishBotReply(lead, {
        reply: `${error.message} ${missingQuestion || "I can show you another slot if you want."}`,
        leadId: lead.id,
        lead: leadPayload,
        quickReplies: quickRepliesForLead(lead),
        suggestedSlots: slotsForCurrentLead()
      });
    }
  }

  if (text.includes("deposit")) {
    const ai = await askOpenAIForLeadReply({ message, user, lead, openSlots });
    if (ai?.signals) {
      mergeLeadSignals(lead, ai.signals);
      scoreLead(lead);
      lead.updatedAt = nowIso();
      saveDb();
      missingQuestion = leadQuestion(lead);
      leadPayload = publicLead(lead);
    }

    return finishBotReply(lead, {
      reply: ai?.reply || `Deposit payments are still coming soon. For now I can qualify the buyer, capture contact details, and help book a viewing. ${missingQuestion || "You have given me enough to suggest a viewing."}`,
      leadId: lead.id,
      lead: leadPayload,
      quickReplies: ai?.quickReplies?.length ? ai.quickReplies : quickRepliesForLead(lead),
      suggestedSlots: ai?.shouldShowSlots === false ? [] : slotsForCurrentLead()
    });
  }

  if (text.includes("book") || text.includes("view") || text.includes("slot") || text.includes("time")) {
    const ai = await askOpenAIForLeadReply({ message, user, lead, openSlots });
    if (ai?.signals) {
      mergeLeadSignals(lead, ai.signals);
      scoreLead(lead);
      lead.updatedAt = nowIso();
      saveDb();
      missingQuestion = leadQuestion(lead);
      leadPayload = publicLead(lead);
    }

    return finishBotReply(lead, {
      reply: ai?.reply || (openSlots.length
        ? `${missingQuestion ? `${missingQuestion} ` : ""}I found open viewing times below. Each slot can take up to 3 people.`
        : `${missingQuestion || "I have your details."} There are no open viewing slots right now, so an agent should add more from the admin portal.`),
      leadId: lead.id,
      lead: leadPayload,
      quickReplies: ai?.quickReplies?.length ? ai.quickReplies : quickRepliesForLead(lead),
      suggestedSlots: slotsForCurrentLead()
    });
  }

  if (text.includes("admin") || text.includes("manager")) {
    return finishBotReply(lead, {
      reply: "Admins and managers can now see a lead inbox with fit score, budget, timeframe, finance readiness, and the last thing the buyer said.",
      leadId: lead.id,
      lead: leadPayload,
      quickReplies: quickRepliesForLead(lead),
      suggestedSlots: slotsForCurrentLead()
    });
  }

  const ai = await askOpenAIForLeadReply({ message, user, lead, openSlots });
  if (ai?.signals) {
    mergeLeadSignals(lead, ai.signals);
    scoreLead(lead);
    lead.updatedAt = nowIso();
    saveDb();
    missingQuestion = leadQuestion(lead);
    leadPayload = publicLead(lead);
  }

  if (ai?.reply) {
    return finishBotReply(lead, {
      reply: ai.reply,
      leadId: lead.id,
      lead: leadPayload,
      quickReplies: ai.quickReplies?.length ? ai.quickReplies : quickRepliesForLead(lead),
      suggestedSlots: ai.shouldShowSlots ? slotsForCurrentLead() : []
    });
  }

  if (missingQuestion) {
    return finishBotReply(lead, {
      reply: fallbackLeadReply(lead, message, openSlots),
      leadId: lead.id,
      lead: leadPayload,
      quickReplies: quickRepliesForLead(lead),
      suggestedSlots: slotsForCurrentLead()
    });
  }

  return finishBotReply(lead, {
    reply: `Nice, I have enough to treat this as a ${lead.qualification.toLowerCase()} lead: ${leadSummary(lead)}. Pick a viewing time and I will attach the context for the agent.`,
    leadId: lead.id,
    lead: leadPayload,
    quickReplies: quickRepliesForLead(lead),
    suggestedSlots: slotsForCurrentLead()
  });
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
    sendJson(res, 200, await botReply(payload.message, user, { slotId: payload.slotId, leadId: payload.leadId }));
    return;
  }

  if (method === "GET" && url.pathname === "/api/admin/summary") {
    const staff = requireStaff(req, res);
    if (!staff) return;
    sendJson(res, 200, dashboardPayload(staff));
    return;
  }

  const leadMatch = url.pathname.match(/^\/api\/admin\/leads\/([^/]+)$/);
  if (method === "PUT" && leadMatch) {
    const staff = requireStaff(req, res);
    if (!staff) return;
    const lead = db.leads.find((candidate) => candidate.id === leadMatch[1]);
    if (!lead) {
      sendError(res, 404, "Lead was not found.");
      return;
    }
    const payload = await readJson(req);
    const nextStage = String(payload.stage || lead.stage).trim();
    if (!LEAD_STAGES.includes(nextStage)) {
      sendError(res, 400, "Choose a valid lead stage.");
      return;
    }
    lead.stage = nextStage;
    lead.notes = typeof payload.notes === "string" ? cleanLeadValue(payload.notes, 500) : lead.notes;
    lead.updatedAt = nowIso();
    saveDb();
    sendJson(res, 200, { lead: enrichLead(lead), dashboard: dashboardPayload(staff) });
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
