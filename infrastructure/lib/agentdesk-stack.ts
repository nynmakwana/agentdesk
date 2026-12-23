import * as path from "path";
import * as cdk from "aws-cdk-lib";
import * as apigatewayv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as integrations from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";

export interface AgentdeskStackProps extends cdk.StackProps {
  /** Allowed browser origins for CORS (set ALLOWED_ORIGIN in production). */
  allowedOrigins?: string[];
  /** Active LLM provider ("groq" | "anthropic"). Defaults to "groq". */
  llmProvider?: string;
  /** Groq model ID used when LLM_PROVIDER=groq. */
  groqModel?: string;
  /** Anthropic Claude model ID used when LLM_PROVIDER=anthropic. */
  anthropicModel?: string;
}

export class AgentdeskStack extends cdk.Stack {
  public readonly apiUrl: string;

  constructor(scope: Construct, id: string, props: AgentdeskStackProps = {}) {
    super(scope, id, props);

    const allowedOrigins = props.allowedOrigins?.length
      ? props.allowedOrigins
      : ["*"];
    const llmProvider = props.llmProvider || "groq";
    const groqModel = props.groqModel || "openai/gpt-oss-120b";
    const groqApiKey = process.env.GROQ_API_KEY || "";
    const anthropicModel = props.anthropicModel || "claude-sonnet-5-6";
    const anthropicApiKey = process.env.ANTHROPIC_API_KEY || "";

    const logGroup = new logs.LogGroup(this, "AgentHandlerLogGroup", {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const agentHandler = new lambda.Function(this, "AgentHandler", {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(path.join(__dirname, "../lambda")),
      timeout: cdk.Duration.seconds(30),
      memorySize: 256,
      logGroup,
      environment: {
        LLM_PROVIDER: llmProvider,
        GROQ_API_KEY: groqApiKey,
        GROQ_MODEL: groqModel,
        ANTHROPIC_API_KEY: anthropicApiKey,
        ANTHROPIC_MODEL: anthropicModel,
        ALLOWED_ORIGIN: allowedOrigins.join(","),
        MAX_AGENT_ITERATIONS: "5",
        SUPABASE_URL: process.env.SUPABASE_URL || "",
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
      },
      description:
        "AgentDesk AI customer support agent handler (Groq / Anthropic Claude + tool calling)",
    });

    const httpApi = new apigatewayv2.HttpApi(this, "AgentdeskHttpApi", {
      apiName: "agentdesk-api",
      description: "Public HTTP API for AgentDesk customer support agent",
      corsPreflight: {
        allowOrigins: allowedOrigins,
        allowMethods: [
          apigatewayv2.CorsHttpMethod.POST,
          apigatewayv2.CorsHttpMethod.GET,
          apigatewayv2.CorsHttpMethod.PATCH,
          apigatewayv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ["Content-Type"],
        maxAge: cdk.Duration.hours(1),
      },
    });

    const lambdaIntegration = new integrations.HttpLambdaIntegration(
      "AgentHandlerIntegration",
      agentHandler
    );

    httpApi.addRoutes({
      path: "/chat",
      methods: [apigatewayv2.HttpMethod.POST],
      integration: lambdaIntegration,
    });

    httpApi.addRoutes({
      path: "/health",
      methods: [apigatewayv2.HttpMethod.GET],
      integration: lambdaIntegration,
    });

    httpApi.addRoutes({
      path: "/tickets",
      methods: [apigatewayv2.HttpMethod.GET],
      integration: lambdaIntegration,
    });

    httpApi.addRoutes({
      path: "/tickets/{ticketId}",
      methods: [apigatewayv2.HttpMethod.PATCH],
      integration: lambdaIntegration,
    });

    httpApi.addRoutes({
      path: "/graphql",
      methods: [apigatewayv2.HttpMethod.POST],
      integration: lambdaIntegration,
    });

    // Separate streaming Lambda exposed via Function URL with RESPONSE_STREAM invoke mode.
    const streamLogGroup = new logs.LogGroup(this, "AgentStreamLogGroup", {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const agentStreamHandler = new lambda.Function(this, "AgentStreamHandler", {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.streamHandler",
      code: lambda.Code.fromAsset(path.join(__dirname, "../lambda")),
      timeout: cdk.Duration.seconds(60),
      memorySize: 256,
      logGroup: streamLogGroup,
      environment: {
        LLM_PROVIDER: llmProvider,
        GROQ_API_KEY: groqApiKey,
        GROQ_MODEL: groqModel,
        ANTHROPIC_API_KEY: anthropicApiKey,
        ANTHROPIC_MODEL: anthropicModel,
        ALLOWED_ORIGIN: allowedOrigins.join(","),
        MAX_AGENT_ITERATIONS: "5",
        SUPABASE_URL: process.env.SUPABASE_URL || "",
        SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
      },
      description:
        "AgentDesk real-time SSE streaming Lambda (RESPONSE_STREAM Function URL)",
    });

    const streamFunctionUrl = agentStreamHandler.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
      invokeMode: lambda.InvokeMode.RESPONSE_STREAM,
      cors: {
        allowedOrigins,
        allowedMethods: [lambda.HttpMethod.POST],
        allowedHeaders: ["Content-Type"],
        maxAge: cdk.Duration.hours(1),
      },
    });

    // Apply conservative default throttling to protect API credits.
    const defaultStage = httpApi.defaultStage?.node
      .defaultChild as apigatewayv2.CfnStage | undefined;
    if (defaultStage) {
      defaultStage.defaultRouteSettings = {
        throttlingRateLimit: 10,
        throttlingBurstLimit: 20,
      };
    }

    this.apiUrl = httpApi.url || "";

    new cdk.CfnOutput(this, "ApiUrl", {
      value: this.apiUrl,
      description: "Base URL for the AgentDesk HTTP API",
    });

    new cdk.CfnOutput(this, "ChatEndpoint", {
      value: `${this.apiUrl}chat`,
      description: "POST endpoint for the AgentDesk chat agent (set as VITE_API_URL base)",
    });

    new cdk.CfnOutput(this, "HealthEndpoint", {
      value: `${this.apiUrl}health`,
      description: "GET health check endpoint",
    });

    new cdk.CfnOutput(this, "GraphqlEndpoint", {
      value: `${this.apiUrl}graphql`,
      description: "POST read-only GraphQL endpoint",
    });

    new cdk.CfnOutput(this, "StreamUrl", {
      value: streamFunctionUrl.url,
      description: "POST SSE streaming Function URL (set as VITE_STREAM_URL)",
    });
  }
}
