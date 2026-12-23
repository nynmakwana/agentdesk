/// <reference types="vitest" />
import { createRequire } from "module";
import type { IncomingMessage, ServerResponse } from "http";
import { defineConfig, loadEnv, Plugin } from "vite";
import react from "@vitejs/plugin-react";

const require = createRequire(import.meta.url);

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function localLambdaApiPlugin(serverEnv: Record<string, string>): Plugin {
  return {
    name: "agentdesk-local-lambda-api",
    configureServer(server) {
      if (process.env.VITEST) return;
      // Keep server-side secrets strictly in Node process.env during local dev.
      for (const key of [
        "LLM_PROVIDER",
        "GROQ_API_KEY",
        "GROQ_MODEL",
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_MODEL",
        "ALLOWED_ORIGIN",
        "MAX_AGENT_ITERATIONS",
        "SUPABASE_URL",
        "SUPABASE_SERVICE_ROLE_KEY",
      ]) {
        if (serverEnv[key] && !process.env[key]) {
          process.env[key] = serverEnv[key];
        }
      }

      const { handler, handleStreamRequest } = require("./infrastructure/lambda/index.js") as {
        handler: (event: Record<string, unknown>) => Promise<{
          statusCode: number;
          headers: Record<string, string>;
          body: string;
        }>;
        handleStreamRequest: (
          event: Record<string, unknown>,
          writeChunk: (chunk: string) => void
        ) => Promise<{
          statusCode: number;
          headers: Record<string, string>;
        }>;
      };

      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const url = req.url?.split("?")[0] || "";
        const isStreamRoute = url === "/api/chat/stream";
        const isApiRoute =
          isStreamRoute ||
          url === "/api/chat" ||
          url === "/api/health" ||
          url === "/api/graphql" ||
          url === "/api/tickets" ||
          url.startsWith("/api/tickets/");
        if (!isApiRoute) {
          next();
          return;
        }

        try {
          const body =
            req.method === "POST" || req.method === "PATCH"
              ? await readBody(req)
              : "";
          const event = {
            httpMethod: req.method || "GET",
            path: url.replace(/^\/api/, ""),
            headers: req.headers,
            body,
          };

          if (isStreamRoute) {
            if (req.method === "OPTIONS") {
              res.statusCode = 204;
              res.end();
              return;
            }
            res.statusCode = 200;
            res.setHeader("Content-Type", "text/event-stream");
            res.setHeader("Cache-Control", "no-cache");
            res.setHeader("Connection", "keep-alive");
            res.setHeader("X-Accel-Buffering", "no");
            if (typeof res.flushHeaders === "function") {
              res.flushHeaders();
            }
            await handleStreamRequest(event, (chunk: string) => {
              res.write(chunk);
            });
            res.end();
            return;
          }

          const result = await handler(event);

          res.statusCode = result.statusCode;
          for (const [header, value] of Object.entries(result.headers || {})) {
            res.setHeader(header, value);
          }
          res.end(result.body);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : "Local API middleware error.",
            })
          );
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [react(), localLambdaApiPlugin(env)],
    test: {
      globals: true,
      environment: "jsdom",
      setupFiles: "./src/test/setup.ts",
      css: false,
    },
  };
});
