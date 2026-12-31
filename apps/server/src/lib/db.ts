import knex, { Knex } from "knex";
import fs from "fs";
import "dotenv/config";

// Runtime connection helper - the real thing the app uses, mirroring
// auction's apps/server/src/lib/db.ts split from knexfile.ts (that one's
// dev-CLI-only). DB_POOL_MAX is configurable because auction hit connection
// exhaustion once under a batch job holding connections too long - size this
// deliberately as real load patterns emerge, don't just leave the default.
// (Fleet Command runs 5 on Aurora Serverless v2; the deploy sets the same.)
//
// Encryption to the database (DB_SSL): Aurora is reached over the network, so the deployed server encrypts and,
// with Amazon's certificate bundle in the image (RDS_CA_PATH, added by the Dockerfile), checks it is really
// Aurora. "off" for the local Docker database. Unset: on whenever NODE_ENV is production.
//   DB_SSL=off      no encryption (local)
//   DB_SSL=require  encrypted, certificate not checked
//   DB_SSL=verify   encrypted and checked against RDS_CA_PATH (the default when that file exists)
const sslMode = (process.env.DB_SSL || (process.env.NODE_ENV === "production" ? "auto" : "off")).trim().toLowerCase();
const caPath = process.env.RDS_CA_PATH || "/etc/ssl/certs/rds-global-bundle.pem";
const hasCa = sslMode !== "off" && fs.existsSync(caPath);
const ssl =
  sslMode === "off"
    ? undefined
    : sslMode === "require" || (sslMode === "auto" && !hasCa)
      ? { rejectUnauthorized: false }
      : { ca: fs.readFileSync(caPath, "utf8") };

const db: Knex = knex({
  client: "pg",
  connection: process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL, ...(ssl ? { ssl } : {}) }
    : {
        host: process.env.DB_HOST || "db",
        port: Number(process.env.DB_PORT) || 5432,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        ...(ssl ? { ssl } : {}),
      },
  pool: {
    min: 2,
    max: Number(process.env.DB_POOL_MAX) || 10,
  },
});

export default db;
