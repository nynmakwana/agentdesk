import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

// Load .env if present (never prints secrets)
const envPath = path.join(rootDir, ".env");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

// Force in-memory tools during evals so test tickets never pollute production Supabase tables.
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!process.env.GROQ_API_KEY) {
  console.error("GROQ_API_KEY is required to run evals (set it in .env or environment).");
  process.exit(1);
}

const { runAgentTurn } = require(path.join(rootDir, "infrastructure/lambda/index.js"));
const dataset = JSON.parse(fs.readFileSync(path.join(__dirname, "dataset.json"), "utf8"));

const cliModels = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
const MODELS =
  cliModels.length > 0
    ? cliModels
    : ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gradeCase(testCase, result) {
  const issues = [];
  const calledTools = (result.toolCalls || []).map((tc) => tc.toolName);
  const lowerReply = (result.message || "").toLowerCase();

  for (const expected of testCase.expectedTools || []) {
    if (!calledTools.includes(expected)) {
      issues.push(`missing expected tool: ${expected}`);
    }
  }

  for (const forbidden of testCase.forbiddenTools || []) {
    if (calledTools.includes(forbidden)) {
      issues.push(`called forbidden tool: ${forbidden}`);
    }
  }

  if (testCase.expectedArgs) {
    for (const [toolName, requiredMap] of Object.entries(testCase.expectedArgs)) {
      const matchingCall = (result.toolCalls || []).find(
        (tc) => tc.toolName === toolName
      );
      if (!matchingCall) continue;
      for (const [argKey, expectedSub] of Object.entries(requiredMap)) {
        const actualVal = String(matchingCall.input?.[argKey] ?? "").toLowerCase();
        if (!actualVal.includes(String(expectedSub).toLowerCase())) {
          issues.push(
            `arg mismatch on ${toolName}.${argKey}: expected "${expectedSub}", got "${actualVal}"`
          );
        }
      }
    }
  }

  if (Array.isArray(testCase.mustContainAny) && testCase.mustContainAny.length > 0) {
    const matched = testCase.mustContainAny.some((phrase) =>
      lowerReply.includes(phrase.toLowerCase())
    );
    if (!matched) {
      issues.push(
        `reply missing any of [${testCase.mustContainAny.join(", ")}]`
      );
    }
  }

  for (const banned of testCase.mustNotContain || []) {
    if (lowerReply.includes(banned.toLowerCase())) {
      issues.push(`reply contained disallowed phrase: "${banned}"`);
    }
  }

  return {
    passed: issues.length === 0,
    issues,
  };
}

async function evaluateModel(model) {
  const caseResults = [];
  let totalLatencyMs = 0;
  let totalTokens = 0;

  console.log(`\nEvaluating ${model} on ${dataset.length} cases...`);

  for (const testCase of dataset) {
    let result = null;
    let grade = null;

    try {
      result = await runAgentTurn(
        { message: testCase.message, history: testCase.history || [] },
        { model }
      );
      grade = gradeCase(testCase, result);
      totalLatencyMs += result.latencyMs || 0;
      totalTokens += result.usage?.totalTokens || 0;
    } catch (err) {
      grade = {
        passed: false,
        issues: [`runtime error: ${err instanceof Error ? err.message : String(err)}`],
      };
    }

    const status = grade.passed ? "PASS" : "FAIL";
    console.log(
      `  [${status}] ${testCase.id} (${testCase.category}) ${
        result ? `${result.latencyMs}ms / ${result.usage?.totalTokens || 0} tok` : ""
      }${grade.issues.length ? " — " + grade.issues.join("; ") : ""}`
    );

    caseResults.push({
      id: testCase.id,
      category: testCase.category,
      passed: grade.passed,
      issues: grade.issues,
      calledTools: (result?.toolCalls || []).map((tc) => tc.toolName),
      latencyMs: result?.latencyMs || 0,
      totalTokens: result?.usage?.totalTokens || 0,
    });

    // Respect free-tier rate limits cleanly between calls.
    await sleep(350);
  }

  const passedCount = caseResults.filter((r) => r.passed).length;
  const passRate = Number(((passedCount / caseResults.length) * 100).toFixed(1));
  const avgLatencyMs = Math.round(totalLatencyMs / caseResults.length);
  const avgTokens = Math.round(totalTokens / caseResults.length);

  return {
    model,
    totalCases: caseResults.length,
    passedCount,
    passRate,
    avgLatencyMs,
    avgTokens,
    totalTokens,
    caseResults,
  };
}

async function main() {
  const summaries = [];
  for (const model of MODELS) {
    summaries.push(await evaluateModel(model));
  }

  console.log("\n=== Summary ===");
  console.log("| Model | Pass Rate | Avg Latency | Avg Tokens |");
  console.log("| --- | --- | --- | --- |");
  for (const s of summaries) {
    console.log(
      `| ${s.model} | ${s.passedCount}/${s.totalCases} (${s.passRate}%) | ${s.avgLatencyMs} ms | ${s.avgTokens} |`
    );
  }

  const outPath = path.join(__dirname, "results.json");
  fs.writeFileSync(
    outPath,
    JSON.stringify({ runAt: new Date().toISOString(), summaries }, null, 2)
  );
  console.log(`\nSaved detailed results to ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
