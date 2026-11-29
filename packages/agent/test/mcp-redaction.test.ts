import assert from "node:assert/strict";
import { test } from "node:test";
import { mcpConfiguredSecrets, mcpOAuthSecrets, redactMcpDisplay } from "../src/mcp-redaction.ts";

test("MCP display scrub preserves usage numbers and tool schema while masking credentials", () => {
  const source = { usage: { inputTokens: 9, totalTokens: 11 },
    inputSchema: { type: "object", properties: { access_token: { type: "string" } } },
    arguments: { access_token: "synthetic-private", id: 7 },
    content: 'response {"refresh_token":"synthetic-rotated"} Bearer synthetic-bearer',
    error: "https://user:synthetic-pass@localhost/mcp?code=synthetic-code&ok=1",
    result: "echo synthetic-config-secret" };
  const display = redactMcpDisplay(source, ["synthetic-config-secret"]) as typeof source;
  assert.deepEqual(display.usage, source.usage);
  assert.deepEqual(display.inputSchema, source.inputSchema);
  assert.equal(display.arguments.id, 7);
  assert.equal(JSON.stringify(display).includes("synthetic-"), false);
  assert.match(display.error, /ok=1/);
  assert.equal(source.arguments.access_token, "synthetic-private", "display transformation must not alter execution arguments");
});

test("MCP secrets resolve Pi environment templates without running command providers", () => {
  process.env.VELA_MCP_REDACTION_FIXTURE = "synthetic-env-private";
  try {
    const secrets = mcpConfiguredSecrets([{ headers: {
      Authorization: "Bearer $VELA_MCP_REDACTION_FIXTURE",
      "X-Key": "${VELA_MCP_REDACTION_FIXTURE}",
      "X-Command": "!throw-if-executed",
    }, oauth: { clientSecret: "synthetic-client-private" } }]);
    assert.ok(secrets.includes("synthetic-env-private"));
    assert.ok(secrets.includes("synthetic-client-private"));
    assert.equal(secrets.includes("!throw-if-executed"), false);
    assert.equal(redactMcpDisplay("echo synthetic-env-private", secrets), "echo ••••••••");
  } finally { delete process.env.VELA_MCP_REDACTION_FIXTURE; }
});

test("stored OAuth state masks its credentials but not its public discovery metadata", () => {
  // Shape of Pi's McpOAuthState per server, with metadata like Notion's and Cloudflare's discovery documents.
  const store = {
    '["notion","https://mcp.notion.com/mcp"]': {
      serverUrl: "https://mcp.notion.com/mcp",
      clientInformation: { client_id: "synthetic-client-id", client_secret: "synthetic-client-secret", registration_access_token: "synthetic-registration",
        redirect_uris: ["http://127.0.0.1:1/callback"], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
      tokens: { access_token: "synthetic-access", refresh_token: "synthetic-refresh", token_type: "bearer", scope: "default" },
      tokensExpireAt: 1,
      codeVerifier: "synthetic-verifier",
      oauthState: "synthetic-state",
      discovery: {
        authorizationServerUrl: "https://mcp.notion.com",
        authorizationServerMetadata: { issuer: "https://mcp.notion.com", scopes_supported: ["default"], response_types_supported: ["code"],
          response_modes_supported: ["query"], token_endpoint_auth_methods_supported: ["client_secret_basic", "none"], code_challenge_methods_supported: ["S256"] },
        resourceMetadata: { scopes_supported: ["default"], bearer_methods_supported: ["header"] },
      },
    },
  };
  const secrets = mcpOAuthSecrets(store);
  assert.deepEqual(secrets.sort(), ["synthetic-access", "synthetic-client-secret", "synthetic-refresh", "synthetic-registration", "synthetic-state", "synthetic-verifier"]);
  const prompt = "Use tab.query({ref}). Calls default to 30 seconds. Handle code blocks; send header none with S256.";
  assert.equal(redactMcpDisplay(prompt, secrets), prompt);
  assert.equal(redactMcpDisplay("Authorization: Bearer synthetic-access", secrets), "Authorization: Bearer ••••••••");
  assert.deepEqual(mcpOAuthSecrets(undefined), []);
});
