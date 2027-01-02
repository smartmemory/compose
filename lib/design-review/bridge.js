/* global VIEW -- the first line that lib/design-review/preview.js puts in front of this text */
/**
 * bridge.js: the script that runs inside a previewed mockup, before the page's own scripts (COMP-DESIGN-STUDIO-LITE).
 *
 * It is read as text and put into the page at preview time. The stored page never holds it. It shares the page with scripts
 * nobody has checked, so Compose treats everything it says as data (lib/design-review/messages.js).
 *
 * 1. Closing what the policy leaves open: WebRTC, links, forms, nested pages
 * 2. Naming an element, and finding it again
 * 3. What Compose may ask: pick, find, operate, state, restore
 * 4. What a page may offer: window.composeReview.declare({ scenes, read, restore })
 * 5. How high the page is, so that its frame can show it whole
 */
(() => {
  const own = document.currentScript;
  const text = own.textContent;
  own.remove();
  const say = (type, more) => top.postMessage({ compose: 'design-review', view: VIEW, type, ...more }, '*');

  // ---- 1. Closing what the policy leaves open ------------------------------------------------------------------------------
  // No content policy of a browser stops WebRTC, and it reaches the network. Every nested page gets this script too.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport']) delete window[name];

  const FRAMES = ['iframe', 'frame'];
  const start = '<script>' + text;
  function guardFrame(frame) {
    // A javascript: address fills a nested page that this script cannot enter.
    if (/^[\s\0-\x1f]*j\s*a\s*v\s*a/i.test(frame.getAttribute('src') ?? '')) frame.removeAttribute('src');
    const page = frame.getAttribute('srcdoc');
    if (page === null || page.includes(start)) return;
    const doctype = /^\s*<!doctype[^>]*>/i.exec(page)?.[0] ?? '';
    frame.setAttribute('srcdoc', doctype + start + '</' + 'script>' + page.slice(doctype.length).replace(/shadowrootmode/gi, 'data-$&'));
  }
  function watch(root) {
    new MutationObserver((changes) => {
      for (const { type, target, addedNodes } of changes) {
        if (type === 'attributes') guardFrame(target);
        for (const node of addedNodes) {
          if (node.localName === FRAMES[0] || node.localName === FRAMES[1]) guardFrame(node);
          node.querySelectorAll?.(FRAMES.join()).forEach(guardFrame);
        }
      }
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['srcdoc', 'src'] });
  }
  watch(document);
  for (const owner of [Element.prototype, ShadowRoot.prototype]) delete owner.setHTMLUnsafe;
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function attachShadow(options) {
    const root = attach.call(this, options);
    watch(root);
    return root;
  };

  // The policy refuses to leave the page, but the browser would then show its own error in place of the mockup.
  addEventListener('click', (event) => {
    const link = event.composedPath().find((node) => node.localName === 'a' || node.localName === 'area');
    const to = link?.getAttribute('href') ?? link?.getAttribute('xlink:href');
    if (to === null || to === undefined || /^javascript:/i.test(to)) return;
    event.preventDefault();
    if (to.startsWith('#')) document.getElementById(decodeURIComponent(to.slice(1)))?.scrollIntoView();
    else say('stopped', { what: 'link' });
  });
  addEventListener('submit', (event) => { event.preventDefault(); say('stopped', { what: 'form' }); });

  // ---- 2. Naming an element, and finding it again --------------------------------------------------------------------------
  const only = (path) => { try { return document.querySelectorAll(path).length === 1; } catch { return false; } };
  const NAMED = ['id', 'data-testid', 'data-key', 'aria-label', 'name'];
  function ownName(node) {
    for (const name of NAMED) {
      const value = node.getAttribute(name);
      const path = value && value.length < 120 && `${node.localName}[${name}="${CSS.escape(value)}"]`;
      if (path && only(path)) return path;
    }
    return null;
  }
  function pathOf(element) {
    const steps = [];
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const named = ownName(node);
      if (named) return [named, ...steps].join(' > ');
      const alike = [...(node.parentElement?.children ?? [])].filter((other) => other.localName === node.localName);
      steps.unshift(CSS.escape(node.localName) + (alike.length > 1 ? `:nth-of-type(${alike.indexOf(node) + 1})` : ''));
    }
    return ['html', ...steps].join(' > ');
  }
  function labelOf(node) {
    const said = node.getAttribute('aria-label') || node.labels?.[0]?.textContent || (node.localName === 'select' ? '' : node.textContent);
    return (said || node.getAttribute('title') || node.localName).replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  const controlOf = (node) => (node.localName !== 'select' ? null : { path: pathOf(node), value: node.value, total: node.options.length,
    options: [...node.options].slice(0, 40).map((option) => ({ value: option.value, label: option.label.trim().slice(0, 120) })) });
  const describe = (node) => ({ path: pathOf(node), label: labelOf(node), tag: node.localName });

  /** A page may draw itself after it has loaded, so an element gets a moment to appear. */
  async function appear(path) {
    for (let tries = 0; tries < 30; tries += 1) {
      let node = null;
      try { node = document.querySelector(path); } catch { return null; }
      if (node) return node;
      await new Promise((done) => setTimeout(done, 100));
    }
    return null;
  }

  // ---- 3. What Compose may ask -----------------------------------------------------------------------------------------------
  let picking = false;
  const ring = document.createElement('div');
  ring.style.cssText = 'all:initial;position:fixed;pointer-events:none;z-index:2147483647;outline:3px solid #d97706;outline-offset:2px;border-radius:3px';
  function mark(node) {
    if (!node) return ring.remove();
    const { left, top: y, width, height } = node.getBoundingClientRect();
    Object.assign(ring.style, { left: left + 'px', top: y + 'px', width: width + 'px', height: height + 'px' });
    document.documentElement.append(ring);
  }
  // While picking, Tab goes round inside the mockup. Past its last control the next Enter would press a button of Compose.
  const edges = parent.parent === top ? [document.createElement('div'), document.createElement('div')] : [];
  const isEdge = (node) => edges.includes(node);
  for (const edge of edges) {
    edge.tabIndex = 0;
    edge.setAttribute('aria-label', 'Edge of the mockup. Tab goes on, Escape stops.');
    edge.style.cssText = 'all:initial;position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
  }
  function hold(on) {
    if (!on) return edges.forEach((edge) => edge.remove());
    if (!edges.length || edges[0].isConnected) return;
    document.documentElement.prepend(edges[0]);
    document.documentElement.append(edges[1]);
    edges[0].focus({ preventScroll: true });
  }
  const held = (event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  function take(event, node) {
    held(event);
    if (!node || node === document.documentElement || isEdge(node)) return;
    mark(node);
    say('picked', { element: describe(node), control: controlOf(node) });
  }
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'contextmenu', 'touchstart', 'touchend']) {
    addEventListener(type, (event) => { if (picking) held(event); }, { capture: true, passive: false });
  }
  addEventListener('click', (event) => { if (picking) take(event, event.target); }, true);
  addEventListener('pointermove', (event) => { if (picking) mark(event.target); }, true);
  addEventListener('focusin', (event) => { if (picking) mark(isEdge(event.target) ? null : event.target); }, true);
  addEventListener('keydown', (event) => {
    if (!picking) return;
    if (event.key === 'Tab') {
      // From one edge the browser goes on as if it stood on the other one.
      const from = edges.indexOf(document.activeElement);
      if (from === (event.shiftKey ? 0 : 1)) edges[1 - from].focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Escape') { held(event); say('cancelled'); }
    else if (event.key === 'Enter' || event.key === ' ') take(event, document.activeElement);
  }, true);

  let later = null;
  for (const type of ['click', 'change', 'keyup']) {
    addEventListener(type, () => { clearTimeout(later); later = setTimeout(() => say('changed'), 150); });
  }

  let offer = null;
  const settled = () => new Promise((done) => setTimeout(done, 60));
  async function shown() {
    if (!offer?.read) return { declared: !!offer, scenes: offer?.scenes ?? [], scene: null, state: null };
    const { scene = null, ...state } = (await offer.read()) ?? {};
    return { declared: true, scenes: offer.scenes ?? [], scene, state };
  }
  const answers = {
    pick({ on }) { picking = on === true; hold(picking); if (!picking) mark(null); return { ok: true }; },
    async find({ path }) {
      const node = await appear(path);
      if (node) { node.scrollIntoView({ block: 'center' }); await settled(); }
      mark(node);
      return { ok: !!node, element: node && describe(node) };
    },
    /** What a control shows now. A person may have used it in the page itself. */
    look({ path }) { const node = document.querySelector(path); return { ok: !!node, value: node?.value ?? null }; },
    async operate({ path, value }) {
      const node = await appear(path);
      if (node?.localName !== 'select' || ![...node.options].some((option) => option.value === value)) return { ok: false };
      node.value = value;
      for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
      await settled();
      const now = await appear(path);
      return { ok: now?.value === value };
    },
    state: shown,
    async restore({ scene, state }) {
      if (!offer?.restore) return { ok: false, ...(await shown()) };
      await offer.restore({ scene, ...state });
      await settled();
      return { ok: true, ...(await shown()) };
    },
  };

  const given = new Map(); // Compose asks again until it hears something: one question is carried out once
  addEventListener('message', async ({ source, data }) => {
    if (source !== top || data?.compose !== 'design-review' || data.view !== VIEW || !Object.hasOwn(answers, data.type)) return;
    if (!given.has(data.ask)) given.set(data.ask, (async () => answers[data.type](data))().catch((error) => ({ ok: false, fault: String(error).slice(0, 200) })));
    say('answer', { ask: data.ask, ...(await given.get(data.ask)) });
  });

  // ---- 4. What a page may offer ------------------------------------------------------------------------------------------------
  Object.defineProperty(window, 'composeReview', { value: Object.freeze({
    declare({ scenes = [], read = null, restore = null }) { offer = { scenes, read, restore }; say('ready'); },
  }) });
  addEventListener('load', () => say('ready'));

  // ---- 5. How high the page is -------------------------------------------------------------------------------------------------
  // Only the mockup itself is measured, not a page nested in it. Nothing of the page is changed for it.
  if (parent.parent !== top) return;
  /** Where the box of an element ends, as far as it is seen. What is fixed to the window ends nowhere. */
  function seenEnd(node, end) {
    for (let at = node; at && at !== document.body; at = at.parentElement) {
      const { position, overflowY } = getComputedStyle(at);
      if (position === 'fixed') return 0;
      if (overflowY !== 'visible') end = Math.min(end, at.getBoundingClientRect().bottom + scrollY);
    }
    return end;
  }
  /** Where the content ends: texts, pictures, controls. The boxes around them can be stretched to the window. */
  function contentEnd() {
    const range = document.createRange();
    let low = 0;
    for (const node of [...(document.body?.querySelectorAll('*') ?? [])].reverse()) {
      if (node.firstElementChild) continue;
      if (node.firstChild) range.selectNodeContents(node);
      const box = (node.firstChild ? range : node).getBoundingClientRect();
      if (box.height && box.bottom + scrollY > low) low = Math.max(low, seenEnd(node, box.bottom + scrollY));
    }
    return low;
  }
  let told = '';
  let due = null;
  let pause = 16;
  function measure() {
    due = null;
    const began = performance.now();
    const root = document.scrollingElement ?? document.documentElement;
    const found = { height: root.scrollHeight + innerHeight - root.clientHeight, room: innerHeight, low: Math.round(contentEnd()) };
    pause = Math.max(16, 10 * (performance.now() - began)); // a page that is always moving keeps most of its time
    if (told === (told = JSON.stringify(found))) return;
    say('height', found);
  }
  const soon = () => { due ??= setTimeout(measure, pause); };
  for (const type of ['load', 'resize', 'toggle', 'input', 'transitionend', 'animationend']) addEventListener(type, soon, true);
  new MutationObserver(soon).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  new ResizeObserver(soon).observe(document.documentElement);
})();
