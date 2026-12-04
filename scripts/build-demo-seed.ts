import { writeFileSync } from "node:fs";
import { generateDemoSeedSql } from "../src/lib/demoSeed/generate";

// Rewrites supabase/seed_demo_tournaments.sql (run with `npm run seed:demo` from the project folder).
writeFileSync("supabase/seed_demo_tournaments.sql", generateDemoSeedSql());
console.log("supabase/seed_demo_tournaments.sql written");
