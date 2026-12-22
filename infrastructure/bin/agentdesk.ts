#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { AgentdeskStack } from "../lib/agentdesk-stack";

const app = new cdk.App();

const allowedOriginsRaw =
  process.env.ALLOWED_ORIGIN || app.node.tryGetContext("allowedOrigin") || "*";
const allowedOrigins = allowedOriginsRaw
  .split(",")
  .map((origin: string) => origin.trim())
  .filter(Boolean);

new AgentdeskStack(app, "AgentdeskStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION || "us-east-1",
  },
  allowedOrigins,
  llmProvider: process.env.LLM_PROVIDER || "groq",
  groqModel: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  anthropicModel: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-6",
});
