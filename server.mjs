import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let input;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }
  if (typeof input?.text !== "string" || !input.text.trim()) {
    return json(response, 400, { status: "invalid_input" });
  }

  let output = { status: "manual_review", topic: null, draft: null };
  try {
    const result = JSON.parse(await classify(input.text.trim(), {
      signal: AbortSignal.timeout(300),
    }));
    if (result !== null && typeof result === "object" && !Array.isArray(result)
        && ["delivery", "pricing", "other"].includes(result.topic)
        && typeof result.draft === "string" && result.draft.trim()) {
      output = { status: "ready", topic: result.topic, draft: result.draft.trim() };
    }
  } catch {
    // Provider failures leave the request available for manual review.
  }
  return json(response, 200, output);
}

createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch (error) {
    console.error("Triage request failed:", error);
    json(response, 500, { status: "server_error" });
  }
}).listen(Number(process.env.PORT || 3000), "127.0.0.1", function () {
  console.log(`Listening on http://127.0.0.1:${this.address().port}`);
});
