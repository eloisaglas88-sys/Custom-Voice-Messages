(() => {
  const { metro, patcher, ui } = vendetta;
  const { findByProps, findByStoreName } = metro;
  const { React, ReactNative } = metro.common;
  const { View, Text, Pressable, Linking } = ReactNative;

  const STRICT = /^(User)?(Profile)?(Bio|AboutMe)(Section|Card|Content|Text)?$/;
  const LOOSE = /profile.*(bio|about|banner|avatar|header)|(banner|avatar|header).*profile/i;
  const BLUE = "#00A8FC";
  const unpatches = [];
  const extraStops = [];
  const done = new WeakSet();
  const avail = {};
  const storage = vendetta.plugin?.storage ?? {};
  let timer = null;
  let lastKeys = "";
  let firstPick = null;
  let stopFirstMessage = null;
  let rowCache = null;

  // ===== أدوات مشتركة =====
  function toast(msg) {
    try {
      ui.toasts.showToast(msg, ui.assets.getAssetIDByName("toast_copy_link"));
    } catch (e) {
      console.log("[CopyBio]", msg);
    }
  }

  function copy(text) {
    const cb = metro.common.clipboard ?? findByProps("setString") ?? ReactNative.Clipboard;
    cb.setString(text);
  }

  function show(title, text) {
    ReactNative.Alert.alert(title, text, [
      { text: "نسخ", onPress: () => copy(text) },
      { text: "إغلاق" },
    ]);
  }

  const idTime = (id) => Math.floor(Number(id) / 4194304) + 1420070400000;
  const nameOf = (u) => u?.globalName ?? u?.username ?? "?";
  const myId = () => findByStoreName("UserStore")?.getCurrentUser?.()?.id;
  const channelOf = (m) => m.channel_id ?? m.channelId;
  const chanOf = (id) => findByStoreName("ChannelStore")?.getChannel?.(id);
  const draftOf = (channelId) =>
    String(findByStoreName("DraftStore")?.getDraft?.(channelId, 0) ?? "").trim();
  const isDark = () => findByStoreName("ThemeStore")?.theme !== "light";
  const getSheets = () => findByProps("openLazy", "hideActionSheet");
  const isDM = (ch) => !!ch && (ch.type === 1 || ch.type === 3);

  function rowComp() {
    if (!rowCache) rowCache = findByProps("ActionSheetRow")?.ActionSheetRow;
    return rowCache;
  }

  function duration(ms) {
    let s = Math.floor(Math.abs(ms) / 1000);
    const parts = [];
    for (const [size, name] of [[86400, "يوم"], [3600, "ساعة"], [60, "دقيقة"], [1, "ثانية"]]) {
      const n = Math.floor(s / size);
      s %= size;
      if (n) parts.push(n + " " + name);
    }
    return parts.join("، ") || "أقل من ثانية";
  }

  const latinDigits = (t) =>
    String(t).replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/٫/g, ".");

  function chanName(ch) {
    if (!ch) return "محادثة";
    if (ch.name) return ch.name;
    const us = findByStoreName("UserStore");
    const names = (ch.recipients ?? []).map((id) => nameOf(us?.getUser?.(id)));
    return names.join("، ") || "محادثة";
  }

  function openChannel(id) {
    try {
      metro.common.url.openURL("https://discord.com/channels/@me/" + id);
    } catch (e) {
      Linking.openURL("https://discord.com/channels/@me/" + id).catch(() => toast("تعذر فتح المحادثة"));
    }
  }

  function openMessage(r) {
    const actions = findByProps("jumpToMessage");
    if (actions?.jumpToMessage) {
      actions.jumpToMessage({ channelId: r.channelId, messageId: r.messageId, flash: true });
    } else {
      metro.common.url.openURL(
        "https://discord.com/channels/" + r.guildId + "/" + r.channelId + "/" + r.messageId
      );
    }
  }

  // ===== حالة الميزات =====
  const IDS = [
    "firstMessage", "chatStats", "chatBalance", "replyWait", "fileInfo", "calculate",
    "factCheck", "linkCheck", "setMarker", "goMarker", "timeBetween", "keywordAlerts",
    "userNote", "voiceDl", "copyFile", "readAll", "folders", "hideChat", "privacy",
    "silentTyping", "anonFiles", "hideAttach", "noBlocked", "platform", "highlightOwn",
    "relNotify", "manager",
  ];
  const TITLE = {
    firstMessage: "First Message", chatStats: "Chat Stats", chatBalance: "Chat Balance",
    replyWait: "Reply Wait", fileInfo: "File Info", calculate: "Calculate",
    factCheck: "Fact Check", linkCheck: "Link Checker", setMarker: "Set Marker",
    goMarker: "Go to Marker", timeBetween: "Time Between", keywordAlerts: "Keyword Alerts",
    userNote: "User Note", voiceDl: "Voice Message Download", copyFile: "Copy File Contents",
    readAll: "Read All", folders: "Chat Folders", hideChat: "Hide Chat",
    privacy: "Privacy Mode", silentTyping: "Silent Typing", anonFiles: "Anonymise File Names",
    hideAttach: "Hide Attachments", noBlocked: "No Blocked Messages",
    platform: "Platform Indicators", highlightOwn: "HighlightOwnMessages",
    relNotify: "Relationship Notifier", manager: "Feature Manager",
  };
  const TOGGLES = new Set([
    "privacy", "silentTyping", "anonFiles", "hideAttach", "noBlocked",
    "platform", "highlightOwn", "relNotify",
  ]);

  const enabled = (id) => !storage.disabled?.[id];
  const setEnabled = (id, v) => { storage.disabled = { ...storage.disabled, [id]: !v }; };
  const flag = (id) => (id === "privacy" ? !!storage.privacy : !!storage.on?.[id]);
  const setFlag = (id, v) => {
    if (id === "privacy") storage.privacy = v;
    else storage.on = { ...storage.on, [id]: v };
  };
  const active = (id) => enabled(id) && flag(id);
  const unavailable = (id) => avail[id] === false;

  // ===== Copy Bio / تنزيل الصور =====
  function findUserId(props) {
    const direct =
      props.userId ?? props.user?.id ?? props.user?.userId ??
      props.profile?.userId ?? props.userProfile?.userId;
    if (typeof direct === "string" && /^\d{15,25}$/.test(direct)) return direct;
    for (const v of Object.values(props)) {
      if (
        v && typeof v === "object" && typeof v.id === "string" &&
        /^\d{15,25}$/.test(v.id) && ("username" in v || "discriminator" in v)
      ) return v.id;
    }
    return null;
  }

  function getBio(props) {
    const direct =
      props.bio ?? props.user?.bio ?? props.profile?.bio ??
      props.userProfile?.bio ?? props.text ?? props.children;
    if (typeof direct === "string" && direct.trim()) return direct;
    const userId = findUserId(props);
    if (!userId) return null;
    try {
      const bio = findByStoreName("UserProfileStore")?.getUserProfile?.(userId)?.bio;
      return typeof bio === "string" && bio.trim() ? bio : null;
    } catch (e) {
      return null;
    }
  }

  function cdn(kind, id, hash) {
    const ext = String(hash).startsWith("a_") ? "gif" : "png";
    return "https://cdn.discordapp.com/" + kind + "/" + id + "/" + hash + "." + ext + "?size=1024";
  }

  function getAvatarUrl(id) {
    try {
      const user = findByStoreName("UserStore")?.getUser?.(id);
      if (user?.avatar) return cdn("avatars", id, user.avatar);
      const url = user?.getAvatarURL?.(undefined, 1024, true);
      return typeof url === "string" ? url.replace(/^\/\//, "https://") : null;
    } catch (e) {
      return null;
    }
  }

  function getBannerUrl(id) {
    try {
      const user = findByStoreName("UserStore")?.getUser?.(id);
      const profile = findByStoreName("UserProfileStore")?.getUserProfile?.(id);
      const hash = profile?.banner ?? user?.banner;
      return hash ? cdn("banners", id, hash) : null;
    } catch (e) {
      return null;
    }
  }

  async function download(url, label) {
    if (!url) return toast("No " + label + " found");
    try {
      const m = findByProps("downloadMediaAsset");
      if (m?.downloadMediaAsset) {
        await m.downloadMediaAsset(url, 0);
        toast(label + " download started");
        return;
      }
    } catch (e) {}
    try {
      await Linking.openURL(url);
      toast("Opened " + label + " in browser");
    } catch (e) {
      try { copy(url); toast("Link copied"); } catch (e2) {}
    }
  }

  function btn(label, onPress) {
    return React.createElement(
      Pressable,
      { hitSlop: 8, onPress, style: { paddingVertical: 6, marginRight: 16 } },
      React.createElement(Text, { style: { color: BLUE, fontSize: 14, fontWeight: "600" } }, label)
    );
  }

  function addButton(props, ret) {
    try {
      if (!ret || !props) return ret;
      lastKeys = Object.keys(props).join(",");
      const bio = getBio(props);
      if (!bio) return ret;
      const id = findUserId(props);

      const row = [
        btn("Copy", () => {
          try { copy(bio); toast("Bio copied"); } catch (e) { toast("Copy failed"); }
        }),
        btn("Download Avatar", () =>
          id ? download(getAvatarUrl(id), "avatar") : toast("User ID not found")
        ),
        btn("Download Banner", () =>
          id ? download(getBannerUrl(id), "banner") : toast("User ID not found")
        ),
      ];

      return React.createElement(
        View, null, ret,
        React.createElement(
          View,
          { style: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" } },
          ...row
        )
      );
    } catch (e) {
      return ret;
    }
  }

  function scan(patch) {
    const found = [];
    let patched = 0;
    const mods = metro.modules ?? globalThis.modules ?? {};
    for (const id in mods) {
      try {
        const exp = mods[id]?.publicModule?.exports;
        if (!exp || typeof exp !== "object") continue;
        const fn = exp.default;
        if (typeof fn !== "function") continue;
        const name = fn.displayName || fn.name || "";
        if (!LOOSE.test(name) && !STRICT.test(name)) continue;
        found.push(id + ":" + name);
        if (patch && STRICT.test(name) && !done.has(exp)) {
          done.add(exp);
          unpatches.push(patcher.after("default", exp, (args, ret) => addButton(args[0], ret)));
          patched++;
        }
      } catch (e) {}
    }
    return { found, patched };
  }

  // ===== إحصائيات المحادثة =====
  function loaded(channelId) {
    const store = findByStoreName("MessageStore")?.getMessages?.(channelId);
    return [...(store?.toArray?.() ?? store?._array ?? [])]
      .sort((a, b) => idTime(a.id) - idTime(b.id));
  }

  function chatStats(channelId) {
    const list = loaded(channelId);
    const words = new Map();
    const emojis = new Map();
    const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
    const emojiRe = /<a?:\w+:\d+>|[\u{1F1E6}-\u{1F1FF}]{2}|[\u{1F300}-\u{1FAFF}☀-➿]️?[\u{1F3FB}-\u{1F3FF}]?(‍[\u{1F300}-\u{1FAFF}☀-➿]️?[\u{1F3FB}-\u{1F3FF}]?)*/gu;
    for (const m of list) {
      let text = String(m.content ?? "").replace(/https?:\/\/\S+/g, " ");
      for (const e of text.match(emojiRe) ?? []) add(emojis, e.replace(/<a?(:\w+:)\d+>/, "$1"));
      text = text.replace(emojiRe, " ").replace(/<[@#][!&]?\d+>/g, " ");
      for (const w of text.toLowerCase().split(/[^0-9a-z_ء-ٟٱ-ۓ]+/)) {
        if (w.length > 1) add(words, w);
      }
    }
    const top = (map) =>
      [...map].sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([k, n]) => k + "  ×" + n).join("\n") || "لا يوجد";
    show("Chat Stats",
      "الرسائل المحمّلة: " + list.length +
      "\n\nأكثر الكلمات:\n" + top(words) +
      "\n\nأكثر الإيموجي:\n" + top(emojis));
  }

  // ===== معلومات الملف =====
  function fileSize(b) {
    if (typeof b !== "number") return "غير معروف";
    if (b < 1024) return b + " B";
    if (b < 1048576) return (b / 1024).toFixed(1) + " KB";
    return (b / 1048576).toFixed(2) + " MB";
  }

  function getFiles(message) {
    return [
      ...(message.attachments ?? []),
      ...(message.messageSnapshots?.[0]?.message?.attachments ?? []),
    ];
  }

  function fileInfo(files) {
    show("File Info", files.map((f) => {
      const type = f.content_type ?? f.contentType;
      const ext = String(f.filename ?? "").split(".").pop();
      return (f.filename ?? "ملف") +
        "\nالصيغة: " + (type ?? ext) +
        "\nالحجم: " + fileSize(f.size) +
        (f.width && f.height ? "\nالأبعاد: " + f.width + " × " + f.height : "");
    }).join("\n\n"));
  }

  const furl = (f) => f.url ?? f.proxy_url ?? f.proxyURL;
  const ctype = (f) => String(f.content_type ?? f.contentType ?? "");

  // ===== تنزيل الرسالة الصوتية =====
  const isAudio = (f) =>
    ctype(f).startsWith("audio") ||
    !!(f.waveform || f.duration_secs || f.durationSecs) ||
    /\.(ogg|oga|opus|mp3|m4a|wav|flac)$/i.test(f.filename ?? "");

  function voiceDownload(message) {
    const f = getFiles(message).find(isAudio);
    if (!f) return toast("لا توجد رسالة صوتية في هذه الرسالة");
    const url = furl(f);
    if (!url) return toast("رابط الملف غير موجود");
    ReactNative.Alert.alert("Voice Message", f.filename ?? "voice-message.ogg", [
      { text: "تنزيل", onPress: () => Linking.openURL(url).catch(() => toast("تعذر الفتح")) },
      { text: "نسخ الرابط", onPress: () => { copy(url); toast("Link copied"); } },
      { text: "إغلاق" },
    ]);
  }

  // ===== نسخ محتوى الملف =====
  const TEXT_EXT = /\.(txt|md|json|jsx?|tsx?|py|java|kt|c|cpp|h|cs|go|rs|rb|php|html|css|xml|ya?ml|toml|ini|cfg|conf|log|csv|tsv|sql|sh|bat|lua)$/i;
  const isText = (f) =>
    ctype(f).startsWith("text") || /json|xml|javascript|yaml|csv/.test(ctype(f)) ||
    TEXT_EXT.test(f.filename ?? "");

  async function copyFileContents(message) {
    const files = getFiles(message);
    const f = files.find(isText);
    if (!f) return toast(files.length ? "هذا الملف ليس نصياً" : "لا يوجد ملف في هذه الرسالة");
    if (typeof f.size === "number" && f.size > 1048576) return toast("الملف أكبر من 1MB");
    try {
      const text = await (await fetch(furl(f))).text();
      if (!text) return toast("الملف فارغ");
      copy(text);
      toast("نُسخ " + text.length + " حرفاً");
    } catch (e) {
      toast("تعذر جلب الملف");
    }
  }

  // ===== تعليم الكل كمقروء =====
  function readAll() {
    const RS = findByStoreName("ReadStateStore");
    const ack = findByProps("bulkAck");
    if (!RS || !ack?.bulkAck) return toast("Read All غير مدعومة في هذا الإصدار");
    const items = [];
    const push = (id) => {
      try {
        if (id && RS.hasUnread(id)) {
          items.push({ channelId: id, messageId: RS.lastMessageId(id), readStateType: 0 });
        }
      } catch (e) {}
    };
    const GC = findByStoreName("GuildChannelStore");
    Object.keys(findByStoreName("GuildStore")?.getGuilds?.() ?? {}).forEach((gid) => {
      (GC?.getChannels?.(gid)?.SELECTABLE ?? []).forEach((c) => push(c.channel?.id ?? c.id));
    });
    const dmIds =
      findByStoreName("PrivateChannelSortStore")?.getPrivateChannelIds?.() ??
      (findByStoreName("ChannelStore")?.getSortedPrivateChannels?.() ?? []).map((c) => c.id);
    dmIds.forEach(push);
    if (!items.length) return toast("لا توجد رسائل غير مقروءة");
    ack.bulkAck(items);
    toast("عُلّمت " + items.length + " قناة كمقروءة");
  }

  // ===== حاسبة سريعة (بدون eval) =====
  function evaluate(expr) {
    const tokens = expr.match(/\d+(\.\d+)?|[-+*\/^()%]/g) ?? [];
    let i = 0;
    const sum = () => {
      let v = product();
      while (tokens[i] === "+" || tokens[i] === "-") {
        v = tokens[i++] === "+" ? v + product() : v - product();
      }
      return v;
    };
    const product = () => {
      let v = unary();
      while (tokens[i] === "*" || tokens[i] === "/") {
        v = tokens[i++] === "*" ? v * unary() : v / unary();
      }
      return v;
    };
    const unary = () => {
      if (tokens[i] === "-") { i++; return -unary(); }
      if (tokens[i] === "+") { i++; return unary(); }
      const base = atom();
      if (tokens[i] === "^") { i++; return Math.pow(base, unary()); }
      return base;
    };
    const atom = () => {
      let v;
      if (tokens[i] === "(") {
        i++;
        v = sum();
        if (tokens[i++] !== ")") return NaN;
      } else {
        v = /^\d/.test(tokens[i] ?? "") ? Number(tokens[i++]) : NaN;
      }
      while (tokens[i] === "%") { i++; v /= 100; }
      return v;
    };
    const result = sum();
    return i === tokens.length && Number.isFinite(result) ? result : null;
  }

  function findEquations(content) {
    const text = latinDigits(content ?? "")
      .replace(/https?:\/\/\S+|<a?:\w+:\d+>|<[@#t][^>]*>/g, " ")
      .replace(/×/g, "*").replace(/÷/g, "/")
      .replace(/(\d)\s*[xX]\s*(?=\d)/g, "$1*")
      .replace(/(\d),(?=\d{3}\b)/g, "$1");
    const out = [];
    for (const chunk of text.match(/[-+(]*\d[\d\s.+\-*\/^()%]*/g) ?? []) {
      const expr = chunk.trim();
      if (!/[\d)%]\s*[-+*\/^]\s*[-(]*\d|\d\s*%/.test(expr)) continue;
      const value = evaluate(expr);
      if (value !== null) out.push(expr + " = " + Number(value.toPrecision(12)));
    }
    return out;
  }

  // ===== حساب الوقت بين رسالتين =====
  function pickTime(message) {
    const time = idTime(message.id);
    if (firstPick === null) {
      firstPick = time;
      return toast("اختر الرسالة الثانية");
    }
    const diff = time - firstPick;
    firstPick = null;
    show("الوقت بين الرسالتين", duration(diff));
  }

  // ===== Chat Balance / Reply Wait =====
  const GAP = 6 * 3600000;

  function balance(list) {
    const people = new Map();
    let prev = null;
    list.forEach((m) => {
      const id = m.author?.id;
      if (!id) return;
      const p = people.get(id) ?? { name: nameOf(m.author), sent: 0, starts: 0, waits: 0, total: 0 };
      people.set(id, p);
      p.sent++;
      const gap = prev ? idTime(m.id) - idTime(prev.id) : Infinity;
      if (gap > GAP) {
        if (prev) p.starts++;
      } else if (prev.author.id !== id) {
        p.waits++;
        p.total += gap;
      }
      prev = m;
    });
    return [...people.values()].sort((a, b) => b.sent - a.sent);
  }

  function chatBalance(channelId) {
    const list = loaded(channelId);
    const text = balance(list).slice(0, 6).map((p) =>
      p.name +
      "\nالرسائل: " + p.sent + " (" + Math.round((p.sent / list.length) * 100) + "%)" +
      "\nبدأ الكلام: " + p.starts +
      "\nمتوسط الرد: " + (p.waits ? duration(p.total / p.waits) : "لا يوجد")
    ).join("\n\n");
    show("Chat Balance", "من " + list.length + " رسالة محمّلة\n\n" + (text || "لا توجد رسائل"));
  }

  function replyWait(channelId) {
    const list = loaded(channelId);
    const me = myId();
    let i = list.length - 1;
    while (i >= 0 && list[i].author?.id !== me) i--;
    if (i < 0) return show("Reply Wait", "لا توجد رسالة لك ضمن الرسائل المحمّلة");
    const mine = idTime(list[i].id);
    const reply = list.slice(i + 1).find((m) => m.author?.id !== me);
    show("Reply Wait", reply
      ? "رد " + nameOf(reply.author) + " على آخر رسالة لك بعد " + duration(idTime(reply.id) - mine)
      : "لا يوجد رد على آخر رسالة لك منذ " + duration(Date.now() - mine));
  }

  // ===== Fact Check / Link Checker =====
  function factCheck(message) {
    const text = String(message.content ?? "").replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>/g, " ").trim();
    if (!text) return toast("لا يوجد نص في هذه الرسالة");
    Linking.openURL("https://www.google.com/search?q=" + encodeURIComponent(Array.from(text).slice(0, 250).join("")));
  }

  const OFFICIAL = [
    "discord.com", "discord.gg", "discord.gift", "discord.new", "discord.media",
    "discordapp.com", "discordapp.net", "discordstatus.com",
    "steampowered.com", "steamcommunity.com", "steamstatic.com",
  ];
  const SHORTENERS = ["bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly", "rb.gy", "goo.gl", "shorturl.at"];

  function hostOf(url) {
    const authority = String(url).replace(/^https?:\/\//i, "").split(/[\/?#\\]/)[0];
    return authority.split("@").pop().split(":")[0].toLowerCase().replace(/\.$/, "");
  }

  function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      row = next;
    }
    return row[b.length];
  }

  function checkLink(url, label) {
    const host = hostOf(url);
    const official = OFFICIAL.some((d) => host === d || host.endsWith("." + d));
    const warnings = [];
    if (/^https?:\/\/[^\/?#]*@/i.test(url)) warnings.push("يحتوي @ لإخفاء العنوان الحقيقي");
    if (/[^\x00-\x7F]|(^|\.)xn--/.test(host)) warnings.push("أحرف غير لاتينية قد تقلّد موقعاً آخر");
    if (!official) {
      const plain = host.replace(/0/g, "o").replace(/1/g, "l").replace(/rn/g, "m").replace(/-/g, "");
      const parts = host.replace(/-/g, "").split(/\./).slice(0, -1);
      const close = parts.some((p) =>
        ["discord", "discordapp", "steamcommunity", "steampowered"].some((b) => distance(p, b) <= 2));
      if (/discord|steam|nitro/.test(plain) || close) warnings.push("ليس موقعاً رسمياً ويبدو أنه يقلّد Discord أو Steam");
      if (SHORTENERS.includes(host)) warnings.push("رابط مختصر، وجهته مخفية");
    }
    const shown = String(label ?? "").match(/(?:https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,})/i);
    if (shown && shown[1].toLowerCase() !== host) warnings.push("النص يعرض " + shown[1] + " لكن الرابط يذهب إلى غيره");
    return { host, official, warnings };
  }

  function findLinks(content) {
    const out = [];
    const rest = String(content ?? "").replace(
      /\[([^\]]*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?[^)]*\)/gi,
      (_, label, url) => { out.push({ url, label }); return " "; }
    );
    (rest.match(/https?:\/\/[^\s<>()]+/gi) ?? []).forEach((url) => out.push({ url }));
    return out;
  }

  function linkCheck(message) {
    const embeds = (message.embeds ?? []).map((e) => e.url).filter(Boolean);
    let links = findLinks(message.content);
    if (!links.length) links = embeds.map((url) => ({ url }));
    if (!links.length) return toast("لا توجد روابط في هذه الرسالة");
    show("Link Checker", links.map(({ url, label }) => {
      const r = checkLink(url, label);
      const verdict = r.warnings.length
        ? "⚠️ " + r.warnings.join("\n⚠️ ")
        : r.official ? "✅ نطاق رسمي" : "لم تظهر علامات واضحة، وهذا لا يضمن أنه آمن";
      return "الموقع: " + r.host + "\n" + url + "\n" + verdict;
    }).join("\n\n"));
  }

  // ===== العلامة / تنبيهات الكلمات / الملاحظات =====
  function setMarker(message) {
    const channelId = channelOf(message);
    const guildId = chanOf(channelId)?.guild_id ?? "@me";
    storage.markers = { ...storage.markers, [channelId]: { channelId, guildId, messageId: message.id } };
    toast("تم وضع العلامة هنا");
  }

  function watchWords(message) {
    const added = draftOf(channelOf(message)).split(/[,،\n]/).map((w) => w.trim()).filter((w) => w.length > 1);
    if (added.length) {
      storage.words = [...new Set([...(storage.words ?? []), ...added])];
      return toast("أضيفت: " + added.join("، "));
    }
    ReactNative.Alert.alert(
      "Keyword Alerts",
      "اسمك يُراقب تلقائياً.\nكلماتك: " + ((storage.words ?? []).join("، ") || "لا يوجد") +
        "\n\nللإضافة اكتب الكلمة في مربع الرسائل دون إرسال ثم اضغط الخيار.",
      [{ text: "مسح كلماتي", onPress: () => { storage.words = []; } }, { text: "إغلاق" }]
    );
  }

  function matchWord(content, words) {
    const text = " " + String(content ?? "").toLowerCase() + " ";
    return words.find((w) => {
      if (!w || w.length < 2) return false;
      const safe = w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp("[^0-9a-z_\\u0621-\\u065F]" + safe + "[^0-9a-z_\\u0621-\\u065F]").test(text);
    });
  }

  function onMessage(event) {
    try {
      const m = event?.message;
      const me = findByStoreName("UserStore")?.getCurrentUser?.();
      if (!m || !me || event.optimistic || m.author?.id === me.id) return;
      const word = matchWord(m.content, [me.username, me.globalName, ...(storage.words ?? [])]);
      if (word) toast(nameOf({ globalName: m.author?.global_name, username: m.author?.username }) +
        " ذكر «" + word + "»: " + String(m.content).slice(0, 60));
    } catch (e) {}
  }

  function keywordFeature() {
    const flux = metro.common.FluxDispatcher;
    if (!flux?.subscribe) return;
    flux.subscribe("MESSAGE_CREATE", onMessage);
    extraStops.push(() => flux.unsubscribe("MESSAGE_CREATE", onMessage));
  }

  function userNote(message) {
    const id = message.author?.id;
    if (!id) return;
    const draft = draftOf(channelOf(message));
    const save = (note) => {
      const notes = { ...storage.notes };
      if (note) notes[id] = note;
      else delete notes[id];
      storage.notes = notes;
      toast((note ? "حُفظت الملاحظة" : "حُذفت الملاحظة") + "، أعد فتح المحادثة");
    };
    if (draft) return save(Array.from(draft).slice(0, 30).join(""));
    const old = storage.notes?.[id];
    if (!old) return toast("اكتب الملاحظة في مربع الرسائل دون إرسال ثم اضغط الخيار");
    ReactNative.Alert.alert("User Note", old, [
      { text: "حذف", onPress: () => save("") },
      { text: "إغلاق" },
    ]);
  }

  function addNote(m, authorId) {
    const note = storage.notes?.[authorId ?? m?.authorId];
    if (note && m?.username) m.username += " (" + note + ")";
  }

  // ===== وضع الخصوصية =====
  const aliases = new Map();
  const nameAlias = new Map();
  let aliasCount = 0;

  function aliasFor(key, isMe) {
    if (!aliases.has(key)) {
      const n = isMe ? 0 : ++aliasCount;
      aliases.set(key, {
        name: isMe ? "أنا" : "شخص " + n,
        avatar: "https://cdn.discordapp.com/embed/avatars/" + (n % 6) + ".png",
      });
    }
    return aliases.get(key);
  }

  function mask(m, authorId) {
    if (!m?.username) return;
    const me = myId();
    const id = authorId ?? m.authorId;
    const alias = id
      ? aliasFor(id, id === me)
      : nameAlias.get(m.username) ?? aliasFor(m.username, false);
    nameAlias.set(m.username, alias);
    m.username = alias.name;
    if (m.avatarURL) m.avatarURL = alias.avatar;
    if (m.roleIcon) m.roleIcon = undefined;
  }

  // ===== ميزات تعمل على صفوف الرسائل =====
  const PLATFORM_ICON = { desktop: "🖥", mobile: "📱", web: "🌐" };

  function platformIcons(id) {
    const cs = findByStoreName("PresenceStore")?.getClientStatus?.(id);
    if (!cs) return "";
    return Object.keys(PLATFORM_ICON)
      .filter((k) => cs[k] && cs[k] !== "offline")
      .map((k) => PLATFORM_ICON[k]).join("");
  }

  const isBlocked = (id) => {
    const r = findByStoreName("RelationshipStore");
    return !!(r?.isBlocked?.(id) || r?.isIgnored?.(id));
  };

  function clearRow(m) {
    m.content = Array.isArray(m.content) ? [] : "";
    m.attachments = [];
    m.embeds = [];
    m.stickers = [];
    m.username = "";
  }

  function highlight(row) {
    const pc = ReactNative.processColor ?? ((c) => c);
    row.backgroundHighlight = {
      ...(row.backgroundHighlight ?? {}),
      backgroundColor: pc("rgba(88,101,242,0.15)"),
      gutterColor: pc("#5865F2"),
    };
  }

  function onRow(args, row) {
    try {
      const m = row?.message;
      if (!m) return;
      const authorId = args[0]?.message?.author?.id;
      if (active("noBlocked") && authorId && isBlocked(authorId)) return clearRow(m);
      if (active("privacy")) {
        mask(m, authorId);
        mask(m.referencedMessage?.message);
      } else {
        addNote(m, authorId);
        if (active("platform") && authorId && m.username) {
          const icons = platformIcons(authorId);
          if (icons) m.username += " " + icons;
        }
      }
      if (active("hideAttach") && m.attachments?.length) m.attachments = [];
      if (active("highlightOwn") && authorId && authorId === myId()) highlight(row);
    } catch (e) {}
  }

  function rowFeature() {
    const RowManager = metro.findByName("RowManager");
    if (!RowManager?.prototype?.generate) return false;
    extraStops.push(patcher.after("generate", RowManager.prototype, onRow));
    return true;
  }

  // ===== Silent Typing =====
  function silentTypingFeature() {
    const t = findByProps("startTyping", "stopTyping");
    if (!t?.startTyping) return false;
    extraStops.push(
      patcher.instead("startTyping", t, (args, orig) =>
        active("silentTyping") ? undefined : orig(...args))
    );
    return true;
  }

  // ===== Anonymise File Names =====
  function restFeature() {
    const rest = findByProps("getAPIBaseURL", "post");
    if (!rest?.post) return false;
    const byId = new Map();
    const rnd = (name) =>
      Math.random().toString(36).slice(2, 10) + (/\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? "");
    extraStops.push(patcher.before("post", rest, (args) => {
      try {
        if (!active("anonFiles")) return;
        const req = args[0];
        const url = String(req?.url ?? "");
        const body = req?.body;
        if (!body || typeof body !== "object") return;
        if (/\/channels\/\d+\/attachments$/.test(url) && Array.isArray(body.files)) {
          byId.clear();
          body.files.forEach((f) => {
            if (!f?.filename || /^voice-message/i.test(f.filename)) return;
            const n = rnd(f.filename);
            byId.set(String(f.id), n);
            f.filename = n;
          });
        } else if (/\/channels\/\d+\/messages$/.test(url) && Array.isArray(body.attachments)) {
          body.attachments.forEach((a) => {
            const n = byId.get(String(a?.id));
            if (n) a.filename = n;
          });
        }
      } catch (e) {}
    }));
    return true;
  }

  // ===== Relationship Notifier =====
  function relationshipFeature() {
    const flux = metro.common.FluxDispatcher;
    if (!flux?.subscribe) return false;
    const guildNames = new Map();
    const selfRemoved = new Set();
    const remember = () => {
      const gs = findByStoreName("GuildStore")?.getGuilds?.() ?? {};
      for (const id in gs) guildNames.set(id, gs[id]?.name);
    };
    remember();
    const rel = findByProps("removeRelationship");
    if (rel?.removeRelationship) {
      extraStops.push(patcher.before("removeRelationship", rel, (args) => {
        const id = String(args[0]);
        selfRemoved.add(id);
        setTimeout(() => selfRemoved.delete(id), 10000);
      }));
    }
    const note = (text) => ReactNative.Alert.alert("Relationship Notifier", text);
    const onRemove = (e) => {
      try {
        const r = e?.relationship;
        if (!active("relNotify") || !r?.id || r.type !== 1 || selfRemoved.has(String(r.id))) return;
        note(nameOf(findByStoreName("UserStore")?.getUser?.(r.id)) + " لم يعد في قائمة أصدقائك");
      } catch (err) {}
    };
    const onGuild = (e) => {
      try {
        const g = e?.guild;
        if (!active("relNotify") || !g?.id || g.unavailable) return;
        note("لم تعد في السيرفر: " + (guildNames.get(g.id) ?? g.id) + "\n(غادرت أو طُردت أو حُظرت)");
      } catch (err) {}
    };
    const onChannel = (e) => {
      try {
        const c = e?.channel;
        if (!active("relNotify") || c?.type !== 3) return;
        note("لم تعد في المجموعة: " + chanName(c));
      } catch (err) {}
    };
    const subs = [
      ["RELATIONSHIP_REMOVE", onRemove],
      ["GUILD_DELETE", onGuild],
      ["GUILD_CREATE", remember],
      ["CHANNEL_DELETE", onChannel],
    ];
    subs.forEach(([t, h]) => flux.subscribe(t, h));
    extraStops.push(() => subs.forEach(([t, h]) => flux.unsubscribe(t, h)));
    return true;
  }

  // ===== Hide Chat =====
  function filterHidden(ret) {
    const hidden = storage.hidden;
    if (!Array.isArray(ret) || !hidden || !enabled("hideChat")) return ret;
    if (!Object.keys(hidden).length) return ret;
    return ret.filter((x) => !hidden[typeof x === "string" ? x : x?.id]);
  }

  function hideChatFeature() {
    let ok = false;
    const targets = [
      ["PrivateChannelSortStore", ["getPrivateChannelIds", "getSortedChannels"]],
      ["ChannelStore", ["getSortedPrivateChannels"]],
    ];
    for (const [storeName, fns] of targets) {
      const store = findByStoreName(storeName);
      if (!store) continue;
      for (const fn of fns) {
        if (typeof store[fn] !== "function") continue;
        extraStops.push(patcher.after(fn, store, (args, ret) => filterHidden(ret)));
        ok = true;
      }
    }
    return ok;
  }

  function setHidden(id, v, api) {
    const h = { ...storage.hidden };
    if (v) h[id] = true;
    else delete h[id];
    storage.hidden = h;
    try { findByStoreName("PrivateChannelSortStore")?.emitChange?.(); } catch (e) {}
    toast(v ? "أُخفيت، أعد فتح قائمة الرسائل" : "أُعيد إظهارها");
    api.refresh();
  }

  // ===== Chat Folders =====
  const DEFAULT_FOLDERS = ["أصدقاء", "عمل", "عائلة", "أخرى"];
  const folderNames = () => [...DEFAULT_FOLDERS, ...(storage.folderNames ?? [])];

  function setFolder(channelId, name) {
    const f = { ...storage.folders };
    if (name) f[channelId] = name;
    else delete f[channelId];
    storage.folders = f;
  }

  // ===== Firstmessage =====
  function jump(channelId) {
    try {
      const actions = findByProps("jumpToMessage");
      if (actions?.jumpToMessage) {
        actions.jumpToMessage({ channelId, messageId: channelId, flash: false });
        return;
      }
      const guildId = chanOf(channelId)?.guild_id ?? "@me";
      metro.common.url.openURL("https://discord.com/channels/" + guildId + "/" + channelId + "/0");
    } catch (e) {
      toast("Firstmessage failed");
    }
  }

  // ===== Toolkit Menu =====
  function rowLabel(id) {
    if (TOGGLES.has(id)) return TITLE[id] + ": " + (flag(id) ? "On" : "Off");
    if (id === "timeBetween") return firstPick === null ? "Time Between: Start" : "Time Between: End";
    return TITLE[id];
  }

  function manage(id, api) {
    if (id === "manager") return toast("Feature Manager ثابتة دائماً");
    ReactNative.Alert.alert(TITLE[id], "الحالة الحالية: " + (enabled(id) ? "On" : "Off"), [
      { text: "On", onPress: () => { setEnabled(id, true); api.refresh(); } },
      { text: "Off", onPress: () => { setEnabled(id, false); api.refresh(); } },
      { text: "إلغاء", style: "cancel" },
    ]);
  }

  function runAction(id, ctx) {
    const { message, channelId } = ctx;
    switch (id) {
      case "firstMessage": return jump(channelId);
      case "chatStats": return chatStats(channelId);
      case "chatBalance": return chatBalance(channelId);
      case "replyWait": return replyWait(channelId);
      case "fileInfo": {
        const files = getFiles(message);
        return files.length ? fileInfo(files) : toast("لا يوجد ملف في هذه الرسالة");
      }
      case "calculate": {
        const eq = findEquations(message.content);
        return eq.length ? show("Calculate", eq.join("\n")) : toast("لا توجد معادلة في هذه الرسالة");
      }
      case "factCheck": return factCheck(message);
      case "linkCheck": return linkCheck(message);
      case "setMarker": return setMarker(message);
      case "goMarker": {
        const mk = storage.markers?.[channelId];
        return mk ? openMessage(mk) : toast("لا توجد علامة في هذه المحادثة");
      }
      case "timeBetween": return pickTime(message);
      case "keywordAlerts": return watchWords(message);
      case "userNote": return userNote(message);
      case "voiceDl": return voiceDownload(message);
      case "copyFile": return copyFileContents(message);
      case "readAll": return readAll();
    }
  }

  function press(id, ctx, api) {
    if (id === "manager") return api.go("manager");
    if (id === "folders") return api.go("folders");
    if (id === "hideChat") return api.go("hidden");
    if (TOGGLES.has(id)) {
      if (unavailable(id)) return toast(TITLE[id] + " غير متاحة في هذا الإصدار");
      setFlag(id, !flag(id));
      if (id === "privacy") toast("الخصوصية " + (flag(id) ? "مفعّلة" : "متوقفة") + "، أعد فتح المحادثة");
      return api.refresh();
    }
    api.close();
    try {
      runAction(id, ctx);
    } catch (e) {
      console.log(e);
      toast("تعذر تنفيذ: " + TITLE[id]);
    }
  }

  function Item({ label, sub, onPress, onLongPress, dim }) {
    const color = dim ? "#80848E" : isDark() ? "#F2F3F5" : "#060607";
    return React.createElement(
      Pressable,
      { onPress, onLongPress, delayLongPress: 350, style: { paddingVertical: 13, paddingHorizontal: 22 } },
      React.createElement(Text, { style: { color, fontSize: 16 } }, label),
      sub ? React.createElement(Text, { style: { color: "#80848E", fontSize: 12, marginTop: 2 } }, sub) : null
    );
  }

  function renderView(view, ctx, api) {
    const item = (key, label, onPress, extra) =>
      React.createElement(Item, { key, label, onPress, ...extra });
    const back = (to) => item("back", "← رجوع", () => api.go(to));
    const folders = () => storage.folders ?? {};

    if (view === "menu") {
      const marker = storage.markers?.[ctx.channelId];
      return IDS
        .filter((id) => id === "manager" || (enabled(id) && (id !== "goMarker" || marker)))
        .map((id) => item(id, rowLabel(id), () => press(id, ctx, api), {
          dim: unavailable(id),
          onLongPress: () => manage(id, api),
        }));
    }

    if (view === "manager") {
      return [
        back("menu"),
        item("hint", "اضغط لتبديل الميزة، أو اضغط مطولاً لاختيار On / Off", () => {}, { dim: true }),
        ...IDS.filter((id) => id !== "manager").map((id) =>
          item(id, (enabled(id) ? "✓  " : "✗  ") + TITLE[id],
            () => { setEnabled(id, !enabled(id)); api.refresh(); },
            { dim: !enabled(id), onLongPress: () => manage(id, api) })),
      ];
    }

    if (view === "folders") {
      const count = (n) => Object.values(folders()).filter((v) => v === n).length;
      return [
        back("menu"),
        isDM(chanOf(ctx.channelId)) && item("assign", "إضافة هذه المحادثة إلى مجلد…", () => api.go("assign")),
        ...folderNames().map((n) => item("f:" + n, n + "  (" + count(n) + ")", () => api.go("folder:" + n))),
        item("new", "إنشاء مجلد باسم النص المكتوب في مربع الرسائل", () => {
          const name = Array.from(draftOf(ctx.channelId)).slice(0, 20).join("");
          if (!name) return toast("اكتب اسم المجلد في مربع الرسائل أولاً");
          storage.folderNames = [...new Set([...(storage.folderNames ?? []), name])];
          api.refresh();
        }),
      ].filter(Boolean);
    }

    if (view === "assign") {
      const cur = folders()[ctx.channelId];
      return [
        back("folders"),
        ...folderNames().map((n) => item("a:" + n, (cur === n ? "✓  " : "") + n, () => {
          setFolder(ctx.channelId, n);
          toast("أُضيفت إلى: " + n);
          api.go("folders");
        })),
        cur && item("rm", "إزالة من المجلد", () => {
          setFolder(ctx.channelId, null);
          toast("أُزيلت من المجلد");
          api.go("folders");
        }),
      ].filter(Boolean);
    }

    if (view.startsWith("folder:")) {
      const name = view.slice(7);
      const ids = Object.keys(folders()).filter((id) => folders()[id] === name);
      return [
        back("folders"),
        ...(ids.length
          ? ids.map((id) => item("c:" + id, chanName(chanOf(id)), () => { api.close(); openChannel(id); }, {
              sub: "اضغط مطولاً للإزالة من المجلد",
              onLongPress: () => ReactNative.Alert.alert(chanName(chanOf(id)), "إزالة من «" + name + "»؟", [
                { text: "إزالة", onPress: () => { setFolder(id, null); api.refresh(); } },
                { text: "إلغاء", style: "cancel" },
              ]),
            }))
          : [item("empty", "المجلد فارغ", () => {}, { dim: true })]),
      ];
    }

    if (view === "hidden") {
      const ids = Object.keys(storage.hidden ?? {});
      return [
        back("menu"),
        isDM(chanOf(ctx.channelId)) && item("hide", "إخفاء هذه المحادثة من القائمة", () => setHidden(ctx.channelId, true, api)),
        ...ids.map((id) => item("h:" + id, "إظهار: " + chanName(chanOf(id)), () => setHidden(id, false, api))),
        !ids.length && item("none", "لا توجد محادثات مخفية", () => {}, { dim: true }),
      ].filter(Boolean);
    }
    return [];
  }

  function Toolkit({ message }) {
    const [, tick] = React.useReducer((x) => x + 1, 0);
    const [view, setView] = React.useState("closed");
    const ctx = { message, channelId: channelOf(message) };
    const api = {
      refresh: tick,
      go: setView,
      close: () => { try { getSheets()?.hideActionSheet(); } catch (e) {} },
    };
    const Row = rowComp();
    const opened = view !== "closed";
    const label = "Toolkit Menu" + (opened ? "  ▾" : "");
    const toggle = () => setView(opened ? "closed" : "menu");
    const icon = ui.assets.getAssetIDByName("ic_arrow_up");
    const header = Row
      ? React.createElement(Row, {
          key: "toolkit-header",
          label,
          icon: Row.Icon && icon ? React.createElement(Row.Icon, { source: icon }) : undefined,
          onPress: toggle,
        })
      : React.createElement(Item, { key: "toolkit-header", label, onPress: toggle });
    if (!opened) return header;
    const maxHeight = Math.round((ReactNative.Dimensions?.get?.("window")?.height ?? 800) * 0.5);
    return React.createElement(
      View, null, header,
      React.createElement(
        ReactNative.ScrollView,
        { style: { maxHeight }, nestedScrollEnabled: true },
        ...renderView(view, ctx, api)
      )
    );
  }

  function ManagerPage() {
    const [, refresh] = React.useReducer((x) => x + 1, 0);
    const api = { refresh };
    return React.createElement(
      View, null,
      ...IDS.filter((id) => id !== "manager").map((id) =>
        React.createElement(Item, {
          key: id,
          label: (enabled(id) ? "✓  " : "✗  ") + TITLE[id] + (unavailable(id) ? "  (غير متاحة)" : ""),
          dim: !enabled(id),
          onPress: () => { setEnabled(id, !enabled(id)); refresh(); },
          onLongPress: () => manage(id, api),
        }))
    );
  }

  // ===== إضافة Toolkit Menu إلى قائمة الرسالة =====
  function firstMessageFeature() {
    const { findInReactTree } = vendetta.utils;
    const sheets = getSheets();
    if (!sheets) {
      toast("Toolkit: action sheet not found");
      return () => {};
    }
    const patchedSheets = new WeakSet();
    const stops = [];
    let current = null;
    let active2 = true;

    function addRow(message, ret) {
      const Row = rowComp();
      if (!Row || !ret) return ret;
      const group = Row.Group
        ? React.createElement(Row.Group, { key: "toolkit-group" }, React.createElement(Toolkit, { key: "toolkit", message }))
        : React.createElement(View, { key: "toolkit-group" }, React.createElement(Toolkit, { key: "toolkit", message }));
      const list = findInReactTree(
        ret,
        (n) => Array.isArray(n) && n.some((c) => c?.type?.name === "ActionSheetRowGroup")
      );
      if (!list) return React.createElement(View, null, ret, group);
      if (!list.some((c) => c?.key === "toolkit-group")) {
        list.splice(Math.max(list.length - 1, 0), 0, group);
      }
      return ret;
    }

    stops.push(
      patcher.before("openLazy", sheets, ([component, key, data]) => {
        if (key !== "MessageLongPressActionSheet" || !data?.message) return;
        current = data.message;
        component.then((mod) => {
          if (!active2 || !mod || patchedSheets.has(mod)) return;
          patchedSheets.add(mod);
          const memo = typeof mod.default?.type === "function";
          stops.push(
            patcher.after(memo ? "type" : "default", memo ? mod.default : mod, (args, ret) => {
              try {
                const message = args[0]?.message ?? current;
                return message ? addRow(message, ret) : ret;
              } catch (e) {
                return ret;
              }
            })
          );
        });
      })
    );

    return () => {
      active2 = false;
      for (const stop of stops) stop();
      stops.length = 0;
    };
  }

  function startExtras() {
    const jobs = [
      [["privacy", "hideAttach", "noBlocked", "platform", "highlightOwn"], rowFeature],
      [["silentTyping"], silentTypingFeature],
      [["anonFiles"], restFeature],
      [["relNotify"], relationshipFeature],
      [["hideChat"], hideChatFeature],
      [[], keywordFeature],
    ];
    for (const [ids, start] of jobs) {
      let ok = true;
      try { ok = start() !== false; } catch (e) { console.log(e); ok = false; }
      ids.forEach((id) => { avail[id] = ok; });
    }
  }

  function stopExtras() {
    for (const stop of extraStops) stop();
    extraStops.length = 0;
    firstPick = null;
  }

  return {
    onLoad() {
      startExtras();
      try { stopFirstMessage = firstMessageFeature(); } catch (e) { console.log(e); }

      let tries = 0;
      const run = () => {
        const r = scan(true);
        if (r.patched) toast("Copy Bio: patched " + r.patched);
        if (++tries >= 40) { clearInterval(timer); timer = null; }
      };
      run();
      timer = setInterval(run, 3000);
    },
    onUnload() {
      stopExtras();
      stopFirstMessage?.();
      stopFirstMessage = null;
      if (timer) clearInterval(timer);
      timer = null;
      for (const un of unpatches) un();
      unpatches.length = 0;
    },
    settings: () =>
      React.createElement(
        View, { style: { padding: 16 } },
        React.createElement(ManagerPage),
        React.createElement(
          Pressable,
          {
            style: { backgroundColor: "#5865F2", padding: 14, borderRadius: 8, marginTop: 12 },
            onPress: () => {
              const r = scan(true);
              try {
                copy(r.found.join("\n") + "\nprops: " + lastKeys);
              } catch (e) {}
              toast("Found " + r.found.length + " (copied)");
            },
          },
          React.createElement(
            Text,
            { style: { color: "#fff", fontWeight: "600", textAlign: "center" } },
            "Scan and copy names"
          )
        )
      ),
  };
})()
