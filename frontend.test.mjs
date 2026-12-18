import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

function setup() {
  const elements = Object.fromEntries(["form", "#message", "#status", "#details", "#topic", "#draft"].map(key => [key, {
    value: "", textContent: "", hidden: true, dataset: {}, attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    focus() {},
    addEventListener(name, callback) { this.submit = callback; },
  }]));
  const requests = [];
  runInNewContext(script, {
    document: { querySelector: selector => elements[selector] },
    AbortController,
    fetch: (url, options) => new Promise((resolve, reject) => {
      requests.push({ signal: options.signal, reject, respond: result => resolve({
        ok: true, status: 200, json: async () => result,
      }) });
    }),
  });
  return { elements, requests, submit(text) {
    elements["#message"].value = text;
    return elements.form.submit({ preventDefault() {} });
  } };
}

for (const staleOutcome of ["success", "error"]) {
  test(`stale ${staleOutcome} cannot overwrite result or clear loading`, async () => {
    const { elements, requests, submit } = setup();
    const old = submit("доставка");
    const current = submit("стоимость");
    assert.equal(requests[0].signal.aborted, true);
    if (staleOutcome === "success") requests[0].respond({ status: "ready", topic: "delivery", draft: "Старый" });
    else requests[0].reject(new Error("Late failure"));
    await old;
    assert.equal(elements.form.attributes["aria-busy"], "true");
    assert.equal(elements["#draft"].textContent, "");
    requests[1].respond({ status: "ready", topic: "pricing", draft: "Новый" });
    await current;
    assert.equal(elements["#topic"].textContent, "Стоимость");
    assert.equal(elements["#draft"].textContent, "Новый");
    assert.equal(elements.form.attributes["aria-busy"], "false");
  });
}

test("late success cannot overwrite an already displayed fresh result", async () => {
  const { elements, requests, submit } = setup();
  const old = submit("доставка");
  const current = submit("стоимость");
  requests[1].respond({ status: "ready", topic: "pricing", draft: "Новый" });
  await current;
  requests[0].respond({ status: "ready", topic: "delivery", draft: "Старый" });
  await old;
  assert.equal(elements["#draft"].textContent, "Новый");
  assert.equal(elements["#topic"].textContent, "Стоимость");
});

test("empty submission cancels pending request without fetching", async () => {
  const { elements, requests, submit } = setup();
  const pending = submit("доставка");
  await submit("  ");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, true);
  requests[0].reject(new Error("Aborted"));
  await pending;
  assert.equal(elements["#status"].textContent, "Введите непустой текст заявки.");
  assert.equal(elements.form.attributes["aria-busy"], "false");
});
