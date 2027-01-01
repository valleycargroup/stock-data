// One-off seed of initial app_user accounts. Per the 8 Sept handoff doc,
// full_admin is Darren, Michelle, and Jen only - this seeds one dev admin
// account so the app is usable locally; real accounts for them are a
// deployment-time task (VB-825), not something to fabricate here.
//   node scripts/seed-users.js

const bcrypt = require("bcryptjs");
const knex = require("knex");

const db = knex({
  client: "pg",
  connection: {
    host: "localhost",
    port: 5436,
    user: "stockdata_user",
    password: "stockdata_dev_password",
    database: "stockdata_db",
  },
});

async function main() {
  await db.raw(`
    CREATE TABLE IF NOT EXISTS app_user (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE,
      password_hash text NOT NULL,
      full_name text,
      role text NOT NULL,
      staff_id text,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    -- role = the person's access group key (Settings > Access); the server's lib/access.ts keeps the groups
    ALTER TABLE app_user DROP CONSTRAINT IF EXISTS app_user_role_check;
  `);

  // The dev admin, one dev wholesale_rep account (staff_id tied to a real
  // rep, CASEY ARAGON, so it has real commission/vehicle rows to see), and
  // one dev account per remaining role - for exercising VB-829/VB-830's
  // role-based route gating locally without hand-crafting SQL each time.
  const users = [
    { email: "admin@stockdata.local", password: "dev-admin-change-me", full_name: "Dev Admin", role: "full_admin", staff_id: null },
    {
      email: "casey.wholesale@stockdata.local",
      password: "dev-rep-change-me",
      full_name: "Casey Aragon (dev)",
      role: "wholesale_rep",
      staff_id: "CASEY ARAGON",
    },
    { email: "titles@stockdata.local", password: "dev-title-change-me", full_name: "Dev Title Admin", role: "admin_title", staff_id: null },
    { email: "transport@stockdata.local", password: "dev-transport-change-me", full_name: "Dev Transportation", role: "transportation", staff_id: null },
    { email: "d2d@stockdata.local", password: "dev-d2d-change-me", full_name: "Dev D2D Admin", role: "d2d_admin", staff_id: null },
    { email: "ap@stockdata.local", password: "dev-ap-change-me", full_name: "Dev Accounts Payable", role: "accounts_payable", staff_id: null },
    { email: "adminap@stockdata.local", password: "dev-adminap-change-me", full_name: "Dev Admin + AP", role: "admin_accounts_payable", staff_id: null },
    { email: "support@stockdata.local", password: "dev-support-change-me", full_name: "Dev Tech Support", role: "tech_support", staff_id: null },
  ];

  for (const u of users) {
    const existing = await db("app_user").where({ email: u.email }).first();
    if (existing) {
      console.log(`User ${u.email} already exists, skipping.`);
      continue;
    }
    const password_hash = await bcrypt.hash(u.password, 10);
    await db("app_user").insert({
      email: u.email,
      password_hash,
      full_name: u.full_name,
      role: u.role,
      staff_id: u.staff_id,
    });
    console.log(`Created ${u.role} user:\n  email: ${u.email}\n  password: ${u.password}`);
  }

  console.log("Change these before any real deployment - see VB-825.");
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
