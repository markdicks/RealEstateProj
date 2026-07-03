# EstateFlow Real Estate Website

EstateFlow is a Render-ready Node website for real estate viewings. It includes user accounts, a file-backed database, viewing bookings, role-based admin dashboards, a floating lead-filtering chatbot, and super-admin database tools.

## Local Run

```powershell
npm start
```

Open `http://localhost:3000`.

Default staff accounts:

- Admin: `demoadmin` / `adminpass`
- Super admin: `superadmin` / `pass1234$`

## Render Deployment

Use a Render Web Service.

- Runtime: Node
- Build command: leave blank or use `npm install`
- Start command: `npm start`
- For persistent accounts/bookings: add a persistent disk mounted at `/var/data`, then set `DATA_DIR=/var/data`
- For a free/no-disk test deploy: leave `DATA_DIR` unset, or let the app fall back to temporary storage

The app writes the database to `realestate.db.json` inside `DATA_DIR`. If `DATA_DIR=/var/data` is set without a Render disk mounted at `/var/data`, Render can return `EACCES: permission denied, mkdir '/var/data'`. The app will now fall back to a temporary writable folder so the site can still boot, but accounts and bookings will not survive deploys or restarts until a persistent disk is attached.

## Roles

- `user`: create an account, view properties, book viewing slots, cancel own bookings.
- `manager`: see staff booking dashboard.
- `admin`: manage viewing slots, bookings, properties, and user roles up to manager.
- `superadmin`: all admin features plus bot refresh, database export, and database import.

Each viewing slot has a default capacity of 3 active bookings.

## Lead Filtering Bot

The floating chatbot collects buyer area, property type, budget, timeframe, finance readiness, contact details, and viewing interest. Staff users see these conversations as scored leads in the buyer inbox.
