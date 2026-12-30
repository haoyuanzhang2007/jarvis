// Bundled by Jarvis on desktop and iOS. Runs only in their isolated reader world.
// Return a small allow-listed message tree, never the document or session.
// Between calls the host can take bounded snapshots of visible media.
globalThis.captureChat = function captureChat(expected, published = false) {
  const match = published ? /^\/share\/([a-f\d-]{36})\/?$/i.exec(location.pathname) : /^\/(?:g\/g-[\w-]+\/)?c\/([a-f\d-]{36})\/?$/i.exec(
    location.pathname,
  );
  if (location.origin !== "https://chatgpt.com") return { phase: "wait" };
  if (
    document.querySelector(
      '#challenge-stage,[data-testid="login-button"],[data-testid="login-button-inflex"]',
    ) &&
    !document.querySelector("[data-turn-transcript],[data-message-author-role]")
  )
    return { phase: "login" };
  if (!match || match[1].toLowerCase() !== expected) {
    if (
      !match &&
      document.querySelector(
        '[data-testid="profile-button"],[data-testid="accounts-profile-button"]',
      )
    )
      return { phase: "return" };
    return { phase: "wait" };
  }
  const authored =
    '[data-message-author-role="user"],[data-message-author-role="assistant"],[data-message-role="user"],[data-message-role="assistant"]';
  const group =
    '[data-turn-transcript] [data-transcript-key]:has([data-conversation-role]),[data-testid^="conversation-turn-"],[data-turn="user"],[data-turn="assistant"]';
  const skip =
    'nav,script,style,noscript,template,textarea,input,form,dialog,[role="toolbar"],[role="menu"],[hidden],[aria-hidden="true"],.sr-only,[data-message-actions],[data-assistant-thinking],[data-assistant-reasoning],[data-cot],[data-message-channel]:not([data-message-channel="final"]),[data-message-author-role]:not([data-message-author-role="user"]):not([data-message-author-role="assistant"])';
  const area = [
    ...document.querySelectorAll(
      'main,[role="main"],[data-conversation-transcript]',
    ),
  ].find((el) => el.querySelector(group + "," + authored + ",article"));
  const main = area || document;
  const labels = new Map();
  const selector = group + "," + authored;
  const candidates = [...main.querySelectorAll(selector)];
  const nodes = candidates.filter(
    (n) =>
      !n.parentElement?.closest(selector) &&
      !n.closest("nav,aside,[hidden],dialog") &&
      !n.matches(skip) &&
      getComputedStyle(n).display !== "none" &&
      (n.getClientRects().length ||
        n.querySelector("p,div")?.getClientRects().length),
  );
  if (!nodes.length) {
    for (const heading of main.querySelectorAll(
      "article :is(h2,h3,h4,h5,h6),section :is(h2,h3,h4,h5,h6),.sr-only",
    )) {
      const label = heading.textContent.trim();
      const role = /^(You said|你说|你說)[:：]?$/i.test(label)
        ? "user"
        : /^(ChatGPT said|ChatGPT 说|ChatGPT 說)[:：]?$/i.test(label)
          ? "assistant"
          : null;
      const block = heading.closest("article,section,[data-turn-id]");
      if (
        role &&
        block &&
        !labels.has(block) &&
        !block.closest("nav,aside,dialog") &&
        block.querySelectorAll(".sr-only").length < 32
      ) {
        labels.set(block, role);
        nodes.push(block);
      }
    }
  }
  const streaming = main
    .querySelector('[data-testid="stop-button"]')
    ?.getClientRects().length;
  if (!nodes.length || streaming) {
    const login = document.querySelector(
      '[data-testid="login-button"],[data-testid="login-button-inflex"]',
    );
    return {
      phase: login ? "login" : streaming ? "streaming" : "loading",
      matched: candidates.length,
      articles: main.querySelectorAll("article,section[data-turn-id]").length,
    };
  }

  let scroller = nodes[0].parentElement;
  while (
    scroller &&
    scroller !== document.body &&
    (!/(auto|scroll|overlay)/.test(getComputedStyle(scroller).overflowY) ||
      scroller.scrollHeight <= scroller.clientHeight)
  )
    scroller = scroller.parentElement;
  if (!scroller || scroller === document.body)
    scroller = document.scrollingElement;
  let state = globalThis.jarvisCapture;
  if (!state || state.expected !== expected || state.scroller !== scroller) {
    state = globalThis.jarvisCapture = {
      expected,
      scroller,
      rows: new Map(),
      groups: new Map(),
      snaps: new Set(),
      keys: new WeakMap(),
      n: 0,
      settled: 0,
      last: "",
      top: true,
      retries: new Map(),
      switches: new Map(),
      observations: new Map(),
      bytes: 0,
    };
    scroller.scrollTo({ top: 0, behavior: "instant" });
    return { phase: "progress", seen: 0 };
  }
  if (state.top && scroller.scrollTop > 4) {
    scroller.scrollTo({ top: 0, behavior: "instant" });
    return { phase: "progress", seen: 0 };
  }
  state.top = false;
  const viewport =
    scroller === document.scrollingElement
      ? { top: 0, bottom: innerHeight }
      : scroller.getBoundingClientRect();
  const pictures = [];
  const order = [];
  let pending = false;
  const escape = (value) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const allowed = new Set(
    "p div section h1 h2 h3 h4 h5 h6 em i b strong del s sub sup ul ol li blockquote hr br table tr th td thead tbody code pre a".split(
      " ",
    ),
  );
  const visible = (el) => {
    let r = el.getBoundingClientRect();
    if (!r.height) r = el.querySelector("div,p")?.getBoundingClientRect() || r;
    return r.bottom > viewport.top && r.top < viewport.bottom;
  };
  for (const node of nodes) {
    if (!visible(node) && nodes.length > 50) continue;
    const msg = node.matches(authored) ? node : node.querySelector(authored);
    const role =
      msg?.dataset.messageAuthorRole ||
      msg?.dataset.messageRole ||
      node.dataset.turn ||
      node.querySelector("[data-conversation-role]")?.dataset
        .conversationRole ||
      labels.get(node);
    if (role !== "user" && role !== "assistant") continue;
    const index = /^conversation-turn-(\d+)$/.exec(
      node.dataset.testid || "",
    )?.[1];
    const key =
      index ??
      msg?.dataset.messageId ??
      node.dataset.turnId ??
      (node.dataset.transcriptKey
        ? [
            node.closest("[data-turn-key]")?.dataset.turnKey,
            role,
            node.dataset.transcriptKey,
          ].join(":")
        : undefined) ??
      state.keys.get(node) ??
      "local" + state.n++;
    state.keys.set(node, key);
    order.push(key);
    const previous = state.rows.get(key);
    // A virtualized turn can mount its answer after a later question.
    // Keep the turn key inside the isolated world and transmit only its ordinal.
    const parent = node.closest("[data-turn-transcript]");
    const turn = node.closest("[data-turn-key]")?.dataset.turnKey || parent;
    if (turn && !state.groups.has(turn))
      state.groups.set(turn, state.groups.size);
    const row = {
      role,
      group: turn ? state.groups.get(turn) : null,
      html: "",
      widgets: [],
      slots: [],
      index: index == null ? null : Number(index),
    };
    // Only sample two-choice numeric examples embedded in a rendered answer.
    // Never click a general action, link, form control or conversation toolbar.
    const panels = new Map();
    for (const group of node.querySelectorAll(
      "[data-markdown-copy] [role=radiogroup]",
    )) {
      if (!state.collectMedia) continue;
      const radios = [...group.querySelectorAll("button[role=radio]")];
      if (
        radios.length !== 2 ||
        radios.some(
          (r) =>
            r.form ||
            r.disabled ||
            r.closest("a,form,dialog,nav") ||
            !/[?？]$/.test(r.textContent.trim()),
        )
      )
        continue;
      let panel = group.parentElement;
      while (
        panel &&
        !panel.matches("[data-markdown-copy]") &&
        !panel.querySelector("[data-math-source]")
      )
        panel = panel.parentElement;
      if (
        !panel ||
        panel.matches("[data-markdown-copy]") ||
        panel.querySelectorAll("[role=radio]").length !== 2 ||
        panel.textContent.length > 2048
      )
        continue;
      const math = panel.querySelector("[data-math-source]");
      const latex =
        math?.querySelector('annotation[encoding*="tex"]')?.textContent ||
        math?.dataset.mathSource;
      if (!latex || !latex.includes("=")) continue;
      const range = document.createRange();
      range.setStartAfter(group);
      range.setEndBefore(math);
      const tokens = range
        .toString()
        .trim()
        .split(/(0\.\d{1,8}|1\.0{1,8})/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (
        tokens.length < 5 ||
        tokens.length % 2 === 0 ||
        !/[:：]$/.test(tokens.at(-1))
      )
        continue;
      const observation = [
        radios.map((r) => r.textContent.trim()).join(""),
        ...tokens,
        "\\[" + latex + "\\]",
      ].join("\n");
      const selected = radios.findIndex(
        (r) => r.getAttribute("aria-checked") === "true",
      );
      if (selected < 0) continue;
      const switchKey =
        key + ":" + radios.map((r) => r.textContent.trim()).join("|");
      let entry = state.switches.get(switchKey);
      if (!entry && !state.observations.has(switchKey)) {
        panel.scrollIntoView({ block: "center", behavior: "instant" });
      }
      if (!entry?.done) {
        // React can update the checked button before updating its chart.
        // Require the same option, weights and equation on two successive polls.
        const sample = selected + ":" + observation;
        if (state.observations.get(switchKey) !== sample) {
          state.observations.set(switchKey, sample);
          return { phase: "progress", seen: state.rows.size };
        }
      }
      if (!entry) {
        entry = {
          id: crypto.randomUUID(),
          first: observation,
          initial: selected,
          tries: 0,
        };
        state.switches.set(switchKey, entry);
        radios[1 - selected].click();
        return { phase: "progress", seen: state.rows.size };
      }
      if (!entry.second && !entry.done) {
        if (
          (selected === entry.initial || entry.first === observation) &&
          ++entry.tries < 10
        ) {
          // An offscreen answer can become interactive only after hydration.
          if (
            selected === entry.initial &&
            (entry.tries === 3 || entry.tries === 7)
          )
            radios[1 - selected].click();
          return { phase: "progress", seen: state.rows.size };
        }
        entry.done = true;
        if (selected !== entry.initial) {
          entry.second = observation;
          radios[entry.initial].click();
          return { phase: "progress", seen: state.rows.size };
        }
      }
      if (entry.second) {
        const tail = document.createRange();
        tail.setStartAfter(math);
        tail.setEnd(panel, panel.childNodes.length);
        panels.set(
          panel,
          "<p>JARVISCHOICE" +
            entry.id +
            "</p><p>" +
            escape(tail.toString().trim()) +
            "</p>",
        );
        row.widgets.push({
          id: entry.id,
          first: entry.first,
          initial: entry.initial,
          second: entry.second,
        });
      }
    }
    function picture(el, kind) {
      const rect = el.getBoundingClientRect();
      if (
        rect.width < 28 &&
        rect.height < 28 &&
        kind !== "file" &&
        !el.getAttribute("alt")
      )
        return "";
      const pos = row.slots.length;
      const id = previous?.slots[pos]?.id || crypto.randomUUID();
      const alt = (
        el.getAttribute("alt") ||
        el.getAttribute("title") ||
        el.getAttribute("aria-label") ||
        ""
      )
        .trim()
        .slice(0, 180);
      row.slots.push({ id, kind, alt });
      // Center each asset separately so WebKit can paint lazy content and
      // cross-origin images without exposing their signed source URLs.
      if (
        kind !== "file" &&
        !pending &&
        !pictures.length &&
        !state.snaps.has(id) &&
        state.snaps.size < 80 &&
        (state.collectMedia || visible(el))
      ) {
        const retries = state.retries.get(id) || 0;
        const loaded = el.tagName !== "IMG" || (el.complete && el.naturalWidth);
        const ready =
          rect.width > 8 &&
          rect.height > 8 &&
          rect.top >= 0 &&
          rect.bottom <= innerHeight &&
          rect.left >= 0 &&
          rect.right <= innerWidth;
        const hit =
          ready &&
          document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
        const unobstructed =
          hit &&
          (el.contains(hit) ||
            hit.contains(el) ||
            el.parentElement?.contains(hit) ||
            (el.parentElement?.parentElement?.contains(hit) &&
              !hit.closest("nav,aside,dialog,form")));
        if (retries > 0 && loaded && ready && unobstructed) {
          pictures.push({
            id,
            x: rect.left,
            y: rect.top,
            w: rect.width,
            h: rect.height,
          });
          state.snaps.add(id);
        } else if (retries < 6) {
          if (rect.height > innerHeight - 100 && el.tagName === "IMG") {
            el.style.maxHeight = Math.max(160, innerHeight - 150) + "px";
            el.style.objectFit = "contain";
          }
          if (!retries || !ready || !unobstructed)
            el.scrollIntoView({
              block: "center",
              inline: "center",
              behavior: "instant",
            });
          state.retries.set(id, retries + 1);
          pending = true;
        }
      }
      return "<p>JARVISMEDIA" + id + "</p>";
    }
    function walk(el, depth) {
      if (depth > 100) return "";
      if (el.nodeType === 3) return escape(el.nodeValue);
      if (el.nodeType !== 1 || el.matches(skip)) return "";
      if (
        el.hasAttribute("style") &&
        (el.style.display === "none" || el.style.visibility === "hidden")
      )
        return "";
      if (el.hasAttribute("data-conversation-role")) return "";
      if (panels.has(el)) return panels.get(el);
      const tag = el.localName;
      if (
        el.matches(
          ".katex-display,.katex,math,[data-latex],[data-tex],[data-math],[data-math-source]",
        )
      ) {
        const tex =
          el.querySelector('annotation[encoding*="tex"]')?.textContent ||
          el.dataset.mathSource ||
          el.dataset.latex ||
          el.dataset.tex ||
          el.dataset.math;
        if (tex) {
          const display =
            el.querySelector(".katex-display") ||
            el.matches(
              '.katex-display,[display="block"],[data-display="block"],[data-math-display="true"],[data-math-display="block"]',
            );
          return (
            '<math display="' +
            (display ? "block" : "inline") +
            '"><annotation encoding="application/x-tex">' +
            escape(tex) +
            "</annotation></math>"
          );
        }
      }
      if (tag === "pre") {
        const code = el.querySelector("code") || el;
        const lang =
          /(?:lang(?:uage)?-)([\w.+#-]+)/.exec(
            code.className + " " + el.className,
          )?.[1] ||
          el.dataset.language ||
          "";
        return (
          '<pre data-language="' +
          escape(lang) +
          '"><code>' +
          escape(code.innerText ?? code.textContent) +
          "</code></pre>"
        );
      }
      if (tag === "svg" && el.getBoundingClientRect().width < 60) return "";
      if (
        el.matches('[role="radiogroup"],[role="tablist"]') &&
        el.querySelector('[role="radio"],[role="tab"]')
      ) {
        return (
          "<p>" +
          Array.from(
            el.querySelectorAll('[role="radio"],[role="tab"]'),
            (choice) =>
              (choice.matches('[aria-checked="true"],[aria-selected="true"]')
                ? "● "
                : "○ ") + escape(choice.textContent.trim()),
          ).join(" · ") +
          "</p>"
        );
      }
      if (/^(img|canvas|svg|iframe|video)$/.test(tag))
        return picture(el, tag === "img" ? "image" : "content");
      if (
        tag === "audio" ||
        (el.matches("[data-user-file-attachments]") && !el.querySelector("img"))
      )
        return picture(el, "file");
      if (
        el.matches('button,[role="button"]') &&
        !el.querySelector("img,canvas,iframe")
      )
        return "";
      if (
        el.matches(
          '[data-testid*="feedback"],[data-testid*="thought"],[data-testid*="reasoning"],[data-testid*="actions"]',
        )
      )
        return "";
      if (
        el.matches(".whitespace-pre-wrap,[data-user-message-copy]") &&
        !el.querySelector("img,pre,.katex")
      )
        return (
          "<p>" +
          escape(el.innerText ?? el.textContent).replaceAll("\n", "<br>") +
          "</p>"
        );
      const inside = Array.from(el.childNodes, (c) => walk(c, depth + 1)).join(
        "",
      );
      if (!allowed.has(tag)) return inside;
      if (tag === "br" || tag === "hr") return "<" + tag + ">";
      let attrs = "";
      if (
        tag === "a" &&
        /^https?:\/\//i.test(el.href) &&
        !/\/backend-api\/|[?&](sig|token|signature|x-amz-signature)=/i.test(
          el.href,
        )
      )
        attrs = ' href="' + escape(el.href) + '"';
      if (tag === "ol" && el.start > 1) attrs = ' start="' + el.start + '"';
      return "<" + tag + attrs + ">" + inside + "</" + tag + ">";
    }
    row.html = walk(node, 0);
    if (!row.html.replace(/<[^>]*>/g, "").trim()) continue;
    if (previous && previous.widgets.length > row.widgets.length) continue;
    state.bytes += row.html.length - (previous?.html.length || 0);
    if (state.bytes > 6000000 || state.rows.size >= 5000)
      return { phase: "large" };
    state.rows.set(key, row);
  }
  const seen = state.rows.size;
  if (pictures.length || pending) return { phase: "progress", pictures, seen };
  const y = scroller.scrollTop,
    end = scroller.scrollHeight - scroller.clientHeight;
  if (end - y > 3 && !state.collectMedia) {
    scroller.scrollTo({
      top: Math.min(end, y + Math.max(1, scroller.clientHeight * 0.53)),
      behavior: "instant",
    });
    state.settled = 0;
    return { phase: "progress", seen };
  }
  const stamp = [seen, state.bytes, end].join("-");
  state.settled = state.last === stamp ? state.settled + 1 : 0;
  state.last = stamp;
  if (!seen && state.settled > 8)
    return {
      phase: "loading",
      matched: candidates.length,
      articles: nodes.length,
    };
  if (state.settled < 3 || !seen) return { phase: "progress", seen };
  if (!state.collectMedia) {
    state.collectMedia = true;
    return { phase: "progress", seen };
  }
  // Hydration can mount a long answer after the next question. Prefer the
  // final DOM order over first appearance when the entire branch is present.
  const rows =
    order.length === seen &&
    new Set(order).size === seen &&
    order.every((key) => state.rows.has(key))
      ? order.map((key) => state.rows.get(key))
      : [...state.rows.values()];
  if (rows.every((r) => r.index != null)) {
    rows.sort((a, b) => a.index - b.index);
    if (
      rows[0].index > 1 ||
      rows.some((r, i) => i && r.index !== rows[i - 1].index + 1)
    )
      return { phase: "incomplete" };
  }
  if (main.querySelector("[data-transcript-spacer]") || rows[0].role !== "user")
    return { phase: "incomplete" };
  return { phase: "finish", title: document.title.slice(0, 240), rows };
};
