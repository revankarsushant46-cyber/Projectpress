import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { handleModelRequest, modelGatewayDocumentation, MODEL_ALLOWLIST } from "../worker/model-gateway.mjs";

// Real deterministic quality checks are included here, exactly as the Worker
// bundle includes the browser module. Network calls are never real.
globalThis.ProjectPressQuality = createRequire(import.meta.url)("../client/plan-quality.js");

const SITE = "https://projectpress.example";
const env = { GEMINI_API_KEY: "synthetic-fake-key-DO-NOT-USE" };
const spec = { sections: [
  { id: "abstract", title: "Abstract", required: true, minWords: 0, maxWords: 30, maxChars: 400 },
  { id: "results", title: "Results", required: true, maxWords: 40, maxChars: 400 },
] };
const evidence = [{ id: "source-1", text: "The fictional prototype consists of cardboard. The synthetic test ran 5 trials." }];
const validPlan = {
  schemaVersion: "projectpress.plan.v1",
  sections: [
    { id: "abstract", content: "The fictional prototype consists of cardboard.", evidenceIds: ["source-1"], missingFacts: [] },
    { id: "results", content: "The synthetic test ran 5 trials.", evidenceIds: ["source-1"], missingFacts: [] },
  ],
};
const validSynthetic = {
  schemaVersion: "projectpress.plan.v1",
  sections: [{ id: "summary", content: "A fictional project uses a cardboard model.", evidenceIds: ["synthetic-1"], missingFacts: [] }],
};
function req(path, { method = "POST", user = testUser(), origin = SITE, body, extraHeaders = {} } = {}) {
  return new Request(SITE + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(user ? { "oai-authenticated-user-id": user } : {}),
      ...(origin ? { origin } : {}),
      ...extraHeaders,
    },
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body ?? {}) }),
  });
}
let userCount = 0;
function testUser() { return "test-user-" + (++userCount); }
function providerResponse(plan, overrides = {}) {
  return new Response(JSON.stringify({
    candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ text: JSON.stringify(plan) }] }, ...overrides }],
  }), { headers: { "content-type": "application/json" } });
}
function fakeProvider({ plan = validPlan, status = 200, reply } = {}) {
  const calls = [];
  return {
    calls,
    async consumeModelQuota() { return true; },
    async fetchImpl(url, options) {
      const body = JSON.parse(options.body);
      calls.push({ url, options, body });
      if (reply) return reply(url, options, body);
      if (status !== 200) return new Response(JSON.stringify({ error: { message: "DO NOT EXPOSE: " + env.GEMINI_API_KEY } }), { status });
      const input = JSON.parse(body.contents[0].parts[0].text);
      return providerResponse(input.spec.sections[0].id === "summary" ? validSynthetic : plan);
    },
  };
}
async function call(path, user, body, provider, settings = env) {
  return handleModelRequest(req(path, { user, body }), settings, provider);
}
async function verifiedUser(provider, settings = env) {
  const user = testUser();
  const response = await call("/api/model/test", user, { consent: true }, provider, settings);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.verified, true);
  assert.match(result.verificationToken, /^\d{13}\.[a-f0-9]{64}$/);
  return { user, verificationToken: result.verificationToken };
}

test("unknown paths return null for Worker delegation", async () => {
  assert.equal(await handleModelRequest(req("/not-a-model-route"), env), null);
});
test("status is configured false with no key, never verifies inferred connection", async () => {
  const res = await handleModelRequest(req("/api/model/status", { method: "GET" }), {});
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, mode: "builtin", provider: "gemini", configured: false, verified: false, verifiedAt: null,
    model: "gemini-3.5-flash-lite", verificationScope: "recent synthetic test; 30-minute proof" });
  assert.match(res.headers.get("cache-control"), /no-store/);
});
test("configured key is not verified and is never disclosed", async () => {
  const res = await handleModelRequest(req("/api/model/status", { method: "GET" }), env);
  const output = await res.text();
  assert.equal(JSON.parse(output).configured, true);
  assert.equal(JSON.parse(output).verified, false);
  assert.ok(!output.includes(env.GEMINI_API_KEY));
});
test("all three endpoints require platform user identity", async () => {
  const provider = fakeProvider();
  for (const path of ["/api/model/status", "/api/model/test", "/api/plan"]) {
    const res = await handleModelRequest(req(path, { method: path.endsWith("status") ? "GET" : "POST", user: null, body: { consent: true } }), env, provider);
    assert.equal(res.status, 401);
  }
  assert.equal(provider.calls.length, 0);
});
test("POST must use exact same origin, including no missing origin", async () => {
  const provider = fakeProvider();
  for (const origin of [null, "https://other.example", SITE + ".evil.example", SITE + "/"]) {
    const res = await handleModelRequest(req("/api/model/test", { origin, body: { consent: true } }), env, provider);
    assert.equal(res.status, 403);
  }
  assert.equal(provider.calls.length, 0);
});
test("content type must be JSON, no upload fields are accepted", async () => {
  const provider = fakeProvider();
  let res = await handleModelRequest(req("/api/model/test", { body: { consent: true }, extraHeaders: { "content-type": "multipart/form-data" } }), env, provider);
  assert.equal(res.status, 415);
  res = await handleModelRequest(req("/api/plan", { body: { consent: true, spec, evidence, files: ["secret"] } }), env, provider);
  assert.equal(res.status, 400);
  res = await handleModelRequest(req("/api/model/test", { body: { consent: true, userEvidence: "private" } }), env, provider);
  assert.equal(res.status, 400);
  assert.equal(provider.calls.length, 0);
});
test("each invocation needs explicit true consent", async () => {
  const provider = fakeProvider();
  for (const val of [false, "true", 1, undefined]) {
    const res = await handleModelRequest(req("/api/model/test", { body: { consent: val } }), env, provider);
    assert.equal(res.status, 403);
  }
  assert.equal(provider.calls.length, 0);
});
test("missing key fails before external request", async () => {
  const provider = fakeProvider();
  const res = await call("/api/model/test", testUser(), { consent: true }, provider, {});
  assert.equal(res.status, 503);
  assert.equal(provider.calls.length, 0);
});
test("malformed and oversized request JSON rejected", async () => {
  const provider = fakeProvider();
  let res = await call("/api/model/test", testUser(), "{bad", provider);
  assert.equal(res.status, 400);
  res = await call("/api/model/test", testUser(), "x".repeat(modelGatewayDocumentation.requestLimitBytes + 1), provider);
  assert.equal(res.status, 413);
  assert.equal(provider.calls.length, 0);
});
test("synthetic test has fixed fictional input, strict provider endpoint and structured schema", async () => {
  const provider = fakeProvider();
  const { user, verificationToken } = await verifiedUser(provider);
  assert.equal(provider.calls.length, 1);
  const call = provider.calls[0];
  assert.equal(call.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
  assert.equal(call.options.redirect, "error");
  assert.equal(call.options.credentials, "omit");
  assert.equal(call.options.headers["x-goog-api-key"], env.GEMINI_API_KEY);
  assert.ok(!("origin" in call.options.headers));
  assert.equal(call.body.generationConfig.responseMimeType, "application/json");
  assert.ok(call.body.generationConfig.responseJsonSchema);
  assert.ok(!("tools" in call.body));
  assert.match(call.body.systemInstruction.parts[0].text, /untrusted reference data/);
  assert.equal(JSON.parse(call.body.contents[0].parts[0].text).evidence[0].id, "synthetic-1");
  const res = await handleModelRequest(req("/api/model/status", { method: "GET", user, extraHeaders: { "x-projectpress-verification": verificationToken } }), env, provider);
  assert.equal((await res.json()).verified, true);
  assert.equal(provider.calls.length, 1); // status never contacts provider
});
test("real plan cannot precede synthetic test", async () => {
  const provider = fakeProvider();
  const res = await call("/api/plan", testUser(), { consent: true, spec, evidence }, provider);
  assert.equal(res.status, 409);
  assert.equal(provider.calls.length, 0);
});
test("proof works across independent isolates but not for other user or key", async () => {
  const provider = fakeProvider();
  const { user, verificationToken } = await verifiedUser(provider);
  const fresh = await import("../worker/model-gateway.mjs?isolate2");
  const body = { consent: true, spec, evidence, verificationToken };
  let res = await fresh.handleModelRequest(req("/api/plan", { user, body }), env, provider);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).plan, validPlan);
  res = await fresh.handleModelRequest(req("/api/plan", { user: "different-user", body }), env, provider);
  assert.equal(res.status, 409);
  res = await fresh.handleModelRequest(req("/api/plan", { user, body }), { GEMINI_API_KEY: "rotated-fake-key" }, provider);
  assert.equal(res.status, 409);
  const changedProof = verificationToken.slice(0, -1) + (verificationToken.endsWith("a") ? "b" : "a");
  res = await fresh.handleModelRequest(req("/api/plan", { user, body: { ...body, verificationToken: changedProof } }), env, provider);
  assert.equal(res.status, 409);
  assert.equal(provider.calls.length, 2);
});
test("successful plan returns accepted structural JSON only, no secret", async () => {
  const provider = fakeProvider();
  const { user, verificationToken } = await verifiedUser(provider);
  const res = await call("/api/plan", user, { consent: true, spec, evidence, verificationToken }, provider);
  assert.equal(res.status, 200);
  const output = await res.text();
  assert.ok(!output.includes(env.GEMINI_API_KEY));
  assert.deepEqual(JSON.parse(output).plan, validPlan);
  assert.equal(provider.calls.length, 2);
});
test("invalid spec, excessive length, duplicate IDs and malformed evidence fail locally", async () => {
  const provider = fakeProvider();
  const { user, verificationToken } = await verifiedUser(provider);
  const cases = [
    { spec: { sections: [] }, evidence },
    { spec: { sections: [spec.sections[0], spec.sections[0]] }, evidence },
    { spec: { sections: [{ ...spec.sections[0], maxChars: 900000 }] }, evidence },
    { spec, evidence: [{ id: "a", text: " " }] },
    { spec, evidence: [evidence[0], evidence[0]] },
    { spec, evidence: [{ ...evidence[0], upload: "file-data" }] },
  ];
  for (const c of cases) {
    const res = await call("/api/plan", user, { consent: true, verificationToken, ...c }, provider);
    assert.equal(res.status, 400);
  }
  assert.equal(provider.calls.length, 1);
});
test("provider rate limit and errors are sanitized; no automatic retries", async () => {
  for (const status of [400, 401, 403, 404, 429, 500, 503]) {
    const provider = fakeProvider({ status });
    const user = testUser();
    const res = await call("/api/model/test", user, { consent: true }, provider);
    assert.equal(res.status, status === 429 ? 429 : 502);
    const responseText=await res.text();assert.ok(!responseText.includes(env.GEMINI_API_KEY));if(status>=500){assert.match(responseText,new RegExp("HTTP "+status));assert.match(responseText,/no automatic retry/i);}
    assert.equal(provider.calls.length, 1);
    const st = await handleModelRequest(req("/api/model/status", { method: "GET", user }), env, provider);
    assert.equal((await st.json()).verified, false);
  }
});
test("incomplete, nontext, malformed, and oversized provider responses not accepted", async () => {
  const replies = [
    () => new Response("not-json"),
    () => new Response("x".repeat(129 * 1024)),
    () => providerResponse(validSynthetic, { finishReason: "MAX_TOKENS" }),
    () => providerResponse(validSynthetic, { content: { role: "model", parts: [{ functionCall: {} }] } }),
    () => new Response(JSON.stringify({ candidates: [] })),
    () => providerResponse({ wrong: "schema" }),
    () => { throw new Error("secret network error: " + env.GEMINI_API_KEY); },
  ];
  for (const reply of replies) {
    const provider = fakeProvider({ reply });
    const res = await call("/api/model/test", testUser(), { consent: true }, provider);
    assert.equal(res.status, 502);
    assert.ok(!(await res.text()).includes(env.GEMINI_API_KEY));
    assert.equal(provider.calls.length, 1);
  }
});
test("synthetic connectivity check cannot pass with wrong or empty grounded content", async () => {
  const provider = fakeProvider({ reply: () => providerResponse({ ...validSynthetic, sections: [{ id: "summary", content: "An imaginary test.", evidenceIds: ["synthetic-1"], missingFacts: [] }] }) });
  const res = await call("/api/model/test", testUser(), { consent: true }, provider);
  assert.equal(res.status, 502);
  assert.equal((await res.json()).code, "synthetic_check_failed");
});
test("wrong order, unknown IDs, missing evidence, placeholder, unsupported numeric, overflow fail closed", async () => {
  const badSections = [
    [validPlan.sections[1], validPlan.sections[0]],
    [validPlan.sections[0], { ...validPlan.sections[1], evidenceIds: ["made-up"] }],
    [validPlan.sections[0], { ...validPlan.sections[1], evidenceIds: [] }],
    [validPlan.sections[0], { ...validPlan.sections[1], content: "TODO add result" }],
    [validPlan.sections[0], { ...validPlan.sections[1], content: "The synthetic test ran 500 trials." }],
    [validPlan.sections[0], { ...validPlan.sections[1], content: "word ".repeat(41) }],
    [validPlan.sections[0], { ...validPlan.sections[1], content: "", evidenceIds: [], missingFacts: [] }],
  ];
  for (const sections of badSections) {
    const provider = fakeProvider({ plan: { ...validPlan, sections } });
    const { user, verificationToken } = await verifiedUser(provider);
    const res = await call("/api/plan", user, { consent: true, spec, evidence, verificationToken }, provider);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).code, "invalid_model_plan");
    assert.equal(provider.calls.length, 2);
  }
});

const personalEnv = {...env, PROJECTPRESS_SESSION_SECRET: "test-server-only-signing-key-32chars-abcdefg"};
const personalKey = "fictional-personal-key-NOT-REAL";
function selectedProvider(provider, model, key = personalKey, {reply, status = 200, deniedQuota = false, quotaThrows = false} = {}) {
  const calls = [], quotaCalls = [], config = {mode: "byok", provider, model, key};
  return {
    calls, quotaCalls, config,
    async resolveModelConfig({user, request, env}) {
      assert.ok(user);
      assert.ok(request instanceof Request);
      assert.ok(env);
      return config;
    },
    async consumeModelQuota({config, user}) {
      quotaCalls.push({config, user});
      assert.equal("key" in config, false);
      if (quotaThrows) throw new Error("sensitive quota internal error " + personalKey);
      return {ok: !deniedQuota, limit: 30, remaining: deniedQuota ? 0 : 27, resetAt: "2026-12-25T00:00:00.000Z"};
    },
    async fetchImpl(url, options) {
      const body = JSON.parse(options.body);
      calls.push({url, options, body});
      if (reply) return reply(url, options, body);
      if (status !== 200) return new Response(JSON.stringify({error: {message: personalKey}}), {status});
      let data, result;
      if (provider === "gemini") {
        data = JSON.parse(body.contents[0].parts[0].text);
        result = data.spec.sections[0].id === "summary" ? validSynthetic : validPlan;
        return providerResponse(result);
      }
      if (provider === "openai") {
        data = JSON.parse(body.input);
        result = data.spec.sections[0].id === "summary" ? validSynthetic : validPlan;
        return new Response(JSON.stringify({status: "completed", output: [{type: "reasoning", summary: []},
          {type: "message", role: "assistant", status: "completed", content: [{type: "output_text", text: JSON.stringify(result)}]}]}));
      }
      if (provider === "anthropic") {
        data = JSON.parse(body.messages[0].content);
        result = data.spec.sections[0].id === "summary" ? validSynthetic : validPlan;
        return new Response(JSON.stringify({type: "message", role: "assistant", stop_reason: "end_turn",
          content: [{type: "thinking", thinking: "ignored"}, {type: "text", text: JSON.stringify(result)}]}));
      }
      throw new Error("unexpected provider");
    },
  };
}

test("server-selected built-in remains default when resolver returns null; quotas always gate outbound calls", async () => {
  const provider = fakeProvider();
  provider.resolveModelConfig = async () => null;
  const q = [];
  provider.consumeModelQuota = async ({config}) => {
    assert.equal(config.mode, "builtin");
    assert.equal(config.provider, "gemini");
    assert.equal("key" in config, false);
    q.push(config);
    return {ok: true, limit: 10, remaining: 9, resetAt: "2026-12-25T00:00:00.000Z"};
  };
  const user = testUser();
  let res = await call("/api/model/test", user, {consent: true}, provider);
  assert.equal(res.status, 200);
  const result = await res.json();
  assert.equal(result.mode, "builtin");
  assert.equal(result.provider, "gemini");
  assert.equal(result.quota.remaining, 9);
  assert.equal(provider.calls[0].options.headers["x-goog-api-key"], env.GEMINI_API_KEY);
  assert.equal(q.length, 1);
  res = await call("/api/plan", user, {consent: true, spec, evidence, verificationToken: result.verificationToken}, provider);
  assert.equal(res.status, 200);
  assert.equal(q.length, 2);
  assert.equal(provider.calls.length, 2);
  const noHook = fakeProvider();
  delete noHook.consumeModelQuota;
  res = await call("/api/model/test", testUser(), {consent: true}, noHook);
  assert.equal(res.status, 503);
  assert.equal(noHook.calls.length, 0);
});

test("all BYOK providers use explicit allowlisted model, real REST schema, personal key only", async () => {
  assert.ok(MODEL_ALLOWLIST.gemini.includes("gemini-4-neon"));
  assert.ok(MODEL_ALLOWLIST.openai.includes("gpt-6.3-astra"));
  assert.ok(MODEL_ALLOWLIST.anthropic.includes("claude-sonnet-5-6"));
  for (const [name, model, endpoint] of [
    ["gemini", "gemini-4-neon", "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent"],
    ["openai", "gpt-6.2-sol", "https://api.openai.com/v1/responses"],
    ["anthropic", "claude-sonnet-5-6", "https://api.anthropic.com/v1/messages"],
  ]) {
    const provider = selectedProvider(name, model);
    const user = testUser();
    let res = await handleModelRequest(req("/api/model/status", {method: "GET", user}), personalEnv, provider);
    const status = await res.json();
    assert.equal(status.mode, "byok");
    assert.equal(status.provider, name);
    assert.equal(status.model, model);
    assert.equal(status.configured, true);
    assert.equal(status.verified, false);
    assert.ok(!JSON.stringify(status).includes(personalKey));
    assert.equal(provider.calls.length, 0);
    assert.equal(provider.quotaCalls.length, 0);
    res = await call("/api/model/test", user, {consent: true}, provider, personalEnv);
    assert.equal(res.status, 200);
    const testResult = await res.json();
    assert.equal(testResult.mode, "byok");
    assert.equal(testResult.model, model);
    assert.equal(provider.calls.length, 1);
    assert.equal(provider.calls[0].url, endpoint);
    assert.equal(provider.calls[0].options.redirect, "error");
    assert.equal(provider.calls[0].options.credentials, "omit");
    assert.ok(!JSON.stringify(provider.calls[0].options.headers).includes(env.GEMINI_API_KEY));
    assert.ok(JSON.stringify(provider.calls[0].options.headers).includes(personalKey));
    assert.ok(!JSON.stringify(testResult).includes(personalKey));
    res = await call("/api/plan", user, {consent: true, spec, evidence, verificationToken: testResult.verificationToken}, provider, personalEnv);
    assert.equal(res.status, 200);
    const result = await res.json();
    assert.deepEqual(result.plan, validPlan);
    assert.equal(result.provider, name);
    assert.equal(result.quota.remaining, 27);
    assert.equal(provider.calls.length, 2);
    assert.equal(provider.quotaCalls.length, 2);
    const body = provider.calls[1].body;
    if (name === "openai") {
      assert.equal(body.store, false);
      assert.equal(body.text.format.type, "json_schema");
      assert.equal(body.text.format.strict, true);
      assert.equal(body.model, model);
    } else if (name === "anthropic") {
      assert.equal(provider.calls[1].options.headers["anthropic-version"], "2026-10-21");
      assert.equal(body.output_config.format.type, "json_schema");
      assert.equal(body.model, model);
    } else assert.equal(body.generationConfig.responseMimeType, "application/json");
    assert.ok(!("tools" in body));
    assert.ok(!JSON.stringify(body).includes(personalKey));
  }
});

test("invalid or incomplete personal selections never silently use shared credentials", async () => {
  for (const config of [
    {mode: "byok", provider: "custom", model: "https://evil.example", key: personalKey},
    {mode: "byok", provider: "gemini", model: "../secret", key: personalKey},
    {mode: "byok", provider: "openai", model: "arbitrary-model", key: personalKey},
    {mode: "byok", provider: "gemini", model: "gemini-4-neon", key: null},
    {mode: "builtin", provider: "openai", model: "gpt-6.3-astra", key: personalKey},
  ]) {
    const provider = fakeProvider();
    provider.resolveModelConfig = async () => config;
    const res = await call("/api/model/test", testUser(), {consent: true}, provider, personalEnv);
    assert.ok([400, 503].includes(res.status));
    assert.equal(provider.calls.length, 0);
  }
  const provider = fakeProvider();
  provider.resolveModelConfig = async () => {throw new Error("resolver failed: " + personalKey)};
  const res = await call("/api/model/test", testUser(), {consent: true}, provider, personalEnv);
  assert.equal(res.status, 500);
  assert.ok(!(await res.text()).includes(personalKey));
  assert.equal(provider.calls.length, 0);
});

test("personal proof requires independent server secret; changes in provider/model/key/mode invalidate genuine proof", async () => {
  const user = testUser();
  const provider = selectedProvider("gemini", "gemini-4-neon");
  let res = await call("/api/model/test", user, {consent: true}, provider, env);
  assert.equal(res.status, 503);
  assert.equal(provider.calls.length, 0);
  res = await call("/api/model/test", user, {consent: true}, provider, personalEnv);
  assert.equal(res.status, 200);
  const result = await res.json();
  const verificationToken = result.verificationToken;
  const fresh = await import("../worker/model-gateway.mjs?model-provider-switch-isolate");
  const body = {consent: true, spec, evidence, verificationToken};

  const same = selectedProvider("gemini", "gemini-4-neon");
  res = await fresh.handleModelRequest(req("/api/plan", {user, body}), personalEnv, same);
  assert.equal(res.status, 200);
  assert.equal(same.calls.length, 1);
  for (const selected of [
    selectedProvider("gemini", "gemini-4-carbon"),
    selectedProvider("gemini", "gemini-4-neon", "new-personal-key"),
    selectedProvider("openai", "gpt-6.3-astra"),
    fakeProvider(),
  ]) {
    res = await fresh.handleModelRequest(req("/api/plan", {user, body}), personalEnv, selected);
    assert.equal(res.status, 409);
    assert.equal(selected.calls.length, 0);
  }
  // User-known API key alone cannot forge the cross-isolate verification proof.
  res = await fresh.handleModelRequest(req("/api/plan", {user, body}), {...personalEnv, PROJECTPRESS_SESSION_SECRET: personalKey}, provider);
  assert.equal(res.status, 503);
  const remapped = selectedProvider("gemini", MODEL_ALLOWLIST.gemini[0], env.GEMINI_API_KEY);
  res = await fresh.handleModelRequest(req("/api/plan", {user, body}), personalEnv, remapped);
  assert.equal(res.status, 409);
});

test("provider credit/quota failures remain sanitized without fallback or retries", async () => {
  for (const [name, model, status, diagnostic, responseStatus, code] of [
    ["openai", "gpt-6.3-astra", 429, {code: "insufficient_quota", message: personalKey}, 402, "provider_credit_required"],
    ["anthropic", "claude-sonnet-5-6", 400, {message: "Your credit balance is too low to access the API " + personalKey}, 402, "provider_credit_required"],
    ["gemini", "gemini-4-neon", 429, {message: "rate limited " + personalKey}, 429, "provider_quota"],
    ["openai", "gpt-6-luna", 402, {message: personalKey}, 402, "provider_credit_required"],
  ]) {
    const provider = selectedProvider(name, model, personalKey, {reply: () => new Response(JSON.stringify({error: diagnostic}), {status})});
    const res = await call("/api/model/test", testUser(), {consent: true}, provider, personalEnv);
    assert.equal(res.status, responseStatus);
    const out = await res.text();
    assert.equal(JSON.parse(out).code, code);
    assert.ok(!out.includes(personalKey));
    assert.equal(provider.calls.length, 1);
    assert.equal(provider.quotaCalls.length, 1);
  }
});

test("local quota denied or unavailable blocks every external request, remains fail closed", async () => {
  for (const flags of [{deniedQuota: true}, {quotaThrows: true}]) {
    const provider = selectedProvider("openai", "gpt-6-luna", personalKey, flags);
    const res = await call("/api/model/test", testUser(), {consent: true}, provider, personalEnv);
    assert.equal(res.status, flags.deniedQuota ? 429 : 503);
    assert.ok(!(await res.text()).includes(personalKey));
    assert.equal(provider.calls.length, 0);
    assert.equal(provider.quotaCalls.length, 1);
  }
});

test("refusals, tool calls, incomplete personal outputs do not turn into accepted plans", async () => {
  const cases = [
    ["openai", "gpt-6-luna", {status: "completed", output: [{type: "message", role: "assistant", status: "completed", content: [{type: "refusal", refusal: "no"}]}]}],
    ["openai", "gpt-6-luna", {status: "completed", output: [{type: "function_call", name: "unexpected"}]}],
    ["openai", "gpt-6-luna", {status: "incomplete", output: []}],
    ["anthropic", "claude-haiku-5-5", {type: "message", role: "assistant", stop_reason: "tool_use", content: [{type: "tool_use"}]}],
    ["anthropic", "claude-haiku-5-5", {type: "message", role: "assistant", stop_reason: "max_tokens", content: [{type: "text", text: "{}"}]}],
  ];
  for (const [name, model, value] of cases) {
    const provider = selectedProvider(name, model, personalKey, {reply: () => new Response(JSON.stringify(value))});
    const res = await call("/api/model/test", testUser(), {consent: true}, provider, personalEnv);
    assert.equal(res.status, 502);
    assert.equal(provider.calls.length, 1);
  }
});

test("provider or model cannot be selected via untrusted generation body; per-call consent still required for personal model", async () => {
  const provider = selectedProvider("gemini", "gemini-4-neon");
  const user = testUser();
  for (const body of [{consent: true, apiKey: personalKey}, {consent: true, provider: "openai"}, {consent: true, model: "gemini-4-carbon"}, {consent: false}]) {
    const res = await call("/api/model/test", user, body, provider, personalEnv);
    assert.ok([400, 403].includes(res.status));
  }
  assert.equal(provider.calls.length, 0);
  assert.equal(provider.quotaCalls.length, 0);
});

test("Gemini authorization diagnostics distinguish known restricted, verification and invalid key errors without exposing provider payloads", async () => {
  const cases = [
    [403,"FREE_TIER_VERIFICATION_REQUIRED","Project hidden-project must be verified","gemini_verification_required"],
    [403,"","The Gemini API free tier is not available for this project.","gemini_project_restricted"],
    [403,"","Your project has been denied access. Please contact support.","gemini_project_restricted"],
    [400,"API_KEY_INVALID","invalid","gemini_key_invalid"],
    [403,"API_KEY_SERVICE_BLOCKED","service blocked","gemini_key_restriction"],
    [403,"API_KEY_HTTP_REFERRER_BLOCKED","referrer blocked","gemini_key_restriction"],
    [401,"","unrecognized","provider_access_denied"],
  ];
  for (const [status,reason,message,expected] of cases) {
    const provider=fakeProvider({reply:()=>new Response(JSON.stringify({error:{code:status,message:message+" "+env.GEMINI_API_KEY+" hidden-project",details:[{"@type":"type.googleapis.com/google.rpc.ErrorInfo",reason,metadata:{secret:"hidden-project"}}]}}),{status})});
    const response=await call("/api/model/test",testUser(),{consent:true},provider);
    assert.equal(response.status,502);
    const text=await response.text();
    assert.equal(JSON.parse(text).code,expected);
    assert.ok(!text.includes("hidden-project")&&!text.includes(env.GEMINI_API_KEY));
    assert.equal(provider.calls.length,1);
  }
});

test("template merge requires consent and verification and uses dedicated format instruction", async ()=>{
 const provider=fakeProvider({reply:(url,options,body)=>{
  if(body.systemInstruction.parts[0].text.includes("fictional")){} // same endpoint for probes and merge
  const data=JSON.parse(body.contents[0].parts[0].text);
  if(data.spec.sections[0].id==="summary")return providerResponse(validSynthetic);
  assert.match(body.systemInstruction.parts[0].text,/merge template format references/i);
  assert.deepEqual(data.spec.sections.map(x=>x.id),["outline","review"]);
  return providerResponse({schemaVersion:"projectpress.plan.v1",sections:[
   {id:"outline",content:"Introduction\nObjectives",evidenceIds:["format-a"],missingFacts:[]},
   {id:"review",content:"Review the cover reference.",evidenceIds:["format-a"],missingFacts:[]}
  ]});
 }});
 const sources=[{id:"format-a",text:"Template requires Introduction and Objectives; review the cover reference."}];
 const user=testUser();
 assert.equal((await call("/api/template/merge",user,{consent:false,evidence:sources},provider)).status,403);
 assert.equal((await call("/api/template/merge",user,{consent:true,evidence:sources},provider)).status,409);
 assert.equal(provider.calls.length,0);
 const check=await call("/api/model/test",user,{consent:true},provider);assert.equal(check.status,200);
 const {verificationToken}=await check.json();
 const answer=await call("/api/template/merge",user,{consent:true,evidence:sources,verificationToken},provider);
 assert.equal(answer.status,200);assert.equal((await answer.json()).plan.sections[0].content,"Introduction\nObjectives");
 assert.equal(provider.calls.length,2);
});

test("report format guidance is separately supplied from project evidence after consent",async()=>{
 const provider=fakeProvider(),{user,verificationToken}=await verifiedUser(provider);
 const result=await call("/api/plan",user,{consent:true,spec,evidence,formatRules:"Use headings and include the requested method subsection.",verificationToken},provider);
 assert.equal(result.status,200);
 const data=JSON.parse(provider.calls[1].body.contents[0].parts[0].text);
 assert.equal(data.formatRules,"Use headings and include the requested method subsection.");
 assert.deepEqual(data.evidence,evidence);
 assert.equal((await call("/api/plan",user,{consent:true,spec,evidence,formatRules:"x".repeat(14001),verificationToken},provider)).status,400);
 assert.equal(provider.calls.length,2);
});
