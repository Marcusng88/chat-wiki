import { chromium } from "playwright";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";

const url = process.argv[2] || "http://127.0.0.1:4173/";
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || "chrome",
  args: ["--disable-gpu", "--renderer-process-limit=2"],
});
const page = await browser.newPage({ viewport: { width: 1350, height: 860 } });
page.setDefaultNavigationTimeout(90000);
page.setDefaultTimeout(25000);
const errors = [],
  network = [];
page.on("pageerror", (e) => {
  console.log("ERROR", e.message.slice(0, 250));
  errors.push(e.message);
});
page.on("console", (m) => {
  if (m.type() === "error") console.log(m.text().slice(0, 240));
});
page.on("request", (r) => {
  if (r.url().startsWith("http"))
    network.push([
      r.method(),
      new URL(r.url()).origin,
      new URL(r.url()).pathname,
    ]);
});
page.on("response", (r) => {
  if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
});
const button = (name) => page.getByRole("button", { name, exact: true });
const ready = (n) =>
  page.waitForFunction(
    (n) =>
      document.querySelectorAll(".material-row").length === n &&
      !document.querySelector(
        ".material-row .busy,.material-row.is-failed,.material-row .spinner",
      ) &&
      document
        .querySelector(".panel-header .meta")
        ?.textContent.includes(n + " / " + n),
    n,
    { timeout: 90000 },
  );
const shot = async (name) => {
  if (process.env.CAPTURE)
    await page.screenshot({
      animations: "disabled",
      path: process.env.CAPTURE + "/" + name + ".png",
    });
};
const ask = async (q) => {
  await page.locator(".chat-input textarea").fill(q);
  await button("Send").click();
};
const confirm = (label) =>
  page.getByRole("alertdialog").getByRole("button", { name: label }).click();
async function result(expected) {
  await page
    .locator(".msg-row.agent")
    .last()
    .locator(".openui-block")
    .waitFor({ timeout: 180000 });
  await page.locator(".chat-input:not(.disabled)").waitFor();
  const text = await page.locator(".msg-row.agent").last().innerText();
  console.log("REPLY", text.slice(0, 500));
  assert.match(text, expected);
}
async function checkEvidence() {
  const quotes = page
    .locator(".msg-row.agent")
    .last()
    .locator(".openui-block button");
  assert.ok(await quotes.count());
  for (const item of await quotes.all()) {
    const excerpt = await item.locator("span").last().textContent();
    await item.click();
    const mark = page.locator(".detail-raw mark");
    await mark.waitFor();
    assert.equal(await mark.textContent(), excerpt);
    assert.ok(
      (await page.locator(".detail-raw").textContent()).includes(excerpt),
    );
    await page.locator(".back-btn").click();
  }
}
const upload = (files) =>
  page.locator(".upload-zone input").setInputFiles(files);
const choose = async (pattern) => {
  const picked = page.locator(".hitl-source").filter({ hasText: pattern });
  await picked.click();
  await button("Use this one").click();
};
try {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await ready(2);
  console.log("Original shell loaded");
  await shot("workspace");
  for (const width of [320, 390, 820, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    if (width === 390) {
      await shot("mobile-next");
      await button("Open sources").click();
      await page.locator(".left-panel.open").waitFor();
      await page
        .locator(".mobile-backdrop")
        .click({ position: { x: width - 8, y: 80 } });
    }
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.querySelector(".chat-input-wrap").getBoundingClientRect()
            .right <=
            innerWidth + 1,
      ),
      "overflow at " + width,
    );
  }
  await page.getByTestId("theme-toggle").click();
  await page.getByTestId("theme-toggle").click();
  await button("Collapse sources").click();
  await button("Expand sources").click();
  await page.locator(".suggestion-chip").filter({ hasText: "Aurora" }).click();
  await page.locator(".hitl-source").first().waitFor();
  await shot("review");
  await choose(/21, 2027/);
  await result(/21, 2027/);
  assert.match(
    await page.locator(".openui-block").last().innerText(),
    /FLAN-T5/,
  );
  await checkEvidence();
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready(2);
  assert.equal(await page.locator(".material-row.has-conflict").count(), 0);
  assert.ok(await page.locator(".openui-block").count());
  await upload(
    [
      [
        "Dispatch.md",
        "The Skylark access code is BERYL-726.\nThe telescope is stored in Juniper Hall.",
      ],
      ["Change.txt", "The Skylark access code is MICA-415."],
    ].map(([name, text]) => ({
      name,
      buffer: Buffer.from(text),
      mimeType: "text/plain",
    })),
  );
  await ready(4);
  await page.locator(".resolver-btn").click();
  await confirm("Start checking");
  await page.getByText("All files checked", { exact: true }).waitFor();
  await ask("What is the Skylark access code?");
  await page.locator(".hitl-source").first().waitFor();
  assert.equal(await page.locator(".hitl-source").count(), 2);
  await choose(/BERYL/);
  await result(/726/);
  assert.match(
    await page.locator(".openui-block").last().innerText(),
    /FLAN-T5/,
  );
  await checkEvidence();
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready(4);
  await ask("What is the Skylark access code?");
  await result(/726/);
  assert.equal(await page.locator(".hitl-source").count(), 0);
  await page.locator(".chat-input-bottom .ghost-btn").click();
  await ask("Juniper");
  await result(/Keyword search/i);
  await checkEvidence();
  await page
    .locator(".material-row")
    .filter({ hasText: "Dispatch.md" })
    .click();
  await page.locator(".detail-body .md").waitFor();
  console.log("WIKI", await page.locator(".detail-body").innerText());
  assert.doesNotMatch(
    await page.locator(".detail-body").innerText(),
    /slums|city/i,
  );
  await button("Metadata").click();
  await page.locator(".entity-chip").first().waitFor();
  await page.locator(".back-btn").click();
  const isolated = await browser.newPage();
  await isolated.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
  await isolated.locator(".material-row").first().waitFor();
  assert.equal(await isolated.locator(".material-row").count(), 2);
  assert.doesNotMatch(
    await isolated.locator("body").innerText(),
    /Skylark|Dispatch.md/i,
  );
  await isolated.close();
  await button("New chat").click();
  await confirm("New chat");
  await page
    .locator(".suggestion-chip")
    .filter({ hasText: "List my sources" })
    .click();
  await result(/Dispatch.md/i);
  await button("Reset").click();
  // The app reloads on reset. Wait for that navigation before deliberately
  // reloading a second time to check the persistent snapshot.
  await Promise.all([
    page.waitForEvent("domcontentloaded", { timeout: 90000 }),
    confirm("Reset library"),
  ]);
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".material-row").length === 2 &&
      document.querySelectorAll(".material-row.has-conflict").length === 2,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready(2);
  assert.equal(await page.locator(".openui-block").count(), 0);
  assert.equal(await page.locator(".material-row.has-conflict").count(), 2);
  // A note or skip must leave the claim open for the next question.
  await ask("When is the Aurora launch?");
  await button("Change something").click();
  await page.locator(".hitl-note-input").fill("Give the date from the bulletin.");
  await button("Send note").click();
  await result(/MiniLM/);
  await ask("When is the Aurora launch?");
  await button("Skip").click();
  await result(/MiniLM/);
  assert.equal(await page.locator(".material-row.has-conflict").count(), 2);
  console.log("PASS change request and skip kept the claim open");
  assert.deepEqual(errors, []);
  assert.deepEqual(
    network.filter(
      ([method, origin]) => origin !== new URL(url).origin || method !== "GET",
    ),
    [],
  );
  console.log(
    "PASS original UI, approved 2 independent conflicts, exact citations, wiki, search, reload, isolation and reset",
    network.length,
    "requests,",
    network.filter((r) => r[2].endsWith(".onnx")).length,
    "ONNX",
  );
  if (process.argv.includes("--formats")) {
    const fixture = await browser.newPage();
    await fixture.setContent(
      '<body style="padding:45px;font:40px Arial">Juniper Harbor</body>',
    );
    const pdf = await fixture.pdf();
    const png = await fixture.screenshot({
      clip: { x: 0, y: 0, width: 500, height: 150 },
    });
    const pptx = zipSync({
      "ppt/slides/slide1.xml": strToU8(
        '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>Juniper Harbor</a:t></a:r></a:p></p:sld>',
      ),
    });
    await fixture.close();
    let n = 2;
    for (const [ext, buffer, mimeType] of [
      ["pdf", pdf, "application/pdf"],
      [
        "pptx",
        Buffer.from(pptx),
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ],
      ["png", png, "image/png"],
    ]) {
      const name = "report." + ext;
      await upload([{ name, mimeType, buffer }]);
      await ready(++n);
      await page.locator(".material-row").filter({ hasText: name }).click();
      await button("Raw").click();
      await page
        .locator(".detail-raw")
        .filter({ hasText: /Juniper Harbor/i })
        .waitFor();
      console.log("PASS", ext);
      await page.locator(".back-btn").click();
    }
  }
} catch (e) {
  console.log(
    (
      await page
        .locator("body")
        .innerText()
        .catch(() => "")
    ).slice(-1500),
  );
  await shot("failure");
  throw e;
} finally {
  await browser.close();
}
