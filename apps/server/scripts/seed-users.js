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
      role text NOT NULL CHECK (role IN (
        'full_admin', 'wholesale_rep', 'admin_title', 'transportation', 'd2d_admin'
      )),
      staff_id text,
      active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  const email = "admin@stockdata.local";
  const password = "dev-admin-change-me";
  const existing = await db("app_user").where({ email }).first();
  if (existing) {
    console.log(`User ${email} already exists, skipping.`);
    await db.destroy();
    return;
  }

  const password_hash = await bcrypt.hash(password, 10);
  await db("app_user").insert({ email, password_hash, full_name: "Dev Admin", role: "full_admin" });

  console.log(`Created dev admin user:\n  email: ${email}\n  password: ${password}`);
  console.log("Change this before any real deployment - see VB-825.");
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
