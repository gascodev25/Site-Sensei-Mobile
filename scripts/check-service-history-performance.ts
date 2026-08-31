import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

const databaseUrl = process.env.NEON_DATABASE_URL || process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("NEON_DATABASE_URL or DATABASE_URL must be set");
}

neonConfig.webSocketConstructor = ws;

const pool = new Pool({
  connectionString: databaseUrl,
  max: 1,
  connectionTimeoutMillis: 10_000,
});

// A common term keeps the fixture useful across the development and
// production data branches without changing the query shape.
const searchTerm = "e";
const startDate = "2026-03-01";
const endDate = "2026-04-30";

const dateFilter = `((
  s.recurrence_pattern IS NULL
  AND s.installation_date >= TIMESTAMP '${startDate}'
  AND s.installation_date <= TIMESTAMP '${endDate}'
) OR (
  s.recurrence_pattern IS NOT NULL
  AND s.installation_date <= TIMESTAMP '${endDate}'
  AND (
    s.recurrence_pattern->>'end_date' IS NULL
    OR s.recurrence_pattern->>'end_date' >= '${startDate}'
  )
))`;

const searchFilter = `(c.name ILIKE '%${searchTerm}%'
  OR c.address_text ILIKE '%${searchTerm}%'
  OR c.contact_person ILIKE '%${searchTerm}%'
  OR s.type ILIKE '%${searchTerm}%'
  OR s.status ILIKE '%${searchTerm}%'
  OR s.service_priority ILIKE '%${searchTerm}%'
  OR t.name ILIKE '%${searchTerm}%')`;

const scenarios = [
  { name: "baseline", where: "TRUE" },
  { name: "search", where: searchFilter },
  { name: "team", where: "s.team_id = 2" },
  { name: "tag", where: "s.service_tag = 'Hygiene'" },
  { name: "date", where: dateFilter },
  {
    name: "combined",
    where: `${searchFilter} AND s.team_id = 2 AND s.service_tag = 'Hygiene' AND ${dateFilter}`,
  },
];

const servicePageQuery = (where: string, offset: number) => `
SELECT s.*, c.*, t.*
FROM services AS s
LEFT JOIN clients AS c ON s.client_id = c.id
LEFT JOIN service_teams AS t ON s.team_id = t.id
WHERE ${where}
ORDER BY s.installation_date DESC, s.id DESC
LIMIT 24 OFFSET ${offset}`;

const serviceCountQuery = (where: string) => `
SELECT count(*)
FROM services AS s
LEFT JOIN clients AS c ON s.client_id = c.id
LEFT JOIN service_teams AS t ON s.team_id = t.id
WHERE ${where}`;

type PlanNode = {
  "Node Type"?: string;
  "Index Name"?: string;
  Plans?: PlanNode[];
};

type ExplainPlan = PlanNode & {
  "Planning Time"?: number;
  "Execution Time"?: number;
  "Actual Rows"?: number;
  Plan?: PlanNode;
};

function collectPlanNodes(node: PlanNode, nodes: PlanNode[] = []): PlanNode[] {
  nodes.push(node);
  for (const child of node.Plans || []) collectPlanNodes(child, nodes);
  return nodes;
}

function describePlan(plan: PlanNode): string {
  return collectPlanNodes(plan)
    .filter((node) => node["Node Type"])
    .map((node) => node["Index Name"]
      ? `${node["Node Type"]}(${node["Index Name"]})`
      : node["Node Type"])
    .join(" -> ");
}

async function checkQuery(label: string, query: string) {
  const explainResult = await pool.query<{ "QUERY PLAN": string }>(
    `EXPLAIN (FORMAT TEXT) ${query}`,
  );
  const explainLines = explainResult.rows
    .map((row) => row["QUERY PLAN"])
    .filter((line) => /Seq Scan|Index Scan|Bitmap|Sort/.test(line));

  const analyzedResult = await pool.query<{ "QUERY PLAN": Array<Record<string, unknown>> }>(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query}`,
  );
  const root = analyzedResult.rows[0]?.["QUERY PLAN"]?.[0] as ExplainPlan | undefined;

  if (!root) throw new Error(`No query plan returned for ${label}`);

  console.log(
    `${label}: planning=${root["Planning Time"] ?? "n/a"}ms ` +
    `execution=${root["Execution Time"] ?? "n/a"}ms ` +
    `rows=${root.Plan?.["Actual Rows"] ?? "n/a"}`,
  );
  console.log(`  plan: ${describePlan(root.Plan || root)}`);
  if (explainLines.length > 0) console.log(`  key nodes: ${explainLines.join(" | ")}`);
}

try {
  console.log("Service history performance check (read-only)");
  console.log("Each scenario runs page 1, offset 240, and the matching count query.");

  for (const scenario of scenarios) {
    await checkQuery(
      `${scenario.name}: first page`,
      servicePageQuery(scenario.where, 0),
    );
    await checkQuery(
      `${scenario.name}: older page`,
      servicePageQuery(scenario.where, 240),
    );
    await checkQuery(
      `${scenario.name}: count`,
      serviceCountQuery(scenario.where),
    );
  }
} finally {
  await pool.end();
}