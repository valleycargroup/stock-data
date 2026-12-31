// The first Tech Support sign-in on a new deployment (a new database has nobody, so nobody can open
// Settings > Users to add people). Everyone after this is added in Settings > Users.
//
//   on the server:  sudo docker compose -f docker-compose.prod.yml exec server \
//                     node dist/src/cli/createFirstUser.js person@example.com "Full Name"
//
// Prints a temporary password once; it must be changed at the first sign-in. Refuses if anyone with Tech
// Support access already exists, so it can't be used to add a second way in later.
import "dotenv/config";
import db from "../lib/db";
import { ensureAllSchema } from "../lib/ensureAllSchema";
import { hashPassword, temporaryPassword } from "../lib/auth";

async function main() {
  const [emailArg, ...nameParts] = process.argv.slice(2);
  const email = (emailArg || "").trim().toLowerCase();
  const fullName = nameParts.join(" ").trim();
  if (!email.includes("@") || !fullName) {
    console.error('Usage: node dist/src/cli/createFirstUser.js person@example.com "Full Name"');
    process.exitCode = 1;
    return;
  }
  await ensureAllSchema();
  const existing = await db("app_user").where({ role: "tech_support" }).first();
  if (existing) {
    console.error("There is already a Tech Support sign-in; add people in Settings > Users instead.");
    process.exitCode = 1;
    return;
  }
  const temp = temporaryPassword();
  await db("app_user").insert({
    email,
    full_name: fullName,
    role: "tech_support",
    password_hash: await hashPassword(temp),
    must_change_password: true,
    created_by: "createFirstUser",
  });
  console.log(`Added ${fullName} <${email}> as Tech Support.`);
  console.log(`Temporary password (shown once, must be changed at the first sign-in): ${temp}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.destroy());
