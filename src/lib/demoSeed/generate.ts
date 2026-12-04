import { createHash } from "node:crypto";
import { assignPools, buildLaterRounds, effectiveRounds, estimateFeasibility, generateSchedule, poolLetter, resolveRules, roundPoolName, type Source } from "../../domain";

// Generator of supabase/seed_demo_tournaments.sql. The seed is WRITTEN BY THE APPLICATION'S OWN DOMAIN CODE (pools, schedule, later rounds,
// sources), so what it stores is exactly what the application would have computed. Deterministic: same code, same file.
// Run it with `npm run seed:demo` (it rewrites the SQL file); a test checks that the committed file is up to date.

export const DEMO_OWNER_ID = "7ad43a69-302b-4dd2-af68-380ce4d44a49";

const MINUTE = 60_000;
type Status = "done" | "running" | "open";
type Sport = "volleyball" | "basketball-3x3" | "football-5";

// the sports' defaults used to compute feasibility (same values as supabase/seed_disciplines.sql)
const SPORT_DEFAULTS: Record<Sport, { rules: Record<string, unknown>; venue: string }> = {
  volleyball: { rules: { match_duration_minutes: 45, break_minutes: 15, scoring: { type: "sets", sets_to_win: 2, points_per_set: 25, points_last_set: 15, track_set_points: true } }, venue: "Gymnase du Sprint" },
  "basketball-3x3": { rules: { match_duration_minutes: 15, break_minutes: 5, scoring: { type: "score", points_to_win: 21 } }, venue: "Playground du Serveur" },
  "football-5": { rules: { match_duration_minutes: 20, break_minutes: 10, scoring: { type: "score" } }, venue: "Five du Campus" },
};

const TEAM_NAMES = [
  "Les Block-Chaînes", "Ace as a Service", "Les Passeurs de Paquets", "Les Libéros Linux", "Attaque DDoS", "Git Push --Force", "Les 404 Introuvables",
  "Les Débogueurs Anonymes", "Ctrl+Alt+Smash", "Les Pare-Feu Percés", "Les Smash-Cookies", "Les Mots de Passe 123456", "Les Lag Spikes",
  "Le Cloud Hybride", "Les Zéros et les Uns", "Wi-Fi Faible, Smash Fort",
];

type Spec = {
  n: number; slug: string; name: string; sport: Sport; status: Status; rounds: 1 | 2 | 3;
  capacity: number; accepted: number; pending: number; waitlisted: number; fields: number; pools: number; duration: number; breakMinutes: number;
  daysFromToday?: number; hour?: number; // done (negative) / open (positive): the day and hour of the first match
  live?: { tour: number; nth: number }; // running: the n-th time slot of that round is the one under way
  description: string;
};

const ROUND_RULES: Record<1 | 2 | 3, { count: number; list: Record<string, unknown>[] }> = {
  1: { count: 1, list: [{ type: "pools" }] },
  2: { count: 2, list: [{ type: "pools", qualifiers: 2 }, { type: "knockout", brackets: 1, size: 8 }] },
  3: { count: 3, list: [{ type: "pools", qualifiers: 2 }, { type: "pools", pools: 2, qualifiers: 2 }, { type: "knockout", brackets: 1, size: 4 }] },
};

const SPECS: Spec[] = [
  // ---- finished ----
  { n: 1, slug: "volley-des-developpeurs", name: "Volley des Développeurs", sport: "volleyball", status: "done", rounds: 1, capacity: 8, accepted: 8, pending: 0, waitlisted: 0, fields: 2, pools: 2, duration: 30, breakMinutes: 10, daysFromToday: -45, hour: 9,
    description: "8 équipes en 2 poules de 4, tous contre tous, 2 sets gagnants à 25 points (15 au set décisif). Un seul tour : le classement des poules fait foi." },
  { n: 2, slug: "basket-merge-master", name: "Basket Merge Master", sport: "basketball-3x3", status: "done", rounds: 2, capacity: 16, accepted: 16, pending: 0, waitlisted: 0, fields: 4, pools: 4, duration: 15, breakMinutes: 5, daysFromToday: -30, hour: 9,
    description: "16 équipes en 4 poules de 4, matchs de 15 minutes ou 21 points. 2 tours : un tour de poules, puis une élimination directe avec les 2 premiers de chaque poule (quarts, demis, finale)." },
  { n: 3, slug: "coupe-du-compilateur", name: "Coupe du Compilateur", sport: "football-5", status: "done", rounds: 3, capacity: 16, accepted: 16, pending: 0, waitlisted: 0, fields: 4, pools: 4, duration: 20, breakMinutes: 10, daysFromToday: -20, hour: 9,
    description: "16 équipes, 3 tours : 4 poules de 4, puis les 2 premiers de chaque poule se retrouvent en 2 nouvelles poules de 4, puis une élimination directe de 4 équipes (demi-finales et finale)." },
  // ---- running ----
  { n: 4, slug: "volley-du-sprint-planning", name: "Volley du Sprint Planning", sport: "volleyball", status: "running", rounds: 1, capacity: 8, accepted: 8, pending: 0, waitlisted: 0, fields: 2, pools: 2, duration: 30, breakMinutes: 10, live: { tour: 1, nth: 3 },
    description: "8 équipes en 2 poules de 4, tous contre tous, 2 sets gagnants à 25 points. Un seul tour, en cours." },
  { n: 5, slug: "tournoi-du-pull-request", name: "Le Tournoi du Pull Request", sport: "basketball-3x3", status: "running", rounds: 2, capacity: 16, accepted: 16, pending: 0, waitlisted: 0, fields: 4, pools: 4, duration: 15, breakMinutes: 5, live: { tour: 2, nth: 0 },
    description: "16 équipes en 4 poules de 4, puis une élimination directe de 8 équipes : les quarts de finale sont en cours, les demi-finales et la finale attendent leurs équipes." },
  { n: 6, slug: "foot-du-deploiement-continu", name: "Foot du Déploiement Continu", sport: "football-5", status: "running", rounds: 3, capacity: 16, accepted: 16, pending: 0, waitlisted: 0, fields: 4, pools: 4, duration: 20, breakMinutes: 10, live: { tour: 2, nth: 1 },
    description: "16 équipes, 3 tours : 4 poules de 4 (terminées), puis 2 poules de 4 pour les 8 qualifiés (en cours), puis une élimination directe de 4 équipes." },
  // ---- registrations open ----
  { n: 7, slug: "volley-open-source", name: "Volley Open Source", sport: "volleyball", status: "open", rounds: 1, capacity: 8, accepted: 5, pending: 2, waitlisted: 1, fields: 2, pools: 2, duration: 30, breakMinutes: 10, daysFromToday: 14, hour: 9,
    description: "8 équipes en 2 poules de 4, 2 sets gagnants. Inscriptions ouvertes : il manque encore des équipes." },
  { n: 8, slug: "basket-code-review", name: "Basket Code Review", sport: "basketball-3x3", status: "open", rounds: 2, capacity: 16, accepted: 11, pending: 3, waitlisted: 2, fields: 4, pools: 4, duration: 15, breakMinutes: 5, daysFromToday: 21, hour: 9,
    description: "16 équipes en 4 poules de 4, puis une élimination directe de 8 équipes. 2 tours. Inscriptions ouvertes : complétez avec des équipes vides pour voir le planning complet." },
  { n: 9, slug: "foot-full-stack", name: "Foot Full Stack", sport: "football-5", status: "open", rounds: 3, capacity: 16, accepted: 12, pending: 2, waitlisted: 1, fields: 4, pools: 4, duration: 20, breakMinutes: 10, daysFromToday: 30, hour: 10,
    description: "16 équipes, 3 tours : 4 poules, puis 2 poules pour les qualifiés, puis une élimination directe de 4 équipes. Inscriptions ouvertes." },
];

// ---- small helpers ----
const md5 = (key: string) => createHash("md5").update(key).digest("hex");
const uid = (key: string) => { const h = md5(key); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };
const hash = (key: string) => parseInt(md5(key).slice(0, 6), 16);
const q = (s: string) => `'${s.replaceAll("'", "''")}'`;
const json = (v: unknown) => `$j$${JSON.stringify(v)}$j$::jsonb`;

type M = {
  key: string; tour: number; stage: "pool" | "knockout"; poolId: string | null; poolRef: { tour: number; local: number } | null; bracket: number | null; round: number | null; slot: number | null;
  fieldId: string; start: number; end: number; teamA: string | null; teamB: string | null; sourceA: Source | null; sourceB: Source | null;
  status: "done" | "in_progress" | "scheduled"; scoreA: number | null; scoreB: number | null; sets: number[][] | null;
};

const matchKey = (tour: number, bracket: number, round: number, slot: number) => `${tour}:${bracket}:${round}:${slot}`;

// the points of each set of a volleyball match won 2-0 or 2-1 by the winner (the one who wins takes the target score)
function volleySets(key: string, aWins: boolean): number[][] {
  const three = hash(key + "three") % 2 === 0;
  const lostAt = (hash(key + "lost") % 2) + 1;
  const sets: number[][] = [];
  for (let i = 1; i <= (three ? 3 : 2); i++) {
    const target = i === 3 ? 15 : 25;
    const low = Math.floor(target / 3) + (hash(key + "p" + i) % Math.floor(target / 2));
    const winnerTakes = !(three && i === lostAt);
    sets.push(winnerTakes === aWins ? [target, low] : [low, target]);
  }
  return sets;
}

function finalScore(sport: Sport, key: string, aWins: boolean): { a: number; b: number; sets: number[][] | null } {
  const h = hash(key + "s");
  if (sport === "volleyball") {
    const sets = volleySets(key, aWins);
    return { a: sets.filter(([x, y]) => x > y).length, b: sets.filter(([x, y]) => x < y).length, sets };
  }
  if (sport === "basketball-3x3") {
    const low = 7 + (h % 13);
    return aWins ? { a: 21, b: low, sets: null } : { a: low, b: 21, sets: null };
  }
  const loser = h % 3, margin = 1 + (Math.floor(h / 3) % 3); // football: someone always wins here (the ranking stays unambiguous)
  return aWins ? { a: loser + margin, b: loser, sets: null } : { a: loser, b: loser + margin, sets: null };
}

type Built = { spec: Spec; baseVar: string; sql: string[]; proposals: unknown; matches: M[] };

function build(spec: Spec): Built {
  const idBase = `demo:${spec.n}`;
  const tid = `00000000-0000-0000-0000-00000000b2${String(spec.n).padStart(2, "0")}`;
  const rulesJson: Record<string, unknown> = {
    pool_count: spec.pools, format: "round_robin", break_minutes: spec.breakMinutes, match_duration_minutes: spec.duration, rounds: ROUND_RULES[spec.rounds],
    ...(spec.sport === "basketball-3x3" ? { scoring: { points_to_win: 21 } } : {}),
  };
  const rules = resolveRules(SPORT_DEFAULTS[spec.sport].rules, rulesJson);
  const fieldIds = Array.from({ length: spec.fields }, (_, i) => uid(`${idBase}:field:${i + 1}`));

  // ---- teams, dealt into the first round's pools one by one, like the application does ----
  const total = spec.accepted + spec.pending + spec.waitlisted;
  const teams = Array.from({ length: total }, (_, i) => ({
    id: uid(`${idBase}:team:${i + 1}`), n: i + 1, name: TEAM_NAMES[(spec.n * 3 + i) % 16],
    status: i < spec.accepted ? "accepted" : i < spec.accepted + spec.pending ? "pending" : "waitlisted",
  }));
  const names = new Set(teams.map((t) => t.name));
  if (names.size !== teams.length) throw new Error(`duplicate team names in tournament ${spec.n}`);
  const accepted = teams.filter((t) => t.status === "accepted");
  const strength = new Map(teams.map((t) => [t.id, t.n]));

  const baseVar = `v_b${spec.n}`;
  const at = (minutes: number) => `${baseVar} + make_interval(mins => ${minutes})`;

  const matches: M[] = [];
  const poolRows: { id: string; name: string; position: number; tour: number }[] = [];
  const teamPool = new Map<string, { poolId: string; position: number }>();
  let liveCutoff = 0;

  if (spec.status !== "open") {
    const dealt = assignPools(accepted.map((t) => t.id), spec.pools);
    dealt.forEach((ids, i) => {
      const poolId = uid(`${idBase}:pool:1:${i}`);
      poolRows.push({ id: poolId, name: roundPoolName("Poule", poolLetter(i), 1), position: i + 1, tour: 1 });
      ids.forEach((id, p) => teamPool.set(id, { poolId, position: p }));
    });
    const planned = generateSchedule({
      pools: dealt.map((ids, i) => ({ poolId: String(i), teamIds: ids })), fieldIds, startsAt: new Date(0),
      rules: { match_duration_minutes: spec.duration, break_minutes: spec.breakMinutes },
    });
    planned.forEach((p, i) => matches.push({
      key: `${idBase}:m1:${i}`, tour: 1, stage: "pool", poolId: poolRows[Number(p.poolId)].id, poolRef: { tour: 1, local: Number(p.poolId) }, bracket: null, round: null, slot: null, fieldId: p.fieldId,
      start: p.startsAt.getTime() / MINUTE, end: p.endsAt.getTime() / MINUTE, teamA: p.teamA, teamB: p.teamB, sourceA: null, sourceB: null,
      status: "scheduled", scoreA: null, scoreB: null, sets: null,
    }));
    if (spec.rounds > 1) {
      const later = buildLaterRounds({
        rounds: effectiveRounds(rules.rounds, spec.pools), firstRoundPoolSizes: dealt.map((d) => d.length),
        firstRoundEnd: new Date(Math.max(...planned.map((p) => p.endsAt.getTime()))), fieldIds, matchMinutes: spec.duration, breakMinutes: spec.breakMinutes,
      });
      if (!later) throw new Error(`tournament ${spec.n}: the later rounds cannot be played`);
      const laterIds = later.pools.map((p) => uid(`${idBase}:pool:${p.tour}:${p.index}`));
      later.pools.forEach((p, i) => poolRows.push({ id: laterIds[i], name: roundPoolName("Poule", poolLetter(p.index), p.tour), position: dealt.length + i + 1, tour: p.tour }));
      later.matches.forEach((m, i) => matches.push({
        key: `${idBase}:m${m.tour}:${i}`, tour: m.tour, stage: m.stage, poolId: m.laterPool === null ? null : laterIds[m.laterPool], poolRef: m.laterPool === null ? null : { tour: later.pools[m.laterPool].tour, local: later.pools[m.laterPool].index },
        bracket: m.bracket, round: m.round, slot: m.slot, fieldId: m.fieldId, start: m.startsAt.getTime() / MINUTE, end: m.endsAt.getTime() / MINUTE,
        teamA: null, teamB: null, sourceA: m.sourceA, sourceB: m.sourceB, status: "scheduled", scoreA: null, scoreB: null, sets: null,
      }));
    }
    matches.sort((a, b) => a.start - b.start || a.tour - b.tour || a.key.localeCompare(b.key));

    // ---- the clock: what is over is finished, what is under way is in progress, the rest is to come ----
    if (spec.status === "done") liveCutoff = Number.POSITIVE_INFINITY;
    else {
      const starts = [...new Set(matches.filter((m) => m.tour === spec.live!.tour).map((m) => m.start))].sort((a, b) => a - b);
      liveCutoff = starts[spec.live!.nth] + 7; // the live slot started 7 minutes ago
    }
    for (const m of matches) m.status = m.end <= liveCutoff ? "done" : m.start <= liveCutoff ? "in_progress" : "scheduled";

    // ---- play, in time order: results follow the strength of the teams (team 1 is the best): no upset, so every ranking is unambiguous ----
    const rankings = new Map<string, string[]>(); // "tour:pool" -> team ids, best first, once the pool is over
    const winners = new Map<string, string>();
    const resolve = (s: Source | null): string | null => {
      if (!s) return null;
      if (s.k === "rank") return rankings.get(`${s.tour}:${s.pool}`)?.[s.rank - 1] ?? null;
      if (s.k === "winner") return winners.get(matchKey(s.tour, s.bracket, s.round, s.slot)) ?? null;
      throw new Error("demo seed: 'best of a rank' sources are not used");
    };
    const isOver = (poolRef: { tour: number; local: number }) =>
      matches.filter((x) => x.poolRef && x.poolRef.tour === poolRef.tour && x.poolRef.local === poolRef.local).every((x) => x.status === "done");
    for (const m of matches) {
      m.teamA = m.teamA ?? resolve(m.sourceA);
      m.teamB = m.teamB ?? resolve(m.sourceB);
      if (m.status === "scheduled") continue;
      if (!m.teamA || !m.teamB) throw new Error(`demo seed: ${m.key} is ${m.status} but its teams are unknown`);
      const aWins = strength.get(m.teamA)! < strength.get(m.teamB)!;
      const score = finalScore(spec.sport, m.key, aWins);
      if (m.status === "done") {
        m.scoreA = score.a; m.scoreB = score.b; m.sets = score.sets;
        if (m.stage === "knockout") winners.set(matchKey(m.tour, m.bracket!, m.round!, m.slot!), aWins ? m.teamA : m.teamB);
        if (m.poolRef && isOver(m.poolRef)) {
          const members = new Set(matches.filter((x) => x.poolRef && x.poolRef.tour === m.poolRef!.tour && x.poolRef.local === m.poolRef!.local).flatMap((x) => [x.teamA!, x.teamB!]));
          rankings.set(`${m.poolRef.tour}:${m.poolRef.local}`, [...members].sort((x, y) => strength.get(x)! - strength.get(y)!));
        }
      } else if (spec.sport === "volleyball") {
        m.scoreA = aWins ? 1 : 0; m.scoreB = aWins ? 0 : 1; m.sets = [aWins ? [25, 18 + (hash(m.key + "live") % 5)] : [18 + (hash(m.key + "live") % 5), 25]]; // first set played
      } else {
        m.scoreA = Math.floor(score.a / 2); m.scoreB = Math.floor(score.b / 2); // a partial score
      }
    }
  }

  // ---- SQL ----
  const sql: string[] = [];
  const startExpr = spec.status === "open" ? baseVar : at(0);
  sql.push(`  -- ${spec.n}. ${spec.name} (${spec.sport}, ${spec.status === "done" ? "terminé" : spec.status === "running" ? "en cours" : "inscriptions ouvertes"}, ${spec.rounds} tour${spec.rounds > 1 ? "s" : ""})`);
  sql.push(`  insert into public.tournaments (id, slug, name, discipline_id, starts_at, venue, capacity, rules, format_description, status, is_public, created_by)
  select '${tid}', ${q(spec.slug)}, ${q(spec.name)}, d.id, ${startExpr}, ${q(SPORT_DEFAULTS[spec.sport].venue)}, ${spec.capacity}, ${json(rulesJson)}, ${q(spec.description)}, '${spec.status === "running" ? "running" : spec.status}', true, v_owner
  from public.disciplines d where d.slug = '${spec.sport}';`);
  sql.push(`  insert into public.fields (id, tournament_id, name) values\n    ${fieldIds.map((id, i) => `('${id}', '${tid}', 'Terrain ${i + 1}')`).join(",\n    ")};`);
  if (poolRows.length > 0)
    sql.push(`  insert into public.pools (id, tournament_id, name, position, tour) values\n    ${poolRows.map((p) => `('${p.id}', '${tid}', ${q(p.name)}, ${p.position}, ${p.tour})`).join(",\n    ")};`);
  sql.push(`  insert into public.teams (id, tournament_id, pool_id, pool_position, name, contact_email, status) values\n    ${teams.map((t) => {
    const p = teamPool.get(t.id);
    return `('${t.id}', '${tid}', ${p ? `'${p.poolId}'` : "null"}, ${p ? p.position : "null"}, ${q(t.name)}, ${q(`equipe${TEAM_NAMES.indexOf(t.name) + 1}@demo.test`)}, '${t.status}')`;
  }).join(",\n    ")};`);
  if (matches.length > 0) {
    sql.push(`  insert into public.matches (id, tournament_id, pool_id, field_id, team_a, team_b, starts_at, ends_at, status, score_a, score_b, set_scores, finished_at, tour, stage, bracket, round_no, slot, source_a, source_b) values\n    ${matches.map((m) => {
      const pid = m.poolId;
      return `('${uid(m.key)}', '${tid}', ${pid ? `'${pid}'` : "null"}, '${m.fieldId}', ${m.teamA ? `'${m.teamA}'` : "null"}, ${m.teamB ? `'${m.teamB}'` : "null"}, ${at(m.start)}, ${at(m.end)}, '${m.status}', ${m.scoreA ?? "null"}, ${m.scoreB ?? "null"}, ${m.sets ? json(m.sets) : "null"}, ${m.status === "done" ? at(m.end) : "null"}, ${m.tour}, '${m.stage}', ${m.bracket ?? "null"}, ${m.round ?? "null"}, ${m.slot ?? "null"}, ${m.sourceA ? json(m.sourceA) : "null"}, ${m.sourceB ? json(m.sourceB) : "null"})`;
    }).join(",\n    ")};`);
  }

  // ---- the AI's three proposals, the first one chosen (its settings are the tournament's rules) ----
  const overridesOf = (patch: Record<string, unknown>) => { const o: Record<string, unknown> = { ...rulesJson, ...patch }; delete o.format; return o; };
  const variants: { title: string; summary: string; fit: "full" | "alternative"; deviations: string[]; overrides: Record<string, unknown> }[] = [
    { title: describe(spec, spec.pools, spec.rounds), summary: spec.description, fit: "full", deviations: [], overrides: overridesOf({}) },
    spec.rounds === 1
      ? { title: "1 poule unique", summary: `Une seule poule de ${spec.accepted === 0 ? total : spec.capacity} équipes, tout le monde rencontre tout le monde.`, fit: "alternative", deviations: ["Une poule au lieu de 2 : beaucoup plus de matchs."], overrides: overridesOf({ pool_count: 1 }) }
      : { title: describe(spec, spec.pools, 1), summary: "Seulement le tour de poules, sans phase finale.", fit: "alternative", deviations: ["Pas d'élimination directe : un seul tour de poules."], overrides: overridesOf({ rounds: ROUND_RULES[1] }) },
    { title: `${describe(spec, spec.pools, spec.rounds)} (matchs plus courts)`, summary: "Même format, matchs un peu plus courts pour gagner du temps.", fit: "alternative",
      deviations: [`Matchs de ${spec.duration - 5} minutes au lieu de ${spec.duration}.`], overrides: overridesOf({ match_duration_minutes: spec.duration - 5 }) },
  ];
  const accepted3 = variants.map((v) => {
    const f = estimateFeasibility(resolveRules(SPORT_DEFAULTS[spec.sport].rules, v.overrides), spec.capacity, spec.fields);
    if (!f) throw new Error(`demo seed: proposal "${v.title}" cannot be planned`);
    return { title: v.title, summary: v.summary, wish_fit: v.fit, deviations: v.deviations, adjustments: [], overrides: v.overrides, feasibility: { teams: f.teams, poolSizes: f.poolSizes, matchCount: f.matchCount, totalMinutes: f.totalMinutes, budgetMinutes: null, overrunMinutes: 0 } };
  });
  const proposals = {
    interpreted: { rules: overridesOf({}), notes: [`${spec.rounds} tour${spec.rounds > 1 ? "s" : ""} demandé${spec.rounds > 1 ? "s" : ""} dans la description`] },
    interpreted_violations: [], accepted: accepted3, rejected_count: 0, duplicates: 0, interpretation_omitted: false,
  };
  sql.push(`  insert into public.format_proposal_requests (tournament_id, requested_by, status, chosen_index, result) values ('${tid}', v_owner, 'done', 0, ${json(proposals)});`);

  return { spec, baseVar, sql, proposals, matches };
}

function describe(spec: Spec, pools: number, rounds: number): string {
  const size = Math.round(spec.capacity / pools);
  if (rounds === 1) return `${pools} poules de ${size}`;
  if (rounds === 2) return `${pools} poules de ${size} puis tableau final de 8`;
  return `${pools} poules, 2 poules de qualifiés, puis demi-finales`;
}

export function generateDemoSeedSql(): string {
  const built = SPECS.map(build);
  const bases = built.map((b) => {
    const s = b.spec;
    if (s.status === "running") {
      const starts = [...new Set(b.matches.filter((m) => m.tour === s.live!.tour).map((m) => m.start))].sort((x, y) => x - y);
      return `  ${b.baseVar} timestamptz := date_trunc('minute', now()) - make_interval(mins => ${starts[s.live!.nth] + 7});`;
    }
    return `  ${b.baseVar} timestamptz := v_day + make_interval(days => ${s.daysFromToday}, hours => ${s.hour});`;
  });
  return `-- seed_demo_tournaments.sql — DEV / DEMO ONLY. GENERATED FILE: do not edit by hand, run \`npm run seed:demo\` (src/lib/demoSeed/generate.ts).
-- Re-runnable: it REPLACES its own 9 tournaments (ids ...b201 to ...b209) and the 5 older demo ones (...b101 to ...b105), with everything attached
-- to them. Nothing else is touched (the Hackathon of seed_tournament.sql, accounts, sports).
--
-- Prerequisites, in this order: the migrations, seed_disciplines.sql, and the ACCOUNT of the owner below (it must exist: sign up on the site first;
-- the seed never creates accounts and never sets a password).
--
-- OWNER of the 9 tournaments: ${DEMO_OWNER_ID} (the only place where it appears: constant c_owner).
--
-- What it creates: 3 tournaments for each status (finished, running, registrations open), one per number of rounds:
--   1 round  : volleyball      8 teams, 2 pools of 4 (sets, with the points of every set)
--   2 rounds : basketball 3x3  16 teams, 4 pools of 4, then a bracket of 8 (quarter-finals, semi-finals, final)
--   3 rounds : football à 5    16 teams, 4 pools of 4, then 2 pools of 4 for the 8 qualified teams, then a bracket of 4 (semi-finals, final)
-- Finished: every match played (past). Running: the matches already over are finished, one time slot is IN PROGRESS, the rest is to come; the later
-- rounds are planned from the start, their teams "to be determined" until the previous round is over. Open: registrations in progress
-- (accepted, pending, waiting list), no pool and no schedule yet. Every tournament has its three AI proposals, the first one chosen.
-- Teams: the 16 funny names of seed_tournament.sql. Results follow the strength of the teams (no upset), so every ranking is unambiguous.
-- The times of the running tournaments follow the moment the seed is run; the finished ones are in the past, the open ones in the future.

do $$
declare
  c_owner constant uuid := '${DEMO_OWNER_ID}';
  v_owner uuid;
  v_day timestamptz := date_trunc('day', now());
${bases.join("\n")}
begin
  select p.id into v_owner from public.profiles p where p.id = c_owner;
  if v_owner is null then
    raise exception 'Le compte propriétaire % est introuvable (aucun profil) : créez-le d''abord, puis relancez ce fichier.', c_owner;
  end if;

  delete from public.tournaments where id in (
    '00000000-0000-0000-0000-00000000b101', '00000000-0000-0000-0000-00000000b102', '00000000-0000-0000-0000-00000000b103',
    '00000000-0000-0000-0000-00000000b104', '00000000-0000-0000-0000-00000000b105',
${built.map((b) => `    '00000000-0000-0000-0000-00000000b2${String(b.spec.n).padStart(2, "0")}'`).join(",\n")});

${built.map((b) => b.sql.join("\n")).join("\n\n")}

  raise notice 'Seed de démonstration créé pour % : 9 tournois (3 terminés, 3 en cours, 3 inscriptions ouvertes ; 1, 2 et 3 tours).', c_owner;
end $$;
`;
}
