import knex, { Knex } from "knex";
import "dotenv/config";

// Runtime connection helper - the real thing the app uses, mirroring
// auction's apps/server/src/lib/db.ts split from knexfile.ts (that one's
// dev-CLI-only). DB_POOL_MAX is configurable because auction hit connection
// exhaustion once under a batch job holding connections too long - size this
// deliberately as real load patterns emerge, don't just leave the default.
const db: Knex = knex({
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
  pool: {
    min: 2,
    max: Number(process.env.DB_POOL_MAX) || 10,
  },
});

export default db;
