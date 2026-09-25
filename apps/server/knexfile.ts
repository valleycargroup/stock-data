import type { Knex } from "knex";
import "dotenv/config";

// Dev-only convenience for the Knex CLI (e.g. `npx knex --help`-style ad hoc
// inspection). The running server never imports this file - src/lib/db.ts
// owns the real runtime connection, matching auction's split between the
// two. No migrations here either way; this repo uses the same self-healing
// ensureXTable()/ensureXColumns() pattern as auction/fleet-command instead.
const config: Knex.Config = {
  client: "pg",
  connection:
    process.env.DATABASE_URL ||
    {
      host: process.env.DB_HOST || "db",
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
    },
  pool: { min: 2, max: 10 },
};

export default config;
