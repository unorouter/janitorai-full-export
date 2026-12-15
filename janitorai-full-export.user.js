// ==UserScript==
// @name         JanitorAI Full Export
// @namespace    https://unorouter.com/
// @version      1.2.8
// @description  Export your whole JanitorAI account: every chat, the character cards, and every lorebook that is reachable, as one JSON file.
// @author       unorouter
// @match        https://janitorai.com/*
// @match        https://www.janitorai.com/*
// @match        https://jani.com/*
// @match        https://www.jani.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=janitorai.com
// @grant        none
// @license      MIT
// @homepageURL  https://github.com/unorouter/janitorai-full-export
// @supportURL   https://github.com/unorouter/janitorai-full-export/issues
// ==/UserScript==

// Export your whole JanitorAI account from your own logged-in session: every
// chat, the character cards behind them, and every lorebook that is reachable.
//
// It runs in YOUR browser because that is the only place the data exists for
// you: janitorai answers 403 to a datacenter address, and a private card or
// lorebook is only ever served to the session that owns the chat.
//
// WHAT IT CANNOT DO, and no tool can:
//   - a card whose creator turned allow_proxy OFF and hid the definition. Both
//     flags closed means the text is never assembled anywhere the browser can
//     see it.
// A private LOREBOOK is recoverable despite answering 404 on its own endpoint,
// because JanitorAI still resolves it into the prompt it assembles for a
// generation. Anything genuinely unreachable is listed at the end rather than
// silently exported as an empty card.

(function () {
  "use strict";

  const log = (m) => console.log("%c" + m, "color:#6cf");
  const warn = (m) => console.warn("%c" + m, "color:#fc6");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const cookie = (n) => {
    const m = document.cookie.match(
      new RegExp(
        "(?:^|; )" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "=([^;]*)",
      ),
    );
    return m ? decodeURIComponent(m[1]) : "";
  };
  const base64url = (s) => {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    return atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  };

  // The session is a supabase cookie, split into as many .N chunks as it needs
  // (or none when it is small), holding base64url without padding: reading
  // only .0 and .1 through plain atob failed for some accounts.
  // Read again before every request: the access token lives one hour and the
  // page renews it in this cookie, so a token kept from the start of a long
  // export went stale partway through.
  // The cookie name carries the supabase project ref, which JanitorAI changed
  // once (sb-auth-auth-token became sb-<ref>-auth-token), so match any ref.
  const authCookieName = () => {
    const names = document.cookie
      .split("; ")
      .map((c) => c.slice(0, c.indexOf("=")))
      .filter((n) => /^sb-[^.]+-auth-token(\.\d+)?$/.test(n));
    return names.length ? names[0].replace(/\.\d+$/, "") : "";
  };
  const readToken = () => {
    try {
      const name = authCookieName();
      if (!name) return null;
      let raw = cookie(name);
      if (!raw) {
        for (let i = 0, part; (part = cookie(`${name}.${i}`)); i++) {
          raw += part;
        }
      }
      return JSON.parse(base64url(raw.replace(/^base64-/, ""))).access_token || null;
    } catch {
      return null;
    }
  };
  const tokenExpiry = (t) => {
    try {
      return JSON.parse(base64url(t.split(".")[1])).exp * 1000 || 0;
    } catch {
      return 0;
    }
  };

  // Progress lives in IndexedDB, one record per finished character, so a
  // reload, a crash or an expired session resumes where it stopped instead of
  // from zero. Pieces are stored as Blobs, which the browser keeps on disk.
  let dbOpen = null;
  const db = () =>
    (dbOpen ??= new Promise((res, rej) => {
      const r = indexedDB.open("jai-full-export", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("run");
        r.result.createObjectStore("done", { keyPath: "idx" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => {
        dbOpen = null;
        rej(r.error);
      };
    }));
  const store = async (name, mode, op) => {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(name, mode);
      const req = op(t.objectStore(name));
      t.oncomplete = () => res(req.result);
      t.onerror = t.onabort = () => rej(t.error);
    });
  };
  const loadRun = () => store("run", "readonly", (s) => s.get("state"));
  const saveRun = (state) => store("run", "readwrite", (s) => s.put(state, "state"));
  const doneKeys = () => store("done", "readonly", (s) => s.getAllKeys());
  const clearRun = async () => {
    await store("run", "readwrite", (s) => s.clear());
    await store("done", "readwrite", (s) => s.clear());
  };

  const saveFile = async (state) => {
    const records = await store("done", "readonly", (s) => s.getAll());
    const pieces = [
      new Blob([`{"exported_at":${JSON.stringify(state.exported_at)},"characters":{`]),
    ];
    const skipped = [];
    let messages = 0;
    let books = 0;
    records.forEach((r, i) => {
      if (i) pieces.push(",");
      pieces.push(r.piece);
      skipped.push(...r.skipped);
      messages += r.messages;
      books += r.books;
    });
    pieces.push(`},"skipped":${JSON.stringify(skipped)}}`);
    const blob = new Blob(pieces, { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `janitorai-full-${new Date().toISOString().slice(0, 10)}.json`;
    // In the DOM and revoked LATE: Firefox ignores a click on a detached
    // anchor, and revoking in the same tick cancels a download it has not
    // started yet. Both end as "Done" with nothing saved.
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 60000);
    log(`If no file was saved, open this link within a minute: ${url}`);

    log(
      `Done: ${records.length} characters, ${messages} messages, ${books} lorebooks.`,
    );
    if (skipped.length) {
      warn(`${skipped.length} item(s) could not be exported:`);
      console.table(skipped);
    }
  };

  // Cloudflare answers a WAF or challenge block as a 403 HTML page, the API
  // answers a real denial as JSON.
  const RETRY = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
  const retryAfter = (r) => {
    const v = r?.headers.get("retry-after");
    if (!v) return 0;
    const ms = /^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v) - Date.now();
    return ms > 0 ? Math.min(ms, 300000) : 0;
  };

  const runExport = async function (ui) {
    // Thrown, not logged and returned: a silent return leaves the button
    // saying "Done" with no file, which reads as a broken export.
    if (!readToken()) throw new Error("Not logged in to JanitorAI (open janitorai.com and log in first)");

    // The page renews the token only while the tab is in front (supabase
    // pauses its refresh timer in a hidden tab), so an expired token is waited
    // out rather than sent.
    const usableToken = async (rejected) => {
      for (const until = Date.now() + 600000; ; ) {
        const t = readToken();
        const exp = t ? tokenExpiry(t) : 0;
        if (t && t !== rejected && (!exp || exp > Date.now() + 10000)) return t;
        if (Date.now() > until) {
          throw new Error("Session expired, reload the page and resume");
        }
        ui.status(
          document.hidden
            ? "session expired, open this tab"
            : "waiting for a new session",
        );
        await sleep(2000);
      }
    };

    // Before this, any failed request returned null and the export went on
    // with an empty character, or ended a paginated list early. Now transient
    // failures back off and retry, and a lasting one stops the run, which the
    // checkpoint lets the user resume.
    const request = async (url, init = {}, { auth = true, optional = false } = {}) => {
      const tries = optional ? 3 : 8;
      let renewed = false;
      for (let attempt = 1; ; attempt++) {
        const token = auth ? await usableToken(null) : null;
        let r = null;
        try {
          r = await fetch(
            url,
            token
              ? {
                  ...init,
                  credentials: "include",
                  headers: {
                    accept: "application/json",
                    "content-type": "application/json",
                    authorization: "Bearer " + token,
                  },
                }
              : init,
          );
        } catch {
          r = null;
        }
        if (r?.status === 401 && token) {
          // The server can count a token as expired before this clock does.
          if (!renewed) {
            renewed = true;
            await usableToken(token);
            attempt--;
            continue;
          }
          if (optional) return null;
          throw new Error("Session rejected (401), reload the page and resume");
        }
        const transient =
          !r ||
          RETRY.has(r.status) ||
          (r.status === 403 && !/json/.test(r.headers.get("content-type") || ""));
        if (!transient) return r;
        const why = r ? "HTTP " + r.status : "network error";
        if (attempt >= tries) {
          if (optional) return null;
          throw new Error(`${why} on ${url}`);
        }
        const wait =
          Math.max(retryAfter(r), Math.min(60000, 1000 * 2 ** attempt)) +
          Math.random() * 1000;
        warn(`${why} on ${url}, retry ${attempt} in ${Math.round(wait / 1000)}s`);
        ui.status(`${why}, retry in ${Math.round(wait / 1000)}s`);
        await sleep(wait);
      }
    };
    const get = async (path, optional = false) => {
      const r = await request(path, {}, { optional });
      return r?.ok ? r.json().catch(() => null) : null;
    };

    // ---- every character you have chatted with, paginated -------------------
    // The list is stored with the checkpoint and reused on resume: listing it
    // again could come back in a different order once the user chats.
    let state = await loadRun();
    if (!state || state.finished) {
      await clearRun();
      const list = [];
      const seen = new Set();
      for (let page = 1; ; page++) {
        ui.status(`listing characters, page ${page}`);
        const j = await get(`/hampter/chats/character-chats?page=${page}`);
        const batch = j?.characters ?? [];
        for (const c of batch) {
          if (seen.has(c.character_id)) continue;
          seen.add(c.character_id);
          list.push({ character_id: c.character_id, name: c.name, avatar: c.avatar });
        }
        if (!j?.hasMore || batch.length === 0) break;
      }
      if (list.length === 0) throw new Error("No chats on this account");
      state = { exported_at: new Date().toISOString(), characters: list, finished: false };
      await saveRun(state);
    }
    const characters = state.characters;
    const done = new Set(await doneKeys());
    log(`${characters.length} characters, ${done.size} already exported`);

    // ---- the assembled prompt, which is where hidden definitions live -------
    // open_ai_mode "proxy" makes JanitorAI build the prompt and hand it back to
    // its own caller instead of forwarding it, so one authenticated POST returns
    // what the card page will not show. The proxy target is never contacted, but
    // the userConfig must be COMPLETE or the server answers 502 while trying to
    // call a provider for real.
    const assembledPrompt = async (characterId, chatId) => {
      const chat = await get("/hampter/chats/" + chatId, true);
      if (!chat) return null;
      const res = await request(
        "/generateAlpha",
        {
          method: "POST",
          body: JSON.stringify({
            chat: {
              character_id: chat.chat?.character_id ?? characterId,
              id: chat.chat?.id ?? chatId,
              summary: chat.chat?.summary ?? "",
              user_id: chat.chat?.user_id,
            },
            chatMessages: chat.chatMessages ?? [],
            clientPlatform: "web",
            forcedPromptGenerationCacheRefetch: {
              character: false,
              chat: false,
              profile: false,
              script: false,
            },
            generateMode: "NEW",
            generateType: "CHAT",
            profile: chat.personas?.[0] ?? null,
            profiles: chat.personas ?? [],
            userConfig: {
              api: "openai",
              open_ai_mode: "proxy",
              open_ai_reverse_proxy: "https://example.invalid/v1/chat/completions",
              reverseProxyKey: "extract",
              openAiModel: "gpt-4",
              openAIKey: null,
              claudeApiKey: null,
              claudeModel: "",
              claude_jailbreak_prompt: "",
              open_ai_jailbreak_prompt: "",
              proxy_global_prompt: "",
              llm_prompt: "",
              bad_words: [],
              allow_mobile_nsfw: true,
              janitor_router_enabled: false,
              text_streaming: false,
              generation_settings: {
                context_length: 50000,
                enable_reasoning: false,
                enable_reasoning_chat: false,
                enable_router_temperature: false,
                enable_short_responses: false,
                max_new_token: 0,
                prefill_enabled: false,
                prefill_text: "",
                temperature: 1,
              },
            },
          }),
        },
        { optional: true },
      );
      if (!res?.ok) return null;
      const body = await res.json().catch(() => null);
      const system = (body?.messages ?? []).find((m) => m.role === "system");
      return system?.content ?? null;
    };

    // A private lorebook 404s on its own endpoint, but its text is still in the
    // assembled prompt, appended AFTER the tagged card blocks with no tag of its
    // own. That tail is the only copy the account can reach. Measured against a
    // real character: 7.3KB of lore in 13 blank-line separated blocks, which is
    // as close to the original entries as this gets. The KEYS are gone for good,
    // because the book was already resolved into flat text before it came back.
    const LORE_MARKER = "</example_dialogs>";
    const lorebookTail = (prompt) => {
      if (!prompt) return null;
      const at = prompt.lastIndexOf(LORE_MARKER);
      if (at < 0) return null;
      const tail = prompt.slice(at + LORE_MARKER.length).trim();
      return tail.length > 200 ? tail : null;
    };

    // Avatars are served as a bare filename off a fixed host, and the file has to
    // carry the BYTES rather than the URL: janitorai can delete or rotate an
    // avatar, and an export that only points at one degrades into a broken image.
    const avatarData = async (name) => {
      if (!name) return null;
      const url = /^https?:/.test(name)
        ? name
        : "https://ella.janitorai.com/bot-avatars/" + name;
      try {
        const r = await request(url, {}, { auth: false, optional: true });
        if (!r?.ok) return null;
        const blob = await r.blob();
        // Skipped rather than inlined past a few MB: one oversized avatar would
        // bloat the export for every reader of the file.
        if (blob.size > 4 * 1024 * 1024) return null;
        const base64 = await new Promise((res) => {
          const fr = new FileReader();
          fr.onloadend = () => res(String(fr.result).split(",")[1] || null);
          fr.onerror = () => res(null);
          fr.readAsDataURL(blob);
        });
        return base64 ? { mimeType: blob.type || "image/png", base64 } : null;
      } catch {
        return null;
      }
    };

    // Each character becomes its own Blob as soon as it is built, so nothing is
    // held twice: keeping every character (chats, avatars) in one object until
    // the end ran a 4,606 character account out of memory right at the save.
    for (const [n, c] of characters.entries()) {
      if (done.has(n)) continue;
      log(`[${n + 1}/${characters.length}] ${c.name}`);
      ui.progress(n + 1, characters.length, c.name);
      const skipped = [];
      let chatCount = 0;
      const meta = (await get("/hampter/characters/" + c.character_id)) ?? {};

      // ---- chats and messages ---------------------------------------------
      // Paginated: this endpoint serves TEN chats per page and reports hasMore,
      // so reading the first response only would silently drop every chat past
      // the tenth for anyone who talks to one character a lot.
      const chatRows = [];
      const seenChats = new Set();
      for (let page = 1; ; page++) {
        const list = await get(
          `/hampter/chats/character/${c.character_id}/chats?page=${page}`,
        );
        const batch = list?.chats ?? [];
        for (const row of batch) {
          if (seenChats.has(row.id)) continue;
          seenChats.add(row.id);
          chatRows.push(row);
        }
        if (!list?.hasMore || batch.length === 0) break;
      }

      const chats = [];
      for (const row of chatRows) {
        const full = await get("/hampter/chats/" + row.id);
        const messages = (full?.chatMessages ?? [])
          // is_main:false is a swipe the user rejected. It is kept rather than
          // dropped so nothing is lost, but it is flagged, because importing one
          // as a normal turn rewrites the conversation: they are timestamped
          // when they were generated, which can be AFTER the turn that replaced
          // them.
          .map((m) => ({
            id: m.id,
            is_bot: m.is_bot,
            is_main: m.is_main !== false,
            message: m.message,
            created_at: m.created_at,
          }))
          .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
        if (messages.length === 0) continue;
        chats.push({
          chat_id: row.id,
          summary: row.summary,
          updated_at: row.updated_at,
          chat_count: messages.length,
          // The persona the user played in THIS chat, which is theirs and so is
          // always readable, unlike the character's own definition.
          persona: full?.personas?.[0]
            ? {
                name: full.personas[0].name,
                appearance: full.personas[0].appearance,
                pronouns: full.personas[0].pronouns,
              }
            : null,
          messages,
        });
        chatCount += messages.length;
      }

      // ---- the card, recovering a hidden definition where possible ---------
      const hiddenDefinition =
        !meta.personality && (meta.token_counts?.personality_tokens ?? 0) > 0;
      let prompt = null;
      // Fetched whenever the proxy is open, not only for a hidden definition: the
      // same call is what recovers a private lorebook below.
      if (meta.allow_proxy && chats[0]) {
        prompt = await assembledPrompt(c.character_id, chats[0].chat_id);
        if (!prompt && hiddenDefinition) {
          skipped.push({
            character: c.name,
            what: "definition",
            why: "proxy call failed",
          });
        }
      } else if (hiddenDefinition) {
        skipped.push({
          character: c.name,
          what: "definition",
          why: "hidden by the creator and allow_proxy is off",
        });
      }

      // ---- lorebooks, only the ones the author left readable ---------------
      const lorebooks = [];
      const privateBooks = [];
      for (const s of meta.scripts ?? []) {
        const book = await get("/hampter/script/" + s.id, true);
        if (!book?.script) {
          privateBooks.push(s.title || s.id);
          continue;
        }
        let entries = [];
        try {
          entries = JSON.parse(book.script);
        } catch {
          entries = [];
        }
        if (!Array.isArray(entries) || entries.length === 0) {
          // "advanced" books are a program that builds entries at chat time, so
          // there is nothing to export before it has run.
          skipped.push({
            character: c.name,
            what: "lorebook: " + (s.title || s.id),
            why: "script-based, has no static entries",
          });
          continue;
        }
        let settings = null;
        try {
          settings = JSON.parse(book.settings || "{}");
        } catch {
          settings = null;
        }
        lorebooks.push({
          id: s.id,
          title: book.title || s.title,
          entries,
          scan_depth: settings?.depth,
        });
      }

      // One recovered book for ALL private ones on this character: the prompt does
      // not say where a book ended and the next began, so splitting per source
      // would be invented structure rather than recovered structure.
      const tail = privateBooks.length ? lorebookTail(prompt) : null;
      if (tail) {
        const entries = tail
          .split(/\n{2,}/)
          .map((para) => para.trim())
          .filter((para) => para.length > 40)
          // Keyless and constant on purpose: the keys did not survive assembly,
          // and a keyless entry that is not always-on would never fire.
          .map((content) => ({ key: [], content, constant: true, enabled: true }));
        if (entries.length > 0) {
          lorebooks.push({
            id: "recovered-" + c.character_id,
            title: "Recovered lore (" + privateBooks.join(", ") + ")",
            recovered: true,
            entries,
          });
        }
      } else if (privateBooks.length) {
        for (const title of privateBooks) {
          skipped.push({
            character: c.name,
            what: "lorebook: " + title,
            why: meta.allow_proxy
              ? "private, and the prompt carried no lore to recover"
              : "private (404) and allow_proxy is off",
          });
        }
      }

      // first_messages may or may not repeat first_message, so merge and dedupe
      // rather than slicing off an index that could be a real greeting.
      const greetings = [...new Set([meta.first_message, ...(meta.first_messages || [])])]
        .filter((g) => typeof g === "string" && g.trim());

      const entry = {
        character_id: c.character_id,
        character_name: c.name,
        card: {
          name: meta.name || c.name,
          description: meta.description || "",
          personality: meta.personality || "",
          scenario: meta.scenario || "",
          first_mes: greetings[0] || "",
          mes_example: meta.example_dialogs || "",
          creator: meta.creator_name || meta.user_name || "",
          alternate_greetings: greetings.slice(1),
          tags: []
            .concat(meta.tags || [], meta.custom_tags || [])
            .map((t) => (typeof t === "string" ? t : t?.name))
            .filter(Boolean),
          avatar: c.avatar || meta.avatar || "",
          avatar_data: await avatarData(c.avatar || meta.avatar),
          // Only kept when the definition was actually HIDDEN. The prompt is
          // fetched for every proxy-enabled character because it is also where a
          // private lorebook is recovered from, but storing it when the fields
          // came through normally duplicates them, and its lore half is already
          // in the recovered lorebook.
          assembled_prompt: hiddenDefinition ? prompt : null,
        },
        lorebooks,
        chats,
      };
      await store("done", "readwrite", (s) =>
        s.put({
          idx: n,
          piece: new Blob([`${JSON.stringify(c.character_id)}:${JSON.stringify(entry)}`]),
          skipped,
          messages: chatCount,
          books: lorebooks.length,
        }),
      );
    }

    state.finished = true;
    await saveRun(state);
    await saveFile(state);
  };

  // Two tabs on one checkpoint would write the same characters twice.
  const exclusive = (fn) =>
    navigator.locks
      ? navigator.locks.request("jai-full-export", { ifAvailable: true }, (lock) => {
          if (!lock) throw new Error("Already exporting in another tab");
          return fn();
        })
      : fn();
  const leaveGuard = (e) => {
    e.preventDefault();
    e.returnValue = "";
  };

  // A floating button rather than a console paste: the same code, but usable by
  // someone who has never opened devtools.
  const mount = () => {
    if (document.getElementById("jai-full-export-btn")) return;
    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;gap:8px";
    const look = [
      "padding:10px 16px",
      "border-radius:10px",
      "border:1px solid rgba(255,255,255,.25)",
      "background:#d62896",
      "color:#fff",
      "font:600 14px system-ui,sans-serif",
      "cursor:pointer",
      "box-shadow:0 4px 14px rgba(0,0,0,.35)",
    ].join(";");
    const btn = document.createElement("button");
    btn.id = "jai-full-export-btn";
    btn.style.cssText = look;
    const alt = document.createElement("button");
    alt.style.cssText = look + ";background:#444";
    box.append(alt, btn);

    let busy = false;
    let pos = "";
    let altAction = null;

    const showIdle = async () => {
      let state = null;
      let count = 0;
      try {
        state = await loadRun();
        if (state) count = (await doneKeys()).length;
      } catch (e) {
        console.error(e);
      }
      btn.textContent =
        state && !state.finished
          ? `Resume ${count}/${state.characters.length}`
          : "Export all";
      altAction = state ? (state.finished ? "save" : "restart") : null;
      alt.textContent = altAction === "save" ? "Save again" : "Start over";
      alt.style.display = altAction ? "" : "none";
    };

    const run = async (fresh) => {
      if (busy) return;
      busy = true;
      btn.disabled = alt.disabled = true;
      alt.style.display = "none";
      btn.title = "";
      btn.textContent = "Exporting...";
      window.addEventListener("beforeunload", leaveGuard);
      const ui = {
        progress: (n, total, name) => {
          pos = `${n}/${total}`;
          btn.textContent = `${pos} ${name}`.slice(0, 28);
        },
        status: (text) => {
          btn.textContent = `${pos} ${text}`.trim().slice(0, 60);
        },
      };
      try {
        await exclusive(async () => {
          if (fresh) await clearRun();
          await runExport(ui);
        });
        btn.textContent = "Done";
        await sleep(4000);
        await showIdle();
      } catch (e) {
        console.error(e);
        // Left on the button until clicked: reset after a few seconds, a
        // failure at the end looked like the export simply stopping.
        btn.textContent =
          `Paused ${pos} (${String(e?.message ?? e)}), click to resume`.slice(0, 90);
        btn.title = String(e?.stack ?? e);
        altAction = "restart";
        alt.textContent = "Start over";
        alt.style.display = "";
      } finally {
        window.removeEventListener("beforeunload", leaveGuard);
        busy = false;
        btn.disabled = alt.disabled = false;
      }
    };

    btn.addEventListener("click", () => run(false));
    alt.addEventListener("click", async () => {
      if (busy) return;
      if (altAction === "save") {
        try {
          await saveFile(await loadRun());
        } catch (e) {
          console.error(e);
          btn.textContent = `Failed: ${String(e?.message ?? e)}`.slice(0, 60);
        }
      } else if (confirm("Throw away the exported progress and start from zero?")) {
        run(true);
      }
    });

    document.body.appendChild(box);
    showIdle();
    // The app can replace the page body on navigation, which took the button
    // (and with it the visible progress) away.
    setInterval(() => {
      if (!box.isConnected) document.body.appendChild(box);
    }, 2000);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
