(() => {
  const { metro, patcher, ui } = vendetta;
  const { findByProps, findByStoreName } = metro;
  const { React, ReactNative } = metro.common;
  const { View, Text, Pressable, Linking } = ReactNative;

  const STRICT = /^(User)?(Profile)?(Bio|AboutMe)(Section|Card|Content|Text)?$/;
  const LOOSE = /profile.*(bio|about|banner|avatar|header)|(banner|avatar|header).*profile/i;
  const BLUE = "#00A8FC";
  const unpatches = [];
  const done = new WeakSet();
  let timer = null;
  let lastKeys = "";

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

  // ===== الميزة الثانية: Firstmessage =====
  function firstMessageFeature() {
    const { findInReactTree } = vendetta.utils;
    const sheets = findByProps("openLazy", "hideActionSheet");
    if (!sheets) {
      toast("Firstmessage: action sheet not found");
      return () => {};
    }
    const patchedSheets = new WeakSet();
    const stops = [];
    let current = null;
    let active = true;

    function jump(message) {
      const channelId = message.channel_id ?? message.channelId;
      try { sheets.hideActionSheet(); } catch (e) {}
      try {
        // معرف القناة أقدم من كل رسائلها، فالقفز إليه يفتح بدايتها
        const actions = findByProps("jumpToMessage");
        if (actions?.jumpToMessage) {
          actions.jumpToMessage({ channelId, messageId: channelId, flash: false });
          return;
        }
        const guildId =
          findByStoreName("ChannelStore")?.getChannel?.(channelId)?.guild_id ?? "@me";
        metro.common.url.openURL(
          "https://discord.com/channels/" + guildId + "/" + channelId + "/0"
        );
      } catch (e) {
        toast("Firstmessage failed");
      }
    }

    function addRow(message, ret) {
      const Row = findByProps("ActionSheetRow")?.ActionSheetRow;
      if (!Row || !ret) return ret;
      const icon = ui.assets.getAssetIDByName("ic_arrow_up");
      const make = (key, label, onPress) =>
        React.createElement(Row, {
          key,
          label,
          icon: Row.Icon && icon ? React.createElement(Row.Icon, { source: icon }) : undefined,
          onPress,
        });
      const rows = [make("firstmessage", "First Message", () => jump(message))];
      messageRows(message).forEach(([label, action]) => {
        rows.push(make(label, label, () => {
          try { sheets.hideActionSheet(); } catch (e) {}
          try { action(); } catch (e) { console.log(e); toast("تعذر تنفيذ: " + label); }
        }));
      });
      const group = Row.Group
        ? React.createElement(Row.Group, { key: "firstmessage-group" }, ...rows)
        : React.createElement(View, { key: "firstmessage-group" }, ...rows);
      const list = findInReactTree(
        ret,
        (n) => Array.isArray(n) && n.some((c) => c?.type?.name === "ActionSheetRowGroup")
      );
      if (!list) return React.createElement(View, null, ret, group);
      if (!list.some((c) => c?.key === "firstmessage-group")) {
        // قبل آخر مجموعة (حذف الرسالة)
        list.splice(Math.max(list.length - 1, 0), 0, group);
      }
      return ret;
    }

    stops.push(
      patcher.before("openLazy", sheets, ([component, key, data]) => {
        if (key !== "MessageLongPressActionSheet" || !data?.message) return;
        current = data.message;
        component.then((mod) => {
          if (!active || !mod || patchedSheets.has(mod)) return;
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
      active = false;
      for (const stop of stops) stop();
      stops.length = 0;
    };
  }


  // ===== أدوات مشتركة =====
  const storage = vendetta.plugin?.storage ?? {};
  const extraStops = [];

  function show(title, text) {
    ReactNative.Alert.alert(title, text, [
      { text: "نسخ", onPress: () => copy(text) },
      { text: "إغلاق" },
    ]);
  }

  const idTime = (id) => Math.floor(Number(id) / 4194304) + 1420070400000;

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

  // ===== إحصائيات المحادثة =====
  function chatStats(channelId) {
    const store = findByStoreName("MessageStore")?.getMessages?.(channelId);
    const list = store?.toArray?.() ?? store?._array ?? [];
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

  // ===== مؤقت الرد =====
  const reminderTimers = new Map();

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

  function schedule(r) {
    reminderTimers.set(r.key, setTimeout(() => {
      reminderTimers.delete(r.key);
      storage.reminders = (storage.reminders ?? []).filter((x) => x.key !== r.key);
      ReactNative.Alert.alert("رد على " + r.name, r.note || "حان وقت الرد", [
        { text: "إغلاق" },
        { text: "فتح الرسالة", onPress: () => openMessage(r) },
      ]);
    }, Math.max(r.at - Date.now(), 1000)));
  }

  function parseReminder(input) {
    const m = latinDigits(input ?? "").trim().match(/^(\d{1,5})(?:\s+([\s\S]*))?$/);
    const minutes = m ? Number(m[1]) : 0;
    return minutes > 0 && minutes <= 20160 ? { minutes, note: m[2] ?? "" } : null;
  }

  function saveReminder(message, minutes, note) {
    const channelId = message.channel_id ?? message.channelId;
    const r = {
      key: message.id + ":" + Date.now(),
      channelId,
      messageId: message.id,
      guildId: findByStoreName("ChannelStore")?.getChannel?.(channelId)?.guild_id ?? "@me",
      name: message.author?.globalName ?? message.author?.username ?? "هذا الشخص",
      note,
      at: Date.now() + minutes * 60000,
    };
    storage.reminders = [...(storage.reminders ?? []), r];
    schedule(r);
    toast("سأذكّرك بعد " + duration(minutes * 60000));
  }

  // الملاحظة تُقرأ من مربع الكتابة (دون إرسال) بدل نافذة إدخال
  function addReminder(message) {
    const channelId = message.channel_id ?? message.channelId;
    const draft = String(findByStoreName("DraftStore")?.getDraft?.(channelId, 0) ?? "").trim();
    const parsed = parseReminder(draft);
    if (parsed) return saveReminder(message, parsed.minutes, parsed.note);
    ReactNative.Alert.alert(
      "ذكّرني أرد بعد",
      draft ? "الملاحظة: " + draft : "لإضافة ملاحظة اكتبها في مربع الكتابة دون إرسال",
      [
        { text: "10 دقائق", onPress: () => saveReminder(message, 10, draft) },
        { text: "ساعة", onPress: () => saveReminder(message, 60, draft) },
        { text: "3 ساعات", onPress: () => saveReminder(message, 180, draft) },
      ],
      { cancelable: true }
    );
  }

  // ===== حساب الوقت بين رسالتين =====
  let firstPick = null;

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

  // ===== أدوات v9 =====
  const myId = () => findByStoreName("UserStore")?.getCurrentUser?.()?.id;
  const nameOf = (u) => u?.globalName ?? u?.username ?? "?";
  const channelOf = (m) => m.channel_id ?? m.channelId;
  const draftOf = (channelId) =>
    String(findByStoreName("DraftStore")?.getDraft?.(channelId, 0) ?? "").trim();

  function loaded(channelId) {
    const store = findByStoreName("MessageStore")?.getMessages?.(channelId);
    return [...(store?.toArray?.() ?? store?._array ?? [])]
      .sort((a, b) => idTime(a.id) - idTime(b.id));
  }

  // --- Chat Balance ---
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

  // --- Reply Wait ---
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

  // --- Fact Check ---
  function factCheck(message) {
    const text = String(message.content ?? "").replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>/g, " ").trim();
    if (!text) return toast("لا يوجد نص في هذه الرسالة");
    Linking.openURL("https://www.google.com/search?q=" + encodeURIComponent(Array.from(text).slice(0, 250).join("")));
  }

  // --- Link Checker ---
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

  // --- Resume Here ---
  function setMarker(message) {
    const channelId = channelOf(message);
    const guildId = findByStoreName("ChannelStore")?.getChannel?.(channelId)?.guild_id ?? "@me";
    storage.markers = { ...storage.markers, [channelId]: { channelId, guildId, messageId: message.id } };
    toast("تم وضع العلامة هنا");
  }

  // --- Keyword Alerts ---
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

  // --- User Note ---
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
  function togglePrivacy() {
    storage.privacy = !storage.privacy;
    toast("الخصوصية " + (storage.privacy ? "مفعّلة" : "متوقفة") + "، أعد فتح المحادثة");
  }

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
    const me = findByStoreName("UserStore")?.getCurrentUser?.()?.id;
    const id = authorId ?? m.authorId;
    const alias = id
      ? aliasFor(id, id === me)
      : nameAlias.get(m.username) ?? aliasFor(m.username, false);
    nameAlias.set(m.username, alias);
    m.username = alias.name;
    if (m.avatarURL) m.avatarURL = alias.avatar;
    if (m.roleIcon) m.roleIcon = undefined;
  }

  function privacyFeature() {
    const RowManager = metro.findByName("RowManager");
    if (!RowManager?.prototype?.generate) {
      toast("وضع الخصوصية غير مدعوم في هذا الإصدار");
      return;
    }
    extraStops.push(patcher.after("generate", RowManager.prototype, (args, row) => {
      const authorId = args[0]?.message?.author?.id;
      if (!storage.privacy) return addNote(row?.message, authorId);
      mask(row?.message, authorId);
      mask(row?.message?.referencedMessage?.message);
    }));
  }

  // ===== خيارات قائمة الرسالة =====
  function messageRows(message) {
    const channelId = message.channel_id ?? message.channelId;
    const files = getFiles(message);
    const equations = findEquations(message.content);
    const marker = storage.markers?.[channelId];
    return [
      ["Chat Stats", () => chatStats(channelId)],
      ["Chat Balance", () => chatBalance(channelId)],
      ["Reply Wait", () => replyWait(channelId)],
      ["File Info", () => files.length ? fileInfo(files) : toast("لا يوجد ملف في هذه الرسالة")],
      ["Calculate", () => equations.length ? show("Calculate", equations.join("\n")) : toast("لا توجد معادلة في هذه الرسالة")],
      ["Fact Check", () => factCheck(message)],
      ["Link Checker", () => linkCheck(message)],
      ["Remind Me", () => addReminder(message)],
      ["Set Marker", () => setMarker(message)],
      marker && ["Go to Marker", () => openMessage(marker)],
      [firstPick === null ? "Time Between: Start" : "Time Between: End", () => pickTime(message)],
      ["Keyword Alerts", () => watchWords(message)],
      ["User Note", () => userNote(message)],
      ["Privacy Mode: " + (storage.privacy ? "On" : "Off"), togglePrivacy],
    ].filter(Boolean);
  }

  function startExtras() {
    for (const start of [privacyFeature, keywordFeature]) {
      try { start(); } catch (e) { console.log(e); }
    }
    for (const r of storage.reminders ?? []) schedule(r);
  }

  function stopExtras() {
    for (const stop of extraStops) stop();
    extraStops.length = 0;
    for (const t of reminderTimers.values()) clearTimeout(t);
    reminderTimers.clear();
    firstPick = null;
  }

  // ===== الإعدادات =====
  function Toggles() {
    const [, refresh] = React.useReducer((x) => x + 1, 0);
    const toggle = (label, on, press) =>
      React.createElement(
        Pressable,
        {
          key: label,
          onPress: () => { press(); refresh(); },
          style: { backgroundColor: on ? "#248046" : "#4E5058", padding: 14, borderRadius: 8, marginBottom: 10 },
        },
        React.createElement(
          Text,
          { style: { color: "#fff", fontWeight: "600", textAlign: "center" } },
          label + ": " + (on ? "مفعّل" : "متوقف")
        )
      );
    return React.createElement(
      View, null,
      toggle("Privacy Mode", !!storage.privacy, togglePrivacy)
    );
  }

  let stopFirstMessage = null;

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
        React.createElement(Toggles),
        React.createElement(
          Pressable,
          {
            style: { backgroundColor: "#5865F2", padding: 14, borderRadius: 8 },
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
