import assert from "node:assert/strict";

export async function checkHomePickers({ win, load, evaluate, until, click, capture }) {
  const dock = '.chat-conversation-pane[data-home] .chat-dock-wrapper';
  const popover = `${dock} .composer-picker:popover-open:not([inert] *)`;
  const scroll = `${popover} .picker-scroll`;
  const el = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const press = (key, target = "document.activeElement", modifiers = {}) => evaluate(
    `${target}.dispatchEvent(new KeyboardEvent('keydown', ${JSON.stringify({ key, bubbles: true, ...modifiers })}))`);
  const fill = (selector, value) => evaluate(`(() => {
    const input = ${el(selector)};
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const close = async () => {
    await press("Escape");
    await until(`!${el(popover)}`);
  };
  const reading = evaluateBody => evaluate(`(() => {
    const root = ${el(popover)}, list = ${el(scroll)};
    ${evaluateBody}
  })()`);
  const open = async trigger => {
    await click(`${dock} ${trigger}`);
    await until(`${el(popover)}?.getAnimations().length === 0 && ${el(scroll)}?.clientHeight > 0`);
    assert.deepEqual(await reading(`
      const base = getComputedStyle(document.documentElement).fontSize;
      const labels = root.querySelectorAll('input, .composer-popover-title, .composer-popover-section, .workspace-recent-name, .branch-item-name, .environment-name, .mode-option-name');
      return [...labels].filter(label => getComputedStyle(label).fontSize !== base).map(label => label.outerHTML);
    `), [], `${trigger}: menu labels, headings and fields use the app's body size`);
  };
  const checkSearchFocus = async selector => {
    const [resting, focused, hasFocus] = await reading(`
      const input = root.querySelector(${JSON.stringify(selector)});
      const appearance = () => [input.parentElement, input].map(element => {
        const { border, boxShadow, outline } = getComputedStyle(element);
        return [border, boxShadow, outline];
      });
      input.blur();
      const resting = appearance();
      input.focus({ preventScroll: true });
      return [resting, appearance(), document.activeElement === input];
    `);
    assert.ok(hasFocus, `${selector}: the search field receives focus`);
    assert.deepEqual(focused, resting, `${selector}: focusing the field must not add a border, ring or glow`);
  };
  const metrics = () => reading(`
    const fade = pseudo => {
      const { opacity, backgroundImage, position, pointerEvents, content } = getComputedStyle(list, pseudo);
      return { opacity: Number(opacity), backgroundImage, position, pointerEvents, content };
    };
    return { pos: list.scrollTop, max: list.scrollHeight - list.clientHeight, overflow: getComputedStyle(list).overflowY,
      top: fade('::before'), bottom: fade('::after'), rootPos: root.scrollTop, rootMax: root.scrollHeight - root.clientHeight };
  `);
  const expectFade = async (name, position, top, bottom) => {
    const deadline = Date.now() + 2000;
    let actual;
    do {
      actual = await metrics();
      if (actual.top.opacity === top && actual.bottom.opacity === bottom) return actual;
      await new Promise(done => setTimeout(done, 20));
    } while (Date.now() < deadline);
    assert.deepEqual([actual.top.opacity, actual.bottom.opacity], [top, bottom], `${name} ${position}: ${JSON.stringify(actual)}`);
  };
  const fixedBoxes = (name, selectors) => reading(`
    return ${JSON.stringify(selectors)}.map(selector => {
      const chrome = root.querySelector(selector);
      if (!chrome || list.contains(chrome)) throw Error(selector + ' is missing or inside the list');
      const box = chrome.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!chrome.contains(hit)) throw Error(selector + ' does not receive pointer hits');
      return [Math.round(box.top), Math.round(box.bottom)];
    });
  `).catch(error => { throw new Error(`${name}: ${error.message}`, { cause: error }); });
  const scrollTo = fraction => reading(`list.scrollTo({ top: (list.scrollHeight - list.clientHeight) * ${fraction}, behavior: 'instant' });`);
  const overflow = async (name, fixed) => {
    await scrollTo(0);
    const start = await expectFade(name, "start", 0, 1);
    assert.ok(start.max > 2 && start.pos === 0, `${name}: the actual list must begin at its scroll start`);
    assert.match(start.overflow, /^(auto|scroll)$/, `${name}: the list must accept user scrolling`);
    for (const [side, edge] of Object.entries({ top: start.top, bottom: start.bottom })) {
      assert.match(edge.backgroundImage, /^linear-gradient\(/, `${name}: ${side} edge must have a gradient`);
      assert.notEqual(edge.content, "none", `${name}: ${side} edge must be generated`);
      assert.deepEqual([edge.position, edge.pointerEvents], ["sticky", "none"], `${name}: ${side} edge must stick without intercepting input`);
    }
    const boxes = await fixedBoxes(name, fixed);
    await scrollTo(0.5);
    const middle = await expectFade(name, "middle", 1, 1);
    assert.ok(middle.pos > 0 && middle.pos < middle.max, `${name}: the actual list must be in the middle`);
    assert.deepEqual(await fixedBoxes(name, fixed), boxes, `${name}: fixed controls moved at the middle`);
    await capture(`picker-${name}-middle`);
    await scrollTo(1);
    const end = await expectFade(name, "end", 1, 0);
    assert.ok(Math.abs(end.pos - end.max) <= 1, `${name}: the actual list must reach its end`);
    assert.deepEqual(await fixedBoxes(name, fixed), boxes, `${name}: fixed controls moved at the end`);
    assert.ok([start, middle, end].every(state => state.rootMax <= 1 && state.rootPos === 0), `${name}: only the list may scroll`);
  };
  const filter = async (name, search, row, value, count, text) => {
    await fill(`${popover} ${search}`, value);
    await until(`document.querySelectorAll(${JSON.stringify(`${popover} ${row}`)}).length === ${count}`);
    if (text) assert.equal(await evaluate(`${el(`${popover} ${row}`)}.textContent.trim()`), text);
    const short = await expectFade(name, `filtered to ${count}`, 0, 0);
    assert.ok(short.max <= 1 && short.pos === 0, `${name}: filtering from the end must reset the list to an unfaded, non-scrolling state`);
  };
  const workspace = '.composer-chip[title^="/projects/"]';
  const branch = '.composer-chip[title^="Branch "]';
  const environment = '.composer-chip[title^="Execution environment:"]';
  const mode = '.mode-pill';
  const modeSelector = `${dock} ${mode}`;
  const constrainedOverflow = async name => {
    await capture(`picker-${name}`);
    const limit = await win.webContents.insertCSS(`${popover} { max-height: 96px !important; }`);
    try {
      await overflow(name, [".composer-popover-title"]);
    } finally {
      await win.webContents.removeInsertedCSS(limit);
    }
    const unconstrained = await expectFade(name, "after removing the height limit", 0, 0);
    assert.ok(unconstrained.max <= 1 && unconstrained.pos === 0, `${name}: all rows should fit again`);
  };
  for (const style of ["atelier", "classic"]) {
    await load({ homePickers: style, locale: "en" });
    await until(`${el('.chat-conversation-pane:not([data-home]) .chat-dock-wrapper .mode-pill:not(:disabled)')} && ${el('.chat-active-title')}?.textContent === '主聊天'`);
    if (style === "atelier") {
      const transcriptMode = '.chat-conversation-pane:not([data-home]) .chat-dock-wrapper .mode-popover';
      await click('.chat-conversation-pane:not([data-home]) .chat-dock-wrapper .mode-pill');
      await until(`${el(transcriptMode)}?.checkVisibility()`);
      assert.deepEqual(await evaluate(`(() => {
        const menu = ${el(transcriptMode)}, list = menu.querySelector('.picker-scroll') ?? menu;
        return [menu.matches(':popover-open'), getComputedStyle(menu).overflowY,
          ...['::before', '::after'].map(pseudo => getComputedStyle(list, pseudo).backgroundImage)];
      })()`), [false, "auto", "none", "none"], "the transcript retains its anchored mode menu and legacy scrolling");
      await press("Escape");
      await until(`!${el(transcriptMode)}`);
    }
    await press("n", "window", { code: "KeyN", metaKey: true });
    await until(`${el(`.chat-conversation-pane[data-home-style="${style}"] .chat-dock-wrapper #prompt`)} && ${el(`${modeSelector}:not(:disabled)`)} && chatFixture.active() !== 'main-chat'`);
    if (style === "atelier") {
      await open(workspace);
      await until(`${el(`${scroll}.workspace-recent-list .workspace-recent-main.active`)}`);
      await checkSearchFocus('.workspace-search input');
      await overflow("workspace", [".workspace-search input", ".workspace-picker-footer .workspace-action-row:first-child", ".workspace-picker-footer .workspace-action-row:last-child"]);
      await filter("workspace", ".workspace-search input", ".workspace-recent-main", "only-workspace", 1, "Only Workspace");
      await capture("picker-workspace-filtered");
      await filter("workspace", ".workspace-search input", ".workspace-recent-main", "no such workspace", 0);
      await until(`${el(`${scroll} .workspace-empty`)}`);
      await click(`${popover} .workspace-picker-footer .workspace-action-row:first-child`);
      await until(`!${el(popover)} && chatFixture.calls.some(call => call.name === 'openWorkspaceDialog')`);

      await open(branch);
      await until(`${el(`${scroll}.branch-list .branch-item.active`)}`);
      await checkSearchFocus('.branch-search-input');
      await overflow("branch", [".branch-current-row", ".branch-search-input", ".branch-create-input", ".branch-create-btn", ".composer-popover-footnote"]);
      await filter("branch", ".branch-search-input", ".branch-item", "only-branch", 1, "origin/only-branch");
      await click(`${scroll} .branch-item.remote`);
      await until(`!${el(popover)} && chatFixture.calls.some(call => call.name === 'switchBranch' && call.text === 'origin/only-branch')`);
      await open(branch);
      assert.equal(await evaluate(`${el(`${popover} .branch-create-btn`)}.disabled`), true);
      await fill(`${popover} .branch-create-input`, "  short-list-created  ");
      await press("Enter", el(`${popover} .branch-create-input`));
      await until(`!${el(popover)} && ${el(`${dock} .composer-chip[title="Branch short-list-created"]`)}`);
    }

    if (style === "atelier") {
      await open(environment);
      assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(`${scroll} .environment-row.disabled`)}).length`), 2);
      await constrainedOverflow("environment");
      await click(`${scroll} button.environment-row:not(:disabled)`);
      await until(`!${el(popover)} && ${el(`${dock} .composer-chip[title^="Execution environment: Worktree"]`)}`);
    }
    await open(mode);
    await constrainedOverflow(style === "atelier" ? "mode-combined" : "mode-independent");
    if (style === "atelier") {
      assert.deepEqual(await evaluate(`[...document.querySelectorAll(${JSON.stringify(`${scroll} .mode-option`)})].map(row => [row.getAttribute('aria-keyshortcuts'), row.querySelector('.mode-option-key')?.textContent])`),
        ["1", "2", "3", "4", "5"].map(key => [key, key]));
      await press("5");
      await until(`${el(`${scroll} .mode-goal-permissions [aria-pressed=true]`)}?.textContent.trim() === 'Manual'`);
      await click(`${scroll} .mode-goal-permissions button:nth-of-type(3)`);
      await until(`!${el(popover)} && ${el(modeSelector)}.ariaLabel === 'Goal · Full access'`);
      await open(mode);
      await press("3");
      await until(`!${el(popover)} && chatFixture.state().session.mode === 'agent' && ${el(modeSelector)}.ariaLabel === 'Full access'`);
    } else {
      await click(`${scroll} .mode-option:has(.mode-plan)`);
      await until(`!${el(popover)} && chatFixture.state().session.mode === 'plan' && ${el(`${modeSelector}.mode-plan`)}`);
    }
    if (style === "atelier") {
      await open(environment);
      await click(`${scroll} button.environment-row:not(.active):last-of-type`);
      await until(`${el(`${popover} .environment-result`)}?.textContent.includes('Handed off 2 files')`);
      await close();
      await open(workspace);
      await fill(`${popover} .workspace-search input`, "only-workspace");
      await until(`document.querySelectorAll(${JSON.stringify(`${scroll} .workspace-recent-main`)}).length === 1`);
      await click(`${scroll} .workspace-recent-main`);
      await until(`!${el(popover)} && ${el(`${dock} .composer-chip[title="/projects/only-workspace"]`)}`);
      await open(workspace);
      await click(`${popover} .workspace-picker-footer .workspace-action-row:last-child`);
      await until(`!${el(popover)} && ${el(`${dock} .composer-chip[title="Choose workspace"]`)}`);
    }
    console.log(`PASS ${style} home picker scrolling, fixed controls and original interactions`);
  }
}
