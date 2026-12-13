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
      const rows = [make("firstmessage", "Firstmessage", () => jump(message))];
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
    show("إحصائيات المحادثة",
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
    show("معلومات الملف", files.map((f) => {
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

  function addReminder(message) {
    const channelId = message.channel_id ?? message.channelId;
    ui.alerts.showInputAlert({
      title: "ذكّرني أرد",
      placeholder: "الدقائق ثم الملاحظة، مثال: 30 رد على سؤاله",
      confirmText: "حفظ",
      cancelText: "إلغاء",
      onConfirm: (input) => {
        const parsed = parseReminder(input);
        if (!parsed) return toast("اكتب عدد الدقائق أولاً (حتى 20160)");
        const r = {
          key: message.id + ":" + Date.now(),
          channelId,
          messageId: message.id,
          guildId: findByStoreName("ChannelStore")?.getChannel?.(channelId)?.guild_id ?? "@me",
          name: message.author?.globalName ?? message.author?.username ?? "هذا الشخص",
          note: parsed.note,
          at: Date.now() + parsed.minutes * 60000,
        };
        storage.reminders = [...(storage.reminders ?? []), r];
        schedule(r);
        toast("سأذكّرك بعد " + parsed.minutes + " دقيقة");
      },
    });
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
      if (!storage.privacy) return;
      mask(row?.message, args[0]?.message?.author?.id);
      mask(row?.message?.referencedMessage?.message);
    }));
  }

  // ===== إخفاء الإزعاج =====
  const ANNOYING = /^(shop|shop this look|nitro|get nitro|buy nitro|gift nitro|send a gift)$/i;
  const isAnnoying = (p) =>
    [p?.label, p?.title, p?.accessibilityLabel].some(
      (t) => typeof t === "string" && ANNOYING.test(t)
    );

  function cleanItems(items) {
    let changed = false;
    const out = [];
    for (const item of items) {
      if (Array.isArray(item)) {
        const inner = cleanItems(item);
        if (inner !== item) changed = true;
        out.push(inner);
      } else if (isAnnoying(item)) {
        changed = true;
      } else {
        out.push(item);
      }
    }
    return changed ? out : items;
  }

  function cleanElement(args, orig) {
    const [type, props] = args;
    if (storage.hideAds !== false && props) {
      if (isAnnoying(props)) return orig(React.Fragment, {});
      if (Array.isArray(props.items)) {
        const items = cleanItems(props.items);
        if (items !== props.items) {
          return orig(type, { ...props, items }, ...args.slice(2));
        }
      }
    }
    return orig(...args);
  }

  function hideAdsFeature() {
    const jsx = findByProps("jsx", "jsxs");
    for (const [obj, name] of [[jsx, "jsx"], [jsx, "jsxs"], [React, "createElement"]]) {
      if (obj?.[name]) extraStops.push(patcher.instead(name, obj, cleanElement));
    }
  }

  function toggleAds() {
    storage.hideAds = storage.hideAds === false;
    toast("إخفاء الإزعاج " + (storage.hideAds ? "مفعّل" : "متوقف"));
  }

  // ===== خيارات قائمة الرسالة =====
  function messageRows(message) {
    const channelId = message.channel_id ?? message.channelId;
    const files = getFiles(message);
    const equations = findEquations(message.content);
    return [
      ["إحصائيات المحادثة", () => chatStats(channelId)],
      ["معلومات الملف", () => files.length ? fileInfo(files) : toast("لا يوجد ملف في هذه الرسالة")],
      ["احسب", () => equations.length ? show("الحاسبة", equations.join("\n")) : toast("لا توجد معادلة في هذه الرسالة")],
      ["ذكّرني أرد", () => addReminder(message)],
      [firstPick === null ? "حساب الوقت: الأولى" : "حساب الوقت: الثانية", () => pickTime(message)],
      [storage.privacy ? "إيقاف الخصوصية" : "وضع الخصوصية", togglePrivacy],
      [storage.hideAds !== false ? "إظهار الإزعاج" : "إخفاء الإزعاج", toggleAds],
    ];
  }

  function startExtras() {
    for (const start of [privacyFeature, hideAdsFeature]) {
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
      toggle("وضع الخصوصية", !!storage.privacy, togglePrivacy),
      toggle("إخفاء الإزعاج", storage.hideAds !== false, toggleAds)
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
