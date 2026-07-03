const app = document.querySelector("#app");
const topActions = document.querySelector("#topActions");
const toast = document.querySelector("#toast");

const state = {
  dashboard: null,
  authMode: "login",
  editingSlotId: null,
  editingBookingId: null,
  editingPropertyId: null,
  chatOpen: true,
  leadId: window.localStorage.getItem("estateflowLeadId") || null,
  currentLead: null,
  chat: [
    {
      from: "bot",
      text: "Hey, I am Ava. I will help you find a viewing that actually fits. If you are not sure yet, start with bedrooms, budget, or the kind of place you like."
    }
  ],
  chatSuggestions: [],
  chatQuickReplies: ["2 bedrooms", "Under R2.5m", "Show me options"]
};

const fmtDate = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit"
});

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.className = `toast${isError ? " error" : ""}`;
  toast.hidden = false;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3600);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options,
    body: options.body && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(data.message || "Request failed.");
  return data;
}

function isStaff() {
  return ["manager", "admin", "superadmin"].includes(state.dashboard?.user?.role);
}

function isAdmin() {
  return ["admin", "superadmin"].includes(state.dashboard?.user?.role);
}

function isSuperAdmin() {
  return state.dashboard?.user?.role === "superadmin";
}

function isOpenFutureSlot(slot) {
  return slot.status === "open" && !slot.isPast;
}

function upcomingSlots() {
  return (state.dashboard?.viewings || []).filter(isOpenFutureSlot);
}

function liveSlot() {
  return (state.dashboard?.viewings || []).find((slot) => slot.isLive);
}

function slotLabel(slot) {
  return `${fmtDate.format(new Date(slot.startsAt))} - ${fmtDate.format(new Date(slot.endsAt))}`;
}

function leadLabel(lead) {
  if (!lead) return "New";
  return `${lead.qualification || "New"} - ${lead.score || 0}%`;
}

function leadClass(lead) {
  const qualification = String(lead?.qualification || "new").toLowerCase();
  if (qualification === "hot") return "hot";
  if (qualification === "warm") return "warm";
  return "new";
}

function updateDashboard(nextDashboard) {
  if (nextDashboard) state.dashboard = nextDashboard;
  render();
}

async function refreshDashboard() {
  state.dashboard = await api("/api/session");
  render();
}

function renderTopActions() {
  const user = state.dashboard?.user;
  if (!user) {
    topActions.innerHTML = `
      <button class="btn small" data-auth-mode="login">Sign in</button>
      <button class="btn small primary" data-auth-mode="register">Create account</button>
    `;
    return;
  }

  topActions.innerHTML = `
    <span class="pill">${escapeHtml(user.role)}</span>
    <span class="muted">${escapeHtml(user.name || user.username)}</span>
    <button class="btn small" data-action="logout">Log out</button>
  `;
}

function renderLivePanel() {
  const live = liveSlot();
  const upcoming = upcomingSlots();
  const bookings = state.dashboard?.staffBookings || state.dashboard?.myBookings || [];
  const next = upcoming[0];

  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Live dashboard</p>
          <h1>Viewing control room</h1>
          <p>Track the active viewing, upcoming times, booked places, and your saved viewing requests.</p>
        </div>
        <span class="pill">${escapeHtml(state.dashboard?.assistant?.aiEnabled ? `AI on: ${state.dashboard.assistant.model}` : "Rule-based bot")}</span>
      </div>

      <div class="live-card">
        <div>
          <span class="pill dark">${live ? "Live now" : "No live viewing"}</span>
          <h2>${escapeHtml(live?.property?.title || next?.property?.title || "Next viewing slot")}</h2>
          <p>${escapeHtml(live ? slotLabel(live) : next ? `Next up: ${slotLabel(next)}` : "Admins can add new viewing slots from the portal.")}</p>
        </div>
        <button class="btn primary" ${live && live.availableCount > 0 && state.dashboard?.user ? "" : "disabled"} data-book-slot="${escapeHtml(live?.id || "")}">
          Book live viewing
        </button>
      </div>

      <div class="stats-row">
        <div class="stat-tile">
          <span>Upcoming viewings</span>
          <strong>${upcoming.length}</strong>
        </div>
        <div class="stat-tile">
          <span>Saved bookings</span>
          <strong>${bookings.filter((booking) => booking.status !== "cancelled").length}</strong>
        </div>
        <div class="stat-tile">
          <span>Max users per slot</span>
          <strong>3</strong>
        </div>
      </div>
    </section>
  `;
}

function renderSlotsForProperty(property) {
  const slots = upcomingSlots().filter((slot) => slot.propertyId === property.id).slice(0, 3);
  if (!slots.length) return `<div class="empty-state">No open viewings for this property yet.</div>`;

  return `
    <ul class="slot-list">
      ${slots
        .map(
          (slot) => `
        <li class="slot-row">
          <div>
            <strong>${escapeHtml(slotLabel(slot))}</strong>
            <small>${slot.availableCount} of ${slot.capacity} places left</small>
          </div>
          <button class="btn small primary" data-book-slot="${escapeHtml(slot.id)}" ${slot.availableCount <= 0 || !state.dashboard?.user ? "disabled" : ""}>
            ${state.dashboard?.user ? "Book" : "Sign in"}
          </button>
        </li>
      `
        )
        .join("")}
    </ul>
  `;
}

function renderProperties() {
  const properties = state.dashboard?.properties || [];
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Properties</p>
          <h2>Available homes</h2>
          <p>Choose a viewing time. Booking is live now, while deposit payments are marked as coming soon.</p>
        </div>
      </div>
      <div class="property-grid">
        ${properties
          .map(
            (property) => `
          <article class="property-card">
            <img src="${escapeHtml(property.imageUrl)}" alt="${escapeHtml(property.title)}">
            <div class="property-body">
              <div>
                <h3>${escapeHtml(property.title)}</h3>
                <p>${escapeHtml(property.address)}</p>
              </div>
              <strong>${escapeHtml(property.price)}</strong>
              <p>${escapeHtml(property.summary)}</p>
              <ul class="feature-list">
                ${(property.features || []).map((feature) => `<li>${escapeHtml(feature)}</li>`).join("")}
              </ul>
              <span class="pill warn">${escapeHtml(property.deposit || "Deposit feature coming soon")}</span>
              ${renderSlotsForProperty(property)}
            </div>
          </article>
        `
          )
          .join("")}
      </div>
    </section>
  `;
}

function renderMyBookings() {
  const bookings = state.dashboard?.myBookings || [];
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">My bookings</p>
          <h2>Saved viewing slots</h2>
        </div>
      </div>
      ${
        bookings.length
          ? `<ul class="booking-list">
              ${bookings
                .map(
                  (booking) => `
                <li class="booking-row">
                  <div>
                    <strong>${escapeHtml(booking.slot?.property?.title || "Property removed")}</strong>
                    <small>${escapeHtml(booking.slot ? slotLabel(booking.slot) : "Slot removed")} - ${escapeHtml(booking.status)}</small>
                  </div>
                  <button class="btn small" data-cancel-booking="${escapeHtml(booking.id)}" ${booking.status === "cancelled" ? "disabled" : ""}>Cancel</button>
                </li>
              `
                )
                .join("")}
            </ul>`
          : `<div class="empty-state">Your bookings will appear here after you reserve a viewing.</div>`
      }
    </section>
  `;
}

function renderAuthPanel() {
  const user = state.dashboard?.user;
  if (user) {
    return `
      <section class="auth-panel">
        <div class="panel-head">
          <div>
            <p class="kicker">Signed in</p>
            <h3>${escapeHtml(user.name || user.username)}</h3>
            <p>${escapeHtml(user.email)} - ${escapeHtml(user.role)}</p>
          </div>
        </div>
        <button class="btn" data-action="logout">Log out</button>
      </section>
    `;
  }

  const isLogin = state.authMode === "login";
  return `
    <section class="auth-panel" id="account">
      <div class="auth-tabs">
        <button class="${isLogin ? "active" : ""}" data-auth-mode="login">Sign in</button>
        <button class="${!isLogin ? "active" : ""}" data-auth-mode="register">Register</button>
      </div>
      <form data-form="${isLogin ? "login" : "register"}" class="form-grid">
        ${
          isLogin
            ? ""
            : `
          <div class="field full">
            <label for="name">Full name</label>
            <input id="name" name="name" autocomplete="name" required>
          </div>
          <div class="field full">
            <label for="email">Email</label>
            <input id="email" name="email" type="email" autocomplete="email" required>
          </div>
        `
        }
        <div class="field full">
          <label for="username">${isLogin ? "Username or email" : "Username"}</label>
          <input id="username" name="username" autocomplete="username" required>
        </div>
        <div class="field full">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="${isLogin ? "current-password" : "new-password"}" required>
        </div>
        <button class="btn primary field full" type="submit">${isLogin ? "Sign in" : "Create account"}</button>
      </form>
      <p class="muted">Demo admin: demoadmin / adminpass. Super admin: superadmin / pass1234$.</p>
    </section>
  `;
}

function renderChatPanel() {
  const lead = state.currentLead;
  const score = Math.max(0, Math.min(100, Number(lead?.score || 0)));
  return `
    <div class="chat-overlay ${state.chatOpen ? "open" : "collapsed"}">
      <button class="chat-launcher" data-action="toggle-chat" aria-expanded="${state.chatOpen ? "true" : "false"}">
        <span class="launcher-dot"></span>
        <span>Ava lead filter</span>
        <strong>${escapeHtml(leadLabel(lead))}</strong>
      </button>
      <section class="chat-panel lead-chat" aria-label="Ava lead filter">
        <div class="chat-head">
          <div>
            <p class="kicker">Lead filter</p>
            <h3>Ava</h3>
          </div>
          <button class="btn small" data-action="toggle-chat" type="button">Hide</button>
        </div>
        <div class="lead-meter ${leadClass(lead)}">
          <div>
            <span>Buyer fit</span>
            <strong>${escapeHtml(leadLabel(lead))}</strong>
          </div>
          <div class="meter-track"><span style="width: ${score}%"></span></div>
        </div>
        <div class="chat-log" id="chatLog">
          ${state.chat.map((message) => `<div class="message ${message.from}">${escapeHtml(message.text)}</div>`).join("")}
        </div>
        <div class="chat-suggestions">
          ${state.chatQuickReplies
            .map((prompt) => `<button class="btn small subtle" data-chat-prompt="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`)
            .join("")}
          ${state.chatSuggestions
            .map(
              (slot) => `
            <button class="btn small subtle" data-chat-book-slot="${escapeHtml(slot.id)}">
              ${escapeHtml(slot.property?.title || "Viewing")} - ${escapeHtml(fmtDate.format(new Date(slot.startsAt)))}
            </button>
          `
            )
            .join("")}
        </div>
        <form class="chat-input" data-form="chat">
          <input name="message" aria-label="Chat message" placeholder="Tell Ava what you need">
          <button class="btn primary" type="submit">Send</button>
        </form>
      </section>
    </div>
  `;
}

function datetimeLocalValue(value) {
  const date = value ? new Date(value) : new Date(Date.now() + 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function renderSlotForm() {
  if (!isAdmin()) return "";
  const properties = state.dashboard?.properties || [];
  const slot = state.dashboard?.viewings?.find((candidate) => candidate.id === state.editingSlotId);
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">${slot ? "Edit viewing" : "Create viewing"}</p>
          <h3>${slot ? "Update viewing time" : "New viewing slot"}</h3>
        </div>
      </div>
      <form class="form-grid" data-form="slot">
        <input type="hidden" name="id" value="${escapeHtml(slot?.id || "")}">
        <div class="field full">
          <label>Property</label>
          <select name="propertyId" required>
            ${properties.map((property) => `<option value="${escapeHtml(property.id)}" ${property.id === slot?.propertyId ? "selected" : ""}>${escapeHtml(property.title)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label>Starts</label>
          <input name="startsAt" type="datetime-local" value="${escapeHtml(datetimeLocalValue(slot?.startsAt))}" required>
        </div>
        <div class="field">
          <label>Ends</label>
          <input name="endsAt" type="datetime-local" value="${escapeHtml(datetimeLocalValue(slot?.endsAt || Date.now() + 105 * 60 * 1000))}" required>
        </div>
        <div class="field">
          <label>Capacity</label>
          <input name="capacity" type="number" min="1" max="12" value="${escapeHtml(slot?.capacity || 3)}" required>
        </div>
        <div class="field">
          <label>Status</label>
          <select name="status">
            ${["open", "closed", "cancelled"].map((status) => `<option value="${status}" ${status === (slot?.status || "open") ? "selected" : ""}>${status}</option>`).join("")}
          </select>
        </div>
        <div class="field full">
          <label>Notes</label>
          <textarea name="notes">${escapeHtml(slot?.notes || "")}</textarea>
        </div>
        <div class="inline-actions field full">
          <button class="btn primary" type="submit">${slot ? "Save viewing" : "Create viewing"}</button>
          ${slot ? `<button class="btn" type="button" data-action="clear-slot-edit">Cancel edit</button>` : ""}
        </div>
      </form>
    </section>
  `;
}

function renderPropertyForm() {
  if (!isAdmin()) return "";
  const property = state.dashboard?.properties?.find((candidate) => candidate.id === state.editingPropertyId);
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">${property ? "Edit property" : "Create property"}</p>
          <h3>${property ? "Update listing" : "New listing"}</h3>
        </div>
      </div>
      <form class="form-grid" data-form="property">
        <input type="hidden" name="id" value="${escapeHtml(property?.id || "")}">
        <div class="field">
          <label>Title</label>
          <input name="title" value="${escapeHtml(property?.title || "")}" required>
        </div>
        <div class="field">
          <label>Price</label>
          <input name="price" value="${escapeHtml(property?.price || "")}">
        </div>
        <div class="field full">
          <label>Address</label>
          <input name="address" value="${escapeHtml(property?.address || "")}" required>
        </div>
        <div class="field full">
          <label>Image URL</label>
          <input name="imageUrl" value="${escapeHtml(property?.imageUrl || "")}">
        </div>
        <div class="field full">
          <label>Summary</label>
          <textarea name="summary">${escapeHtml(property?.summary || "")}</textarea>
        </div>
        <div class="field">
          <label>Features</label>
          <input name="features" value="${escapeHtml((property?.features || []).join(", "))}">
        </div>
        <div class="field">
          <label>Status</label>
          <select name="status">
            ${["active", "inactive"].map((status) => `<option value="${status}" ${status === (property?.status || "active") ? "selected" : ""}>${status}</option>`).join("")}
          </select>
        </div>
        <div class="inline-actions field full">
          <button class="btn primary" type="submit">${property ? "Save property" : "Create property"}</button>
          ${property ? `<button class="btn" type="button" data-action="clear-property-edit">Cancel edit</button>` : ""}
        </div>
      </form>
    </section>
  `;
}

function renderBookingForm() {
  if (!isAdmin()) return "";
  const users = (state.dashboard?.users || []).filter((user) => user.role !== "superadmin");
  const slots = upcomingSlots();
  const booking = state.dashboard?.staffBookings?.find((candidate) => candidate.id === state.editingBookingId);
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">${booking ? "Edit booking" : "Create booking"}</p>
          <h3>${booking ? "Modify saved booking" : "Add user to a viewing"}</h3>
        </div>
      </div>
      <form class="form-grid" data-form="admin-booking">
        <input type="hidden" name="id" value="${escapeHtml(booking?.id || "")}">
        ${
          booking
            ? ""
            : `
          <div class="field">
            <label>User</label>
            <select name="userId" required>
              ${users.map((user) => `<option value="${escapeHtml(user.id)}">${escapeHtml(user.username)} (${escapeHtml(user.role)})</option>`).join("")}
            </select>
          </div>
        `
        }
        <div class="field">
          <label>Viewing</label>
          <select name="slotId" required>
            ${(booking?.slot ? [booking.slot, ...slots.filter((slot) => slot.id !== booking.slot.id)] : slots)
              .map((slot) => `<option value="${escapeHtml(slot.id)}" ${slot.id === booking?.slotId ? "selected" : ""}>${escapeHtml(slot.property?.title || "Viewing")} - ${escapeHtml(fmtDate.format(new Date(slot.startsAt)))}</option>`)
              .join("")}
          </select>
        </div>
        ${
          booking
            ? `
          <div class="field">
            <label>Status</label>
            <select name="status">
              ${["confirmed", "pending", "cancelled"].map((status) => `<option value="${status}" ${status === booking.status ? "selected" : ""}>${status}</option>`).join("")}
            </select>
          </div>
        `
            : ""
        }
        <div class="field full">
          <label>Notes</label>
          <textarea name="notes">${escapeHtml(booking?.notes || "")}</textarea>
        </div>
        <div class="inline-actions field full">
          <button class="btn primary" type="submit">${booking ? "Save booking" : "Create booking"}</button>
          ${booking ? `<button class="btn" type="button" data-action="clear-booking-edit">Cancel edit</button>` : ""}
        </div>
      </form>
    </section>
  `;
}

function renderLeadInbox() {
  if (!isStaff()) return "";
  const leads = state.dashboard?.leads || [];
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Lead filter</p>
          <h2>Buyer inbox</h2>
          <p>Sorted by fit so the team can focus on buyers with budget, urgency, finance readiness, and contact details.</p>
        </div>
      </div>
      ${
        leads.length
          ? `<div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Fit</th>
                    <th>Buyer</th>
                    <th>Search</th>
                    <th>Readiness</th>
                    <th>Last message</th>
                    <th>Stage</th>
                  </tr>
                </thead>
                <tbody>
                  ${leads
                    .map(
                      (lead) => `
                    <tr>
                      <td><span class="lead-score ${leadClass(lead)}">${escapeHtml(leadLabel(lead))}</span></td>
                      <td>
                        <strong>${escapeHtml(lead.name || lead.user?.username || "Unknown buyer")}</strong>
                        <small>${escapeHtml(lead.email || lead.phone || "No contact yet")}</small>
                      </td>
                      <td>
                        ${escapeHtml([lead.propertyType, lead.bedrooms, lead.area && `in ${lead.area}`, lead.budget && `around ${lead.budget}`].filter(Boolean).join(" ") || "Still qualifying")}
                      </td>
                      <td>${escapeHtml([lead.timeframe, lead.financing].filter(Boolean).join(" - ") || "Not captured")}</td>
                      <td>${escapeHtml(lead.lastMessage || "No chat message")}</td>
                      <td>
                        <div class="inline-actions">
                          <select data-lead-stage="${escapeHtml(lead.id)}">
                            ${["new", "warm", "hot", "nurture", "cold", "booked"]
                              .map((stage) => `<option value="${stage}" ${stage === lead.stage ? "selected" : ""}>${stage}</option>`)
                              .join("")}
                          </select>
                          <button class="btn small" data-save-lead="${escapeHtml(lead.id)}">Save</button>
                        </div>
                      </td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state">Qualified buyer leads will appear here after visitors chat with Ava.</div>`
      }
    </section>
  `;
}

function renderStaffBookings() {
  if (!isStaff()) return "";
  const bookings = state.dashboard?.staffBookings || [];
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Staff dashboard</p>
          <h2>Upcoming bookings</h2>
          <p>${isAdmin() ? "Admins can edit bookings and viewing times." : "Managers can view upcoming bookings assigned by admins."}</p>
        </div>
      </div>
      ${
        bookings.length
          ? `<div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Property</th>
                    <th>Viewing time</th>
                    <th>User</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${bookings
                    .map(
                      (booking) => `
                    <tr>
                      <td>${escapeHtml(booking.slot?.property?.title || "Property removed")}</td>
                      <td>${escapeHtml(booking.slot ? slotLabel(booking.slot) : "Slot removed")}</td>
                      <td>${escapeHtml(booking.user?.username || "Unknown user")}</td>
                      <td><span class="pill ${booking.status === "cancelled" ? "danger" : ""}">${escapeHtml(booking.status)}</span></td>
                      <td>
                        ${
                          isAdmin()
                            ? `<div class="inline-actions">
                                <button class="btn small" data-edit-booking="${escapeHtml(booking.id)}">Edit</button>
                                <button class="btn small danger" data-admin-cancel-booking="${escapeHtml(booking.id)}">Cancel</button>
                              </div>`
                            : `<span class="muted">View only</span>`
                        }
                      </td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<div class="empty-state">No bookings have been saved yet.</div>`
      }
    </section>
  `;
}

function renderAdminViewings() {
  if (!isAdmin()) return "";
  const slots = state.dashboard?.viewings || [];
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Admin portal</p>
          <h2>Viewing slots</h2>
          <p>Create, edit, close, or cancel live and upcoming viewing times.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Property</th>
              <th>Time</th>
              <th>Booked</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${slots
              .map(
                (slot) => `
              <tr>
                <td>${escapeHtml(slot.property?.title || "Property removed")}</td>
                <td>${escapeHtml(slotLabel(slot))}</td>
                <td>${slot.bookedCount}/${slot.capacity}</td>
                <td><span class="pill ${slot.status === "cancelled" ? "danger" : ""}">${escapeHtml(slot.status)}</span></td>
                <td>
                  <div class="inline-actions">
                    <button class="btn small" data-edit-slot="${escapeHtml(slot.id)}">Edit</button>
                    <button class="btn small danger" data-cancel-slot="${escapeHtml(slot.id)}">Cancel</button>
                  </div>
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderAdminProperties() {
  if (!isAdmin()) return "";
  const properties = state.dashboard?.properties || [];
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Listings</p>
          <h2>Property management</h2>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Address</th>
              <th>Price</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${properties
              .map(
                (property) => `
              <tr>
                <td>${escapeHtml(property.title)}</td>
                <td>${escapeHtml(property.address)}</td>
                <td>${escapeHtml(property.price)}</td>
                <td><span class="pill">${escapeHtml(property.status)}</span></td>
                <td><button class="btn small" data-edit-property="${escapeHtml(property.id)}">Edit</button></td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderUserManagement() {
  if (!isAdmin()) return "";
  const users = state.dashboard?.users || [];
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Users</p>
          <h2>Role management</h2>
          <p>Admins can promote users to manager so they can see bookings. Super admins can assign admin roles.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Email</th>
              <th>Role</th>
              <th>Save</th>
            </tr>
          </thead>
          <tbody>
            ${users
              .map(
                (user) => `
              <tr>
                <td>${escapeHtml(user.username)}</td>
                <td>${escapeHtml(user.email)}</td>
                <td>
                  <select data-role-select="${escapeHtml(user.id)}" ${user.role === "superadmin" && !isSuperAdmin() ? "disabled" : ""}>
                    ${["user", "manager", "admin", "superadmin"]
                      .map((role) => {
                        const disabled = ["admin", "superadmin"].includes(role) && !isSuperAdmin();
                        return `<option value="${role}" ${role === user.role ? "selected" : ""} ${disabled ? "disabled" : ""}>${role}</option>`;
                      })
                      .join("")}
                  </select>
                </td>
                <td><button class="btn small" data-save-role="${escapeHtml(user.id)}">Save role</button></td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderSuperAdmin() {
  if (!isSuperAdmin()) return "";
  const refreshedAt = state.dashboard?.meta?.botRefreshedAt;
  return `
    <section class="section-panel">
      <div class="panel-head">
        <div>
          <p class="kicker">Super admin</p>
          <h2>Bot and database tools</h2>
          <p>Refresh the assistant rule set, export the database, or import a backup JSON file.</p>
        </div>
      </div>
      <div class="inline-actions">
        <button class="btn primary" data-action="refresh-bot">Refresh bot/AI</button>
        <button class="btn" data-action="export-db">Export DB</button>
        <label class="btn" for="importDb">Import DB</label>
        <input id="importDb" type="file" accept="application/json" data-import-db hidden>
        <span class="muted">${refreshedAt ? `Last refresh: ${escapeHtml(fmtDate.format(new Date(refreshedAt)))}` : "Bot has not been refreshed yet."}</span>
      </div>
    </section>
  `;
}

function renderAdminPortal() {
  if (!isStaff()) return "";
  return `
    ${renderLeadInbox()}
    ${renderStaffBookings()}
    ${renderSlotForm()}
    ${renderBookingForm()}
    ${renderPropertyForm()}
    ${renderAdminViewings()}
    ${renderAdminProperties()}
    ${renderUserManagement()}
    ${renderSuperAdmin()}
  `;
}

function render() {
  renderTopActions();
  app.innerHTML = `
    <div class="dashboard-grid">
      <div>
        ${renderLivePanel()}
        ${renderProperties()}
        ${state.dashboard?.user ? renderMyBookings() : ""}
        ${renderAdminPortal()}
      </div>
      <aside class="side-stack">
        ${renderAuthPanel()}
      </aside>
    </div>
    ${renderChatPanel()}
  `;
  const chatLog = document.querySelector("#chatLog");
  if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function applyChatResponse(data) {
  if (data.leadId) {
    state.leadId = data.leadId;
    window.localStorage.setItem("estateflowLeadId", data.leadId);
  }
  if (data.lead) state.currentLead = data.lead;
  state.chatSuggestions = data.suggestedSlots || [];
  state.chatQuickReplies = data.quickReplies || state.chatQuickReplies;
}

async function handleSubmit(event) {
  const form = event.target.closest("form");
  if (!form) return;
  const type = form.dataset.form;
  if (!type) return;
  event.preventDefault();

  try {
    if (type === "login") {
      const data = await api("/api/login", { method: "POST", body: formData(form) });
      updateDashboard(data);
      showToast("Signed in.");
    }

    if (type === "register") {
      const data = await api("/api/register", { method: "POST", body: formData(form) });
      updateDashboard(data);
      showToast("Account created.");
    }

    if (type === "chat") {
      const payload = formData(form);
      if (!payload.message.trim()) return;
      state.chat.push({ from: "user", text: payload.message });
      form.reset();
      const data = await api("/api/chat", { method: "POST", body: { ...payload, leadId: state.leadId } });
      state.chat.push({ from: "bot", text: data.reply });
      applyChatResponse(data);
      if (data.booking) await refreshDashboard();
      render();
    }

    if (type === "slot") {
      const payload = formData(form);
      const id = payload.id;
      delete payload.id;
      const path = id ? `/api/admin/viewings/${encodeURIComponent(id)}` : "/api/admin/viewings";
      const method = id ? "PUT" : "POST";
      const data = await api(path, { method, body: payload });
      state.editingSlotId = null;
      updateDashboard(data.dashboard);
      showToast(id ? "Viewing updated." : "Viewing created.");
    }

    if (type === "property") {
      const payload = formData(form);
      const id = payload.id;
      delete payload.id;
      const path = id ? `/api/admin/properties/${encodeURIComponent(id)}` : "/api/admin/properties";
      const method = id ? "PUT" : "POST";
      const data = await api(path, { method, body: payload });
      state.editingPropertyId = null;
      updateDashboard(data.dashboard);
      showToast(id ? "Property updated." : "Property created.");
    }

    if (type === "admin-booking") {
      const payload = formData(form);
      const id = payload.id;
      delete payload.id;
      const path = id ? `/api/admin/bookings/${encodeURIComponent(id)}` : "/api/admin/bookings";
      const method = id ? "PUT" : "POST";
      const data = await api(path, { method, body: payload });
      state.editingBookingId = null;
      updateDashboard(data.dashboard);
      showToast(id ? "Booking updated." : "Booking created.");
    }
  } catch (error) {
    showToast(error.message, true);
  }
}

async function bookSlot(slotId, fromChat = false) {
  if (!state.dashboard?.user) {
    state.authMode = "login";
    render();
    showToast("Sign in or create an account before booking.", true);
    return;
  }
  try {
    if (fromChat) {
      const data = await api("/api/chat", { method: "POST", body: { message: "Book this viewing", slotId, leadId: state.leadId } });
      state.chat.push({ from: "user", text: "Please book this viewing." });
      state.chat.push({ from: "bot", text: data.reply });
      applyChatResponse(data);
      await refreshDashboard();
      showToast("Booking request handled.");
      return;
    }
    const data = await api("/api/bookings", { method: "POST", body: { slotId } });
    updateDashboard(data.dashboard);
    showToast("Viewing booked.");
  } catch (error) {
    showToast(error.message, true);
  }
}

async function handleClick(event) {
  const authButton = event.target.closest("[data-auth-mode]");
  if (authButton) {
    state.authMode = authButton.dataset.authMode;
    render();
    document.querySelector("#account")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "logout") {
    await api("/api/logout", { method: "POST", body: {} });
    state.dashboard = await api("/api/session");
    showToast("Signed out.");
    render();
    return;
  }
  if (action === "toggle-chat") {
    state.chatOpen = !state.chatOpen;
    render();
    return;
  }
  if (action === "clear-slot-edit") {
    state.editingSlotId = null;
    render();
    return;
  }
  if (action === "clear-booking-edit") {
    state.editingBookingId = null;
    render();
    return;
  }
  if (action === "clear-property-edit") {
    state.editingPropertyId = null;
    render();
    return;
  }
  if (action === "refresh-bot") {
    try {
      const data = await api("/api/super/bot/refresh", { method: "POST", body: {} });
      updateDashboard(data.dashboard);
      showToast("Bot/AI refreshed.");
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }
  if (action === "export-db") {
    window.location.href = "/api/super/export-db";
    return;
  }

  const slotButton = event.target.closest("[data-book-slot]");
  if (slotButton && slotButton.dataset.bookSlot) {
    await bookSlot(slotButton.dataset.bookSlot);
    return;
  }

  const chatSlotButton = event.target.closest("[data-chat-book-slot]");
  if (chatSlotButton) {
    await bookSlot(chatSlotButton.dataset.chatBookSlot, true);
    return;
  }

  const chatPromptButton = event.target.closest("[data-chat-prompt]");
  if (chatPromptButton) {
    const prompt = chatPromptButton.dataset.chatPrompt;
    state.chatOpen = true;
    state.chat.push({ from: "user", text: prompt });
    try {
      const data = await api("/api/chat", { method: "POST", body: { message: prompt, leadId: state.leadId } });
      state.chat.push({ from: "bot", text: data.reply });
      applyChatResponse(data);
      render();
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }

  const cancelButton = event.target.closest("[data-cancel-booking]");
  if (cancelButton) {
    try {
      const data = await api(`/api/bookings/${encodeURIComponent(cancelButton.dataset.cancelBooking)}`, { method: "DELETE" });
      updateDashboard(data.dashboard);
      showToast("Booking cancelled.");
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }

  const adminCancelButton = event.target.closest("[data-admin-cancel-booking]");
  if (adminCancelButton) {
    try {
      const data = await api(`/api/admin/bookings/${encodeURIComponent(adminCancelButton.dataset.adminCancelBooking)}`, { method: "DELETE" });
      updateDashboard(data.dashboard);
      showToast("Booking cancelled.");
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }

  const editSlotButton = event.target.closest("[data-edit-slot]");
  if (editSlotButton) {
    state.editingSlotId = editSlotButton.dataset.editSlot;
    render();
    document.querySelector("[data-form='slot']")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  const cancelSlotButton = event.target.closest("[data-cancel-slot]");
  if (cancelSlotButton) {
    try {
      const data = await api(`/api/admin/viewings/${encodeURIComponent(cancelSlotButton.dataset.cancelSlot)}`, { method: "DELETE" });
      updateDashboard(data.dashboard);
      showToast("Viewing cancelled.");
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }

  const editBookingButton = event.target.closest("[data-edit-booking]");
  if (editBookingButton) {
    state.editingBookingId = editBookingButton.dataset.editBooking;
    render();
    document.querySelector("[data-form='admin-booking']")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  const editPropertyButton = event.target.closest("[data-edit-property]");
  if (editPropertyButton) {
    state.editingPropertyId = editPropertyButton.dataset.editProperty;
    render();
    document.querySelector("[data-form='property']")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  const saveRoleButton = event.target.closest("[data-save-role]");
  if (saveRoleButton) {
    const userId = saveRoleButton.dataset.saveRole;
    const role = document.querySelector(`[data-role-select="${CSS.escape(userId)}"]`)?.value;
    try {
      const data = await api(`/api/admin/users/${encodeURIComponent(userId)}`, { method: "PUT", body: { role } });
      updateDashboard(data.dashboard);
      showToast("Role updated.");
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }

  const saveLeadButton = event.target.closest("[data-save-lead]");
  if (saveLeadButton) {
    const leadId = saveLeadButton.dataset.saveLead;
    const stage = document.querySelector(`[data-lead-stage="${CSS.escape(leadId)}"]`)?.value;
    try {
      const data = await api(`/api/admin/leads/${encodeURIComponent(leadId)}`, { method: "PUT", body: { stage } });
      updateDashboard(data.dashboard);
      showToast("Lead updated.");
    } catch (error) {
      showToast(error.message, true);
    }
  }
}

async function handleImport(event) {
  const input = event.target.closest("[data-import-db]");
  if (!input || !input.files?.[0]) return;
  try {
    const text = await input.files[0].text();
    const data = await api("/api/super/import-db", { method: "POST", body: text });
    updateDashboard(data.dashboard);
    showToast(data.message || "Database imported.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    input.value = "";
  }
}

document.addEventListener("submit", handleSubmit);
document.addEventListener("click", (event) => {
  handleClick(event).catch((error) => showToast(error.message, true));
});
document.addEventListener("change", handleImport);

refreshDashboard().catch((error) => {
  app.innerHTML = `<section class="section-panel"><h1>Could not load EstateFlow</h1><p>${escapeHtml(error.message)}</p></section>`;
});
