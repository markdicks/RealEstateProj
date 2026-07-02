# EstateFlow Real Estate Website

EstateFlow is a Render-ready Node website for real estate viewings. It includes user accounts, a file-backed database, viewing bookings, role-based admin dashboards, a simple booking chatbot, and super-admin database tools.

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
- Environment variable: `DATA_DIR=/var/data`
- Add a persistent disk mounted at `/var/data`

The app writes the database to `realestate.db.json` inside `DATA_DIR`. Without a Render persistent disk, file data can be lost during deploys or service restarts.

## Roles

- `user`: create an account, view properties, book viewing slots, cancel own bookings.
- `manager`: see staff booking dashboard.
- `admin`: manage viewing slots, bookings, properties, and user roles up to manager.
- `superadmin`: all admin features plus bot refresh, database export, and database import.

Each viewing slot has a default capacity of 3 active bookings.
