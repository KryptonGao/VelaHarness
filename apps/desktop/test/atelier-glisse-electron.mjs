import assert from "node:assert/strict";

const rail = '.atelier-hero-row .atelier-mode-glass [role="radiogroup"]:not([inert])';
const holdMs = 150;

function checkPng(headerUrl, size, density, round, label) {
  const prefix = "data:image/png;base64,";
  assert.ok(headerUrl?.startsWith(prefix), `${label} uses a generated PNG`);
  const header = Buffer.from(headerUrl.slice(prefix.length), "base64");
  assert.equal(header.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${label} PNG signature`);
  assert.equal(header.toString("ascii", 12, 16), "IHDR", `${label} PNG header`);
  assert.deepEqual([header.readUInt32BE(16), header.readUInt32BE(20)],
    size.map(cssPixels => round(cssPixels * density)), `${label} PNG dimensions at ${density}×`);
}

export async function checkAtelierGlisse({ evaluate, until, webContents }) {
  await until(() => evaluate(selector => document.querySelector(selector)?.hasAttribute("data-ready"), rail), "new chat glass rail");
  assert.equal(await evaluate(selector => document.querySelector(selector).dataset.glisseHoldMs, rail), String(holdMs));
  assert.deepEqual(await evaluate(selector => [...document.querySelectorAll(`${selector} [role="radio"]`)]
    .map(button => button.textContent), rail), ["Build", "Plan", "Goal"]);
  assert.equal(await evaluate(selector => getComputedStyle(document.querySelector(selector).closest("fieldset")).backgroundImage, rail),
    "none", "the shared track has no colored gradient");

  const checkMode = async (mode, text) => {
    await until(() => evaluate(async ({ selector, mode, text }) =>
      document.querySelector(`${selector} [role="radio"][aria-checked="true"]`)?.textContent === text && (await window.vela.getState()).session.mode === mode,
    { selector: rail, mode, text }), `glass rail and session switched to ${text}`);
    const glowing = await evaluate(selector => [...document.querySelectorAll(`${selector} [role="radio"]`)]
      .filter(button => getComputedStyle(button.querySelector(".atelier-mode-dot")).boxShadow !== "none")
      .map(button => button.textContent), rail);
    assert.deepEqual(glowing, [text], "only the selected mode dot glows");
  };

  await evaluate(selector => {
    const bar = document.querySelector(selector);
    const thumb = bar.querySelector(":scope > .lg-segmented-thumb");
    const radios = [...bar.querySelectorAll('[role="radio"]')];
    const events = new AbortController();
    const translateX = () => new DOMMatrix(thumb.style.transform || undefined).m41;
    let gesture;
    const observer = new MutationObserver(records => {
      if (!gesture || gesture.down === null) return;
      for (const { target, oldValue } of records) {
        if (target === bar) gesture.liftAt ??= performance.now() - gesture.down;
        else if (target === thumb) {
          if (gesture.end === null && Math.abs(translateX() - gesture.startX) > 1) gesture.moved = true;
        } else if (oldValue === "false") gesture.selections.push(target.textContent);
      }
    });
    observer.observe(bar, { attributes: true, attributeFilter: ["data-lifted", "data-lensing"] });
    observer.observe(thumb, { attributes: true, attributeFilter: ["style"] });
    for (const radio of radios) observer.observe(radio, { attributeOldValue: true, attributeFilter: ["aria-checked"] });
    const options = { capture: true, signal: events.signal };
    bar.addEventListener("pointerdown", event => {
      if (!gesture) return;
      Object.assign(gesture, { down: event.timeStamp, pointerId: event.pointerId, startX: translateX() });
    }, options);
    for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, event => {
      if (gesture?.pointerId === event.pointerId) gesture.end = event.timeStamp - gesture.down;
    }, options);
    window.__atelierGlisseTest = {
      arm: () => { gesture = { down: null, end: null, liftAt: null, moved: false, selections: [] }; },
      read: () => gesture && { ...gesture, elapsed: gesture.down === null ? 0 : performance.now() - gesture.down },
      stop: () => { observer.disconnect(); events.abort(); delete window.__atelierGlisseTest; },
      point: index => {
        const box = radios[index].getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      },
    };
  }, rail);

  const arm = () => evaluate(() => window.__atelierGlisseTest.arm());
  const read = () => evaluate(() => window.__atelierGlisseTest.read());
  const point = index => evaluate(index => window.__atelierGlisseTest.point(index), index);
  const press = point => {
    webContents.sendInputEvent({ type: "mouseMove", ...point });
    webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
  };
  const release = point => webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
  const noLift = async (label, selections) => {
    const gesture = await until(async () => {
      const sample = await read();
      return sample.end !== null && sample.elapsed - sample.end >= holdMs + 100 && sample;
    }, `${label} and the expired hold window`);
    assert.ok(gesture.end < holdMs, `${label} ended before ${holdMs} ms (took ${gesture.end} ms)`);
    assert.equal(gesture.liftAt, null, `${label} never lifted, even after the hold window`);
    assert.deepEqual(gesture.selections, selections, `${label} caused the expected visible selection transitions`);
    return gesture;
  };

  try {
    await checkMode("agent", "Build");
    const build = await point(0);
    const plan = await point(1);
    await arm();
    press(plan);
    release(plan);
    await checkMode("plan", "Plan");
    await noLift("quick press", ["Plan"]);

    await arm();
    press(plan);
    webContents.sendInputEvent({ type: "mouseMove", modifiers: ["leftbuttondown"], ...build });
    await until(async () => (await read()).moved, "the rest thumb moving during the drag");
    release(build);
    await checkMode("agent", "Build");
    await noLift("quick drag", ["Build"]);

    await arm();
    await evaluate(selector => {
      const radio = document.querySelectorAll(`${selector} [role="radio"]`)[2];
      const box = radio.getBoundingClientRect();
      const init = { bubbles: true, isPrimary: true, pointerId: 99, pointerType: "mouse",
        button: 0, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      radio.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1 }));
      radio.dispatchEvent(new PointerEvent("pointercancel", init));
    }, rail);
    await noLift("cancelled press", []);
    await checkMode("agent", "Build");

    await arm();
    press(plan);
    try {
      await until(() => evaluate(selector => Boolean(document.querySelector(`${selector}[data-lifted][data-lensing]`)), rail), "stationary hold opening the glass lens");
      const held = await read();
      assert.ok(held.liftAt !== null && held.liftAt >= holdMs - 5, `stationary hold lifted at ${held.liftAt} ms`);
      assert.equal(held.end, null, "the lens opens while the pointer is still held");
      assert.deepEqual(held.selections, [], "holding does not commit a selection before release");
      const maps = await evaluate(selector => {
        const bar = document.querySelector(selector);
        const lens = bar.querySelector(":scope > .lg-tab-lens");
        const labels = bar.querySelector(":scope > .lg-tab-lensed");
        const filterId = value => value.match(/#([^"')\s]+)/)?.[1];
        const pngHeader = (id, result) => id && document.getElementById(id)
          ?.querySelector(`feImage[result="${result}"]`)?.getAttribute("href")?.slice(0, 54);
        const backdropId = filterId(lens.style.getPropertyValue("--lg-filter"));
        const labelId = filterId(getComputedStyle(labels).filter);
        return {
          size: [lens.offsetWidth, lens.offsetHeight],
          density: Math.min(window.devicePixelRatio || 1, 2) * 3,
          quiet: matchMedia("(prefers-reduced-transparency: reduce), (prefers-contrast: more)").matches,
          backdropId, backdrop: pngHeader(backdropId, "field"),
          labelId, label: pngHeader(labelId, "across-0"),
        };
      }, rail);
      if (!maps.quiet || maps.backdropId) {
        assert.match(maps.backdropId ?? "", /^glisse-selection-/);
        checkPng(maps.backdrop, maps.size, maps.density, Math.ceil, "backdrop field");
      }
      if (maps.labelId) checkPng(maps.label, maps.size, maps.density, Math.round, "label across-0");
    } finally {
      release(plan);
    }
    await until(() => evaluate(selector => !document.querySelector(`${selector}:is([data-lifted], [data-lensing])`), rail), "the glass lens settling after release");
    await checkMode("plan", "Plan");
    assert.deepEqual((await read()).selections, ["Plan"], "hold-release selects Plan once visibly");

    await evaluate(selector => document.querySelector(`${selector} [role="radio"][aria-checked="true"]`).focus(), rail);
    webContents.sendInputEvent({ type: "keyDown", keyCode: "Right" });
    webContents.sendInputEvent({ type: "keyUp", keyCode: "Right" });
    await checkMode("goal", "Goal");
    console.log("PASS Atelier Glisse quick gestures, deliberate hold, PNG sampling and keyboard selection");
  } finally {
    await evaluate(() => window.__atelierGlisseTest.stop());
  }
}
