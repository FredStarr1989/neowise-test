import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";

let server;
let baseUrl;
let exited;

before(async () => {
  server = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL(".", import.meta.url),
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  exited = once(server, "exit");
  let diagnostics = "";
  server.stderr.setEncoding("utf8").on("data", chunk => { diagnostics += chunk; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${diagnostics}`)), 5000);
    let output = "";
    server.stdout.setEncoding("utf8").on("data", chunk => {
      output += chunk;
      const match = output.match(/Listening on (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) {
        baseUrl = match[1];
        clearTimeout(timer);
        resolve();
      }
    });
    server.once("error", error => { clearTimeout(timer); reject(error); });
    server.once("exit", code => {
      clearTimeout(timer);
      reject(new Error(`Server exited (${code}): ${diagnostics}`));
    });
  });
});

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) server.kill();
  await exited;
});

async function check(body, status, expected) {
  const response = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), expected);
}

for (const [text, topic] of [
  ["  Когда доставка?  ", "delivery"],
  ["Какая стоимость?", "pricing"],
  ["Здравствуйте", "other"],
]) {
  test(`ready: ${topic}`, () => check(JSON.stringify({ text }), 200, {
    status: "ready", topic, draft: "Спасибо за обращение. Уточним детали заявки.",
  }));
}

const invalidInputs = [
  ["empty string", { text: "" }], ["whitespace", { text: " \n\t " }],
  ["missing text", {}], ...[null, [], 42, true, false, {}].map(text => [`text ${JSON.stringify(text)}`, { text }]),
  ...[null, [], 42, true, "hello"].map(value => [`root ${JSON.stringify(value)}`, value]),
];
for (const [name, value] of invalidInputs) {
  test(`invalid input: ${name}`, () => check(JSON.stringify(value), 400, { status: "invalid_input" }));
}
for (const [name, body] of [["malformed JSON", '{"text":'], ["empty body", ""]]) {
  test(`invalid input: ${name}`, () => check(body, 400, { status: "invalid_input" }));
}

for (const marker of ["timeout", "error", "bad-json", "bad-topic", "empty-draft"]) {
  test(`manual review: ${marker}`, async () => {
    const start = performance.now();
    await check(JSON.stringify({ text: `[${marker}]` }), 200, {
      status: "manual_review", topic: null, draft: null,
    });
    if (marker === "timeout") assert.ok(performance.now() - start < 1000, "Must not wait the full 1200 ms");
  });
}

test("server remains available after model failure", async () => {
  await check(JSON.stringify({ text: "[error]" }), 200, { status: "manual_review", topic: null, draft: null });
  await check(JSON.stringify({ text: "доставка" }), 200, {
    status: "ready", topic: "delivery", draft: "Спасибо за обращение. Уточним детали заявки.",
  });
});
