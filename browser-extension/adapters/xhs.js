// The channel id this adapter serves, read from the bundle's manifest so a
// bundle built for another channel can never be pushed into this page.
export const XHS_CHANNEL_ID = "xhs-note";

// Everything platform-specific lives in this one function, because
// chrome.scripting.executeScript serializes only the function source: no import,
// no module constant, no closure can reach the page. When 小红书 ships a new DOM,
// this file is the only thing to fix.
//
// Hard boundary: this adapter fills fields and injects files. It never submits,
// never clicks 发布, and never reads cookies, tokens, or page storage.
export async function fillXhs(payload) {
  const S = {
    // A title box is whatever the site labels 标题, or the one short-text box
    // whose own maxLength matches the note-title scale.
    titlePlaceholder: /标题|title/i,
    titleMaxLength: [8, 32],
    bodyEditor: '[contenteditable="true"]',
    imageInput: 'input[type="file"]',
    // The studio opens on 上传视频, and the image upload control only exists on
    // 上传图文. Clicking that tab is the difference between "works immediately"
    // and "upload a throwaway photo first".
    imageTabLabel: /上传图[文片]/,
    minEditorWidth: 240,
    // The site queues its own uploads, so sequential injection needs a gap.
    injectGapMs: 1500,
    // 话题 promotion is driven by the editor's own input events, so each tag
    // gets its terminator one at a time with a beat in between.
    topicGapMs: 280,
    // Typing `#tag` opens the studio's 话题 suggestion list: it paints its
    // recommended topics first and only then swaps in the entries filtered by
    // what was typed, so the list is polled until it settles and an entry that
    // belongs to this tag shows up.
    suggestionBox:
      '[role="listbox"], [role="option"], [class*="suggest" i], [class*="topic" i], [class*="mention" i], [class*="dropdown" i], [class*="popover" i]',
    suggestionWaitMs: 4000,
    suggestionPollMs: 140,
    // The same entries seen twice this far apart count as loaded.
    suggestionStableMs: 240,
    // Fallback only, when no suggestion list shows up: the space a user would
    // type, then a line break, then a non-breaking space.
    spaceDwellMs: 700,
    // The editor takes a moment to absorb the pasted copy; typing the tags into
    // a half-settled editor loses them when it re-renders from its own state.
    bodySettleMs: 600,
    // 小红书 drops the space around a hashtag while pasting, so every tag is
    // typed and its terminator verified. These are tried in order: the space a
    // user would type, then a line break, then a non-breaking space that
    // survives the editor's whitespace normalization.
    tagSeparators: [" ", "\n", "\u00a0"],
    tabWaitMs: 6000,
    fieldWaitMs: 8000,
    pollMs: 300,
  };

  const steps = [];
  const record = (key, ok, detail) => {
    steps.push({ key, ok, detail });
    return ok;
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function visible(el) {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function setNativeValue(el, value) {
    // A controlled <input> ignores `el.value = ...`: React keeps its own state,
    // so the value has to go through the prototype setter plus an input event.
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, String(value));
    else el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function imageInputs() {
    return [...document.querySelectorAll(S.imageInput)].filter(
      (el) => !el.accept || /image|jpe?g|png/i.test(el.accept),
    );
  }

  async function findImageInput(timeoutMs) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const input = imageInputs()[0];
      if (input) return input;
      await sleep(S.pollMs);
    }
    return null;
  }

  async function waitForBodyEditor(timeoutMs) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (findBodyEditor()) return true;
      await sleep(S.pollMs);
    }
    return false;
  }

  function findClickableByText(pattern) {
    const nodes = [...document.querySelectorAll("button, a, div, span, li")];
    return (
      nodes.find((el) => {
        if (el.children.length) return false;
        if (!pattern.test((el.textContent || "").trim())) return false;
        return visible(el);
      }) || null
    );
  }

  function clickElement(el) {
    const options = { bubbles: true, cancelable: true, view: window };
    // Tab switches on this site listen for pointer events, not just click.
    try {
      el.dispatchEvent(new PointerEvent("pointerdown", options));
    } catch {
      // Very old engines: the mouse sequence below still fires.
    }
    el.dispatchEvent(new MouseEvent("mousedown", options));
    el.dispatchEvent(new MouseEvent("mouseup", options));
    el.dispatchEvent(new MouseEvent("click", options));
  }

  function findTitleField() {
    const boxes = [...document.querySelectorAll('input[type="text"], input:not([type]), textarea')];
    return (
      boxes.find((el) => S.titlePlaceholder.test(el.placeholder || el.getAttribute("aria-label") || "")) ||
      boxes.find(
        (el) =>
          el.maxLength >= S.titleMaxLength[0] &&
          el.maxLength <= S.titleMaxLength[1] &&
          el.getBoundingClientRect().width > 120,
      ) ||
      null
    );
  }

  function findBodyEditor() {
    const area = (el) => {
      const rect = el.getBoundingClientRect();
      return rect.width * rect.height;
    };
    const editors = [...document.querySelectorAll(S.bodyEditor)].filter(
      (el) => el.getBoundingClientRect().width >= S.minEditorWidth,
    );
    if (!editors.length) return null;
    return editors.sort((a, b) => area(b) - area(a))[0];
  }

  function textNodes(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  // A tag the studio already promoted sits in its own inline element (a link or
  // a chip), so typing inside it would corrupt the topic. Only bare text is ours.
  function insideTopicChip(node, root) {
    let el = node.parentElement;
    while (el && el !== root) {
      if (el.tagName === "A" || el.hasAttribute?.("data-topic")) return true;
      if (/(topic|话题|tag|mention)/i.test(String(el.className || ""))) return true;
      el = el.parentElement;
    }
    return false;
  }

  const isSpace = (char) => /^\s$/.test(char || "");

  /**
   * Writes text the way a keyboard would: through the editor's own input
   * pipeline. A tag needs exactly this, because 小红书 normalizes a pasted line
   * and drops the spaces around hashtags, so a pasted `#a #b` arrives as `#a#b`.
   */
  function typeText(editor, text) {
    // Text length alone is not enough: a line break lands as a <br>, which adds
    // no characters but does change the markup.
    const signature = () => `${(editor.textContent || "").length}/${editor.innerHTML.length}`;
    const before = signature();
    editor.focus?.({ preventScroll: true });
    if (document.execCommand?.("insertText", false, text)) {
      if (signature() !== before) return true;
    }
    // No focus (a tab the app opened in the background): write into the DOM and
    // announce it, which keeps the characters even if the command no-ops.
    const selection = window.getSelection();
    if (!selection?.rangeCount) return false;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.startContainer)) return false;
    const node = document.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    editor.dispatchEvent(
      typeof InputEvent === "function"
        ? new InputEvent("input", { bubbles: true, inputType: "insertText", data: text })
        : new Event("input", { bubbles: true }),
    );
    return signature() !== before;
  }

  function caretToEnd(editor) {
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    if (!selection) return false;
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }

  /**
   * Finds the first `#tag` at or after `from`, plus whatever character follows
   * it: a terminator there is what turns a tag into a real 话题.
   */
  function findTag(root, tag, from) {
    const needle = `#${tag}`;
    let offset = 0;
    for (const node of textNodes(root)) {
      const value = node.nodeValue || "";
      const nodeStart = offset;
      offset += value.length;
      if (offset <= from) continue;
      let index = value.indexOf(needle, Math.max(0, from - nodeStart));
      while (index !== -1) {
        const tail = value.charAt(index + needle.length);
        // `#手工` must not be terminated inside a longer `#手工皂`.
        if (!/[\p{L}\p{N}_-]/u.test(tail)) {
          return {
            tag,
            node,
            start: nodeStart + index,
            end: nodeStart + index + needle.length,
            localEnd: index + needle.length,
            tail,
            chip: insideTopicChip(node, root),
          };
        }
        index = value.indexOf(needle, index + needle.length);
      }
    }
    return null;
  }

  function caretAfter(hit) {
    // The editor may have re-rendered since the tag was found; a detached node
    // cannot carry a caret, so the caller gets a clean miss instead.
    if (!hit.node.isConnected) return false;
    const range = document.createRange();
    range.setStart(hit.node, hit.localEnd);
    range.collapse(true);
    const selection = window.getSelection();
    if (!selection) return false;
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }

  /**
   * Puts a terminator right after one tag, verified: the space a user would
   * type first, then a line break and a non-breaking space in case the studio
   * swallows plain spaces. False means the tag stayed plain text.
   */
  async function typeSeparator(editor, hit) {
    let current = hit;
    for (const [attempt, separator] of S.tagSeparators.entries()) {
      // Dwell first: the studio registers `#tag` a beat after the characters
      // land, and a terminator typed on the same tick gets dropped. A retry only
      // needs the short gap, the tag is old by then.
      await sleep(attempt === 0 ? S.spaceDwellMs : S.topicGapMs);
      // Re-scan after the pause: the editor may have re-rendered the tag into
      // new nodes, and a detached one cannot carry the caret.
      const fresh = findTag(editor, current.tag, current.start);
      if (!fresh) return false;
      current = fresh;
      if (!caretAfter(current)) return false;
      if (!typeText(editor, separator)) return false;
      const after = findTag(editor, current.tag, current.start);
      if (!after) return false;
      if (after.chip || isSpace(after.tail)) return true;
      current = after;
    }
    return false;
  }

  /**
   * Visible entries of the studio's 话题 suggestion list. The first panel that
   * actually holds entries wins, so a stray popover cannot be clicked instead.
   */
  function suggestionItems(editor) {
    for (const box of document.querySelectorAll(S.suggestionBox)) {
      if (!(box instanceof HTMLElement)) continue;
      if (box === document.body || editor.contains(box) || box.contains(editor)) continue;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const items = [];
      for (const el of box.querySelectorAll("*")) {
        // The row itself carries the handler, so the deepest leaf is safe: the
        // click sequence bubbles up to it.
        if (el.children.length) continue;
        const text = (el.textContent || "").trim();
        if (!text || text.length > 40) continue;
        const itemRect = el.getBoundingClientRect();
        if (itemRect.width <= 0 || itemRect.height <= 0) continue;
        items.push(el);
      }
      if (items.length) return items;
    }
    return [];
  }

  /** An entry's topic name: the row text without the leading `#` or padding. */
  function suggestionName(el) {
    return (el.textContent || "").replace(/\s+/g, " ").trim().replace(/^#/, "").trim();
  }

  /**
   * Picks the entry belonging to the tag that was just typed. The panel paints
   * its recommended topics first and only then swaps in what the typed text
   * filters down to, so an early click used to insert an unrelated 话题. The
   * list is therefore polled until the same entries show up twice
   * (`suggestionStableMs`), and only an entry that equals or starts with this
   * tag is clicked — the first row, in the order the studio shows it.
   */
  async function pickSuggestion(editor, tag) {
    const started = Date.now();
    let previous = "";
    let stableSince = 0;
    while (Date.now() - started < S.suggestionWaitMs) {
      const items = suggestionItems(editor);
      const signature = items.map((el) => suggestionName(el)).join("|");
      if (signature && signature === previous) {
        if (Date.now() - stableSince >= S.suggestionStableMs) {
          const exact = items.find((el) => suggestionName(el) === tag);
          const head = items[0];
          // Falling back to "first row" only when that row really is this tag:
          // anything else would rewrite the note with a topic we never asked for.
          const chosen = exact || (suggestionName(head).startsWith(tag) ? head : null);
          if (!chosen) return false;
          clickElement(chosen);
          await sleep(S.topicGapMs);
          return true;
        }
      } else {
        previous = signature;
        stableSince = Date.now();
      }
      await sleep(S.suggestionPollMs);
    }
    return false;
  }

  /**
   * The studio only treats `#` as the start of a tag when whitespace comes
   * before it, and a picked topic ends flush against whatever follows. Without
   * this space two tags in a row come out as `#a#b`, where the second one never
   * opens its suggestion list at all.
   */
  function spaceBeforeTag(editor) {
    const text = editor.textContent || "";
    if (!text.trim() || /\s$/.test(text)) return true;
    return typeText(editor, " ");
  }

  /**
   * Types the tag block after the copy: a separating space, `#tag`, then the
   * first suggestion it opens, then the next tag. A pasted block loses the
   * spaces between tags, and a typed space alone is not what the studio promotes
   * a tag with.
   */
  async function typeTagBlock(editor, list) {
    if ((editor.textContent || "").trim()) {
      caretToEnd(editor);
      typeText(editor, "\n");
      typeText(editor, "\n");
      await sleep(S.bodySettleMs);
    }
    let written = 0;
    let picked = 0;
    for (const tag of list) {
      // The suggestion click moves the caret out of the editor, so every tag
      // starts from the end of the note again, behind a separating space.
      caretToEnd(editor);
      spaceBeforeTag(editor);
      if (!typeText(editor, `#${tag}`)) break;
      written += 1;
      if (await pickSuggestion(editor, tag)) {
        picked += 1;
      } else {
        // No usable entry: keep the tag as written and give it a verified
        // separator, which the studio also promotes.
        const hit = lastTag(editor, tag);
        if (hit && !hit.chip && hit.tail !== "" && !isSpace(hit.tail)) {
          await typeSeparator(editor, hit);
        }
      }
      await sleep(S.topicGapMs);
    }
    return { written, picked };
  }

  function lastTag(root, tag) {
    let found = null;
    let from = 0;
    for (;;) {
      const next = findTag(root, tag, from);
      if (!next) return found;
      found = next;
      from = next.end;
    }
  }

  /**
   * Makes sure no `#tag` in the note is left glued to what follows it, which is
   * exactly the shape a paste leaves behind. Every tag gets its own cursor,
   * because the note can mention them in any order. A tag inside a topic chip,
   * or at the end of its text node, already stands on its own boundary.
   */
  async function terminateTags(editor, list) {
    let total = 0;
    let terminated = 0;
    for (const tag of list) {
      let from = 0;
      for (;;) {
        const hit = findTag(editor, tag, from);
        if (!hit) break;
        total += 1;
        if (hit.chip || hit.tail === "" || isSpace(hit.tail)) {
          terminated += 1;
          from = hit.end;
          continue;
        }
        if (!(await typeSeparator(editor, hit))) {
          from = hit.end;
          continue;
        }
        terminated += 1;
        from = hit.end;
        await sleep(S.topicGapMs);
      }
    }
    return { total, terminated };
  }

  /**
   * Moves the studio from its default 上传视频 tab to 上传图文. The editor is
   * the signal that the image page is already open, so a note the user is
   * filling by hand is never reset.
   */
  async function ensureImageTab() {
    if (findBodyEditor()) {
      return record("tab", true, "已经在图文上传页。");
    }
    const tab = findClickableByText(S.imageTabLabel);
    if (tab) clickElement(tab);
    const input = await findImageInput(S.tabWaitMs);
    if (input || findBodyEditor()) {
      return record("tab", true, tab ? "已切到「上传图文」。" : "已经在图文上传页。");
    }
    return record(
      "tab",
      false,
      tab ? "点了「上传图文」但没等到图片上传控件。" : "没找到「上传图文」入口：请手动切到图文页再点填充。",
    );
  }

  function base64ToFile(index) {
    return chrome.runtime.sendMessage({ type: "image", index }).then((res) => {
      if (!res?.ok) throw new Error(res?.error || `第 ${index + 1} 张读取失败`);
      const binary = atob(res.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new File([bytes], res.name, { type: res.mime });
    });
  }

  async function injectImages(images) {
    if (!images.length) {
      return record("images", false, "发布包里没有图片。");
    }
    const input = await findImageInput(S.tabWaitMs);
    if (!input) {
      return record("images", false, "页面上没有图片上传控件：请先走到「上传图文」的图片步骤。");
    }
    // One at a time: 18 base64 payloads at once would hold the whole bundle in
    // memory and make the service worker re-read the manifest per request.
    const files = [];
    try {
      for (let index = 0; index < images.length; index += 1) {
        files.push(await base64ToFile(index));
      }
    } catch (error) {
      return record("images", false, String(error?.message || error));
    }

    if (input.multiple) {
      const transfer = new DataTransfer();
      files.forEach((file) => transfer.items.add(file));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return record("images", true, `一次注入 ${files.length} 张（控件支持多选）。`);
    }

    for (let index = 0; index < files.length; index += 1) {
      const transfer = new DataTransfer();
      transfer.items.add(files[index]);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      if (index < files.length - 1) await sleep(S.injectGapMs);
    }
    return record(
      "images",
      true,
      `逐张注入 ${files.length} 张，每张间隔 ${S.injectGapMs}ms（控件不支持多选）。`,
    );
  }

  const content = payload?.content || {};
  const bodySource = String(content.body || "");
  const tags = (content.tags || [])
    .map((tag) => String(tag).replace(/^#+/, "").trim())
    .filter(Boolean);
  // A tag the author already wrote in the body stays where it is; only the rest
  // is appended, so the note never repeats the same topic twice.
  const appendedTags = tags.filter(
    (tag) =>
      !new RegExp(`#${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`, "u").test(
        bodySource,
      ),
  );
  // The tag block never rides along inside the pasted copy: 小红书 drops the
  // spaces around hashtags while pasting, and a tag only becomes a topic when
  // its suggestion is picked. The block is therefore typed tag by tag and each
  // one takes the first suggestion (see typeTagBlock).

  // 1. Enter the image publishing tab. 2. Push the files first, because the
  // studio only mounts the title and body fields once the note has content.
  await ensureImageTab();
  await injectImages(payload?.images || []);
  await waitForBodyEditor(S.fieldWaitMs);

  const titleField = findTitleField();
  if (titleField) {
    setNativeValue(titleField, content.title || "");
    record("title", true, `已填「${content.title || ""}」`);
  } else {
    record("title", false, "没找到标题输入框。");
  }

  const editor = findBodyEditor();
  if (editor) {
    if (bodySource) {
      editor.focus();
      const transfer = new DataTransfer();
      transfer.setData("text/plain", bodySource);
      // Rich-text editors own their state, so writing innerText is ignored; a paste
      // event they can intercept is the path that actually lands.
      const unhandled = editor.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }),
      );
      if (unhandled) typeText(editor, bodySource);
      record("body", true, `${unhandled ? "execCommand" : "paste"} 写入 ${bodySource.length} 字。`);
    } else {
      record("body", true, "正文为空，没有可写入的文字。");
    }

    if (appendedTags.length) {
      // Typed, not pasted: a pasted tag loses the separator that makes it work.
      await sleep(S.bodySettleMs);
      const { written, picked } = await typeTagBlock(editor, appendedTags);
      if (written < appendedTags.length) {
        record(
          "topics-typing",
          false,
          `只打出 ${written}/${appendedTags.length} 个话题，编辑器可能拦了模拟输入。`,
        );
      } else if (picked < written) {
        record(
          "topics-typing",
          true,
          `${picked}/${written} 个话题从建议列表点选，其余用空格收尾。`,
        );
      }
    }

    if (tags.length) {
      // Final pass over whatever the note now holds: a tag still glued to the
      // next character gets a verified separator, one keystroke at a time.
      const { total, terminated } = await terminateTags(editor, tags);
      let detail = "正文里没找到这些话题，话题可能没有写进去。";
      if (total > 0 && terminated === total) {
        detail = `${total} 处话题都已收尾，平台会识别成真话题。`;
      } else if (total > 0) {
        detail = `${terminated}/${total} 处话题已收尾；剩下的请手动点一下话题建议。`;
      }
      record("topics", total > 0 && terminated === total, detail);
    }
  } else {
    record("body", false, "没找到正文编辑器（contenteditable）。");
  }

  return {
    ok: steps.every((step) => step.ok),
    steps,
    channel: payload?.channelId || "",
    count: (payload?.images || []).length,
  };
}
