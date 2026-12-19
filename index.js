(() => {
  const { metro, patcher, ui } = vendetta;
  const { findByProps, findByStoreName } = metro;
  const { React, ReactNative } = metro.common;
  const { View, Text, Pressable, Linking } = ReactNative;

  const STRICT = /^(User)?(Profile)?(Bio|AboutMe)(Section|Card|Content|Text)?$/;
  const LOOSE = /profile.*(bio|about|banner|avatar|header)|(banner|avatar|header).*profile/i;
  const BLUE = "#00A8FC";
  const ATT = /voice.*message|audio.*(player|attach|message)|(player|attach).*audio|file.*(attach|embed|preview)|attach.*(file|audio|voice)/i;
  // مكوّنات بطاقة النشاط (Listening / Playing ...)
  const ACT = /^(User)?(Profile)?(Rich)?(Presence|Activity)(Card)?$|(activity|presence|spotify|listening).*(card|section)|(card|section).*(activity|presence)/i;
  const claimed = new Map();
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
  let bypass = false;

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
  const idOf = (x) => (typeof x === "string" ? x : x?.id);
  const fg = () => (isDark() ? "#F2F3F5" : "#060607");
  const raw = (fn) => {
    bypass = true;
    try { return fn(); } finally { bypass = false; }
  };
  const emitDMs = () => { try { findByStoreName("PrivateChannelSortStore")?.emitChange?.(); } catch (e) {} };
  const emitGuilds = () => { try { findByStoreName("SortedGuildStore")?.emitChange?.(); } catch (e) {} };
  const guildName = (id) => findByStoreName("GuildStore")?.getGuild?.(id)?.name ?? id;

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
    String(t).replace(/[\u0660-\u0669]/g, (d) => "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d)).replace(/\u066B/g, ".");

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
    "userNote", "voiceDl", "copyFile", "readAll", "folders", "hideChat", "servers",
    "privacy", "silentTyping", "anonFiles", "hideAttach", "noBlocked", "platform",
    "highlightOwn", "relNotify", "attachButtons", "statusButtons", "copyNote",
    "messagesTab", "manager",
  ];
  const TITLE = {
    firstMessage: "First Message", chatStats: "Chat Stats", chatBalance: "Chat Balance",
    replyWait: "Reply Wait", fileInfo: "File Info", calculate: "Calculate",
    factCheck: "Fact Check", linkCheck: "Link Checker", setMarker: "Set Marker",
    goMarker: "Go to Marker", timeBetween: "Time Between", keywordAlerts: "Keyword Alerts",
    userNote: "User Note", voiceDl: "Voice Message Download", copyFile: "Copy File Contents",
    readAll: "Read All", folders: "Chat Folders", hideChat: "Hide Chat",
    servers: "Server Organizer", privacy: "Privacy Mode", silentTyping: "Silent Typing",
    anonFiles: "Anonymise File Names", hideAttach: "Hide Attachments",
    noBlocked: "No Blocked Messages", platform: "Platform Indicators",
    highlightOwn: "HighlightOwnMessages", relNotify: "Relationship Notifier",
    attachButtons: "Attachment Buttons", statusButtons: "Status Buttons",
    copyNote: "Copy Note",
    messagesTab: "Messages Tab",
    manager: "Feature Manager",
  };
  const TOGGLES = new Set([
    "privacy", "silentTyping", "anonFiles", "hideAttach", "noBlocked",
    "platform", "highlightOwn", "relNotify",
  ]);
  const BACKGROUND = new Set(["attachButtons", "statusButtons", "copyNote", "messagesTab"]);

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
  let lastUser = null;
  let lastUserAt = 0;
  let menuDiag = null;
  let menuDiagResult = null;
  const actClaim = new Map();

  function findUserId(props) {
    const r = findUserId0(props);
    if (r) { lastUser = r; lastUserAt = Date.now(); }
    return r;
  }

  function findUserId0(props) {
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

  // يضمن ظهور مجموعة أزرار واحدة فقط لكل مفتاح، حتى لو رُسم أكثر من مكوّن
  const owners = new Map();
  const waiters = new Map();

  function Once({ k, children }) {
    const id = React.useRef({}).current;
    const [, tick] = React.useReducer((x) => x + 1, 0);
    if (!owners.has(k)) owners.set(k, id);
    const mine = owners.get(k) === id;
    React.useEffect(() => {
      if (!mine) {
        const set = waiters.get(k) ?? new Set();
        set.add(tick);
        waiters.set(k, set);
      }
      return () => {
        waiters.get(k)?.delete(tick);
        if (owners.get(k) === id) {
          owners.delete(k);
          waiters.get(k)?.forEach((t) => t());
        }
      };
    }, [k, mine]);
    return mine ? children : null;
  }

  const once = (k, el) => React.createElement(Once, { k }, el);

  function btn(label, onPress) {
    return React.createElement(
      Pressable,
      { hitSlop: 8, onPress, style: { paddingVertical: 6, marginRight: 16 } },
      React.createElement(Text, { style: { color: BLUE, fontSize: 14, fontWeight: "600" } }, label)
    );
  }

  function getDisplayName(id, props) {
    try {
      const u = (id && findByStoreName("UserStore")?.getUser?.(id)) || props?.user || props?.profile?.user;
      return u?.globalName || u?.global_name || u?.username || null;
    } catch (e) {
      return null;
    }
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
        btn("Copy Name", () => {
          const name = getDisplayName(id, props);
          if (!name) return toast("Name not found");
          try { copy(name); toast("Name copied: " + name); } catch (e) { toast("Copy failed"); }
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
        once("bio:" + bio.slice(0, 60), React.createElement(
          View,
          { style: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" } },
          ...row
        ))
      );
    } catch (e) {
      return ret;
    }
  }

  // ===== أزرار الحالة (Status): نسخ الاسم / الوصف / تحميل الصورة =====
  const validActivity = (a) =>
    !!a && typeof a === "object" && typeof a.name === "string" && typeof a.type === "number";

  function findActivity(props) {
    const direct = props.activity ?? props.richPresence ?? props.presence?.activity;
    if (validActivity(direct)) return direct;
    const list = props.activities ?? props.presence?.activities;
    if (Array.isArray(list)) {
      const a = list.find((x) => validActivity(x) && x.type !== 4);
      if (a) return a;
    }
    const uid = findUserId(props);
    if (uid) {
      try {
        const acts = findByStoreName("PresenceStore")?.getActivities?.(uid);
        if (Array.isArray(acts)) {
          const a = acts.find((x) => validActivity(x) && x.type !== 4);
          if (a) return a;
        }
      } catch (e) {}
    }
    return null;
  }

  function activityText(a) {
    const assets = a.assets ?? {};
    return [a.details, a.state, assets.large_text ?? assets.largeText]
      .filter((x) => typeof x === "string" && x.trim())
      .join("\n");
  }

  function activityImage(a) {
    const assets = a.assets ?? {};
    const img =
      assets.large_image ?? assets.largeImage ?? assets.small_image ?? assets.smallImage;
    if (!img) return null;
    const s = String(img);
    if (s.startsWith("mp:external/")) return "https://media.discordapp.net/external/" + s.slice(12);
    if (s.startsWith("mp:")) return "https://media.discordapp.net/" + s.slice(3);
    if (s.startsWith("spotify:")) return "https://i.scdn.co/image/" + s.slice(8);
    if (s.startsWith("youtube:")) return "https://i.ytimg.com/vi/" + s.slice(8) + "/hqdefault_live.jpg";
    if (s.startsWith("twitch:")) {
      return "https://static-cdn.jtvnw.net/previews-ttv/live_user_" + s.slice(7) + "-1280x720.jpg";
    }
    if (/^https?:\/\//i.test(s)) return s;
    const app = a.application_id ?? a.applicationId;
    return app ? "https://cdn.discordapp.com/app-assets/" + app + "/" + s + ".png?size=1024" : null;
  }

  function addActivityButtons(props, ret, name) {
    try {
      if (!ret || !props || !enabled("statusButtons")) return ret;
      const a = findActivity(props);
      if (!a) return ret;
      // منع تكرار الأزرار عندما يطابق أكثر من مكوّن نفس النشاط
      const key = "act:" + a.name + ":" + (a.application_id ?? "") + ":" + (a.details ?? "") + ":" + (a.state ?? "");
      const row = [
        btn("Copy Status", () => {
          try { copy(a.name); toast("Status copied: " + a.name); } catch (e) { toast("Copy failed"); }
        }),
        btn("Copy Description", () => {
          const t = activityText(a);
          if (!t) return toast("No description found");
          try { copy(t); toast("Description copied"); } catch (e) { toast("Copy failed"); }
        }),
        btn("Download Status Image", () => download(activityImage(a), "status image")),
      ];
      return React.createElement(
        View, null, ret,
        once(key, React.createElement(
          View,
          { style: { flexDirection: "row", flexWrap: "wrap", alignItems: "center" } },
          ...row
        ))
      );
    } catch (e) {
      return ret;
    }
  }

  // ===== Copy Note (في قائمة ⋯ الخاصة ببروفايل المستخدم) =====
  function noteText(id) {
    try {
      const acts = findByStoreName("PresenceStore")?.getActivities?.(id);
      const c = Array.isArray(acts) ? acts.find((a) => a?.type === 4) : null;
      const t = [c?.emoji?.id ? "" : c?.emoji?.name, c?.state].filter(Boolean).join(" ").trim();
      if (t) return t;
    } catch (e) {}
    try {
      const n = findByStoreName("NoteStore")?.getNote?.(id);
      const t = typeof n === "string" ? n : n?.note;
      if (t && String(t).trim()) return String(t);
    } catch (e) {}
    return null;
  }

  function copyNote(id) {
    if (!id) return toast("User ID not found");
    const t = noteText(id);
    if (!t) return toast("No note found");
    try { copy(t); toast("Note copied"); } catch (e) { toast("Copy failed"); }
  }

  function profileMenuFeature() {
    const { findInReactTree } = vendetta.utils;
    const sheets = getSheets();
    if (!sheets?.openLazy) return false;
    const patchedMods = new WeakSet();
    const stops = [];
    let alive = true;
    let current = null;

    const addNoteRow = (ret, props) => {
      const Row = rowComp();
      if (!Row || !ret || !enabled("copyNote")) return ret;
      const isUserRow = (c) => c?.props?.label === "Copy Username";
      const list = findInReactTree(ret, (n) => Array.isArray(n) && n.some(isUserRow));
      if (!list || list.some((c) => c?.key === "copy-note")) return ret;
      const id = findUserId(props ?? {}) ?? current;
      const at = list.findIndex(isUserRow);
      list.splice(at + 1, 0, React.createElement(Row, {
        key: "copy-note",
        label: "Copy Note",
        onPress: () => {
          try { getSheets()?.hideActionSheet(); } catch (e) {}
          copyNote(id);
        },
      }));
      return ret;
    };

    stops.push(
      patcher.before("openLazy", sheets, ([component, key, data]) => {
        if (typeof key !== "string" || key === "MessageLongPressActionSheet" || !/user|profile/i.test(key)) return;
        current = findUserId(data ?? {});
        component.then((mod) => {
          if (!alive || !mod || patchedMods.has(mod)) return;
          patchedMods.add(mod);
          const memo = typeof mod.default?.type === "function";
          if (!memo && typeof mod.default !== "function") return;
          stops.push(
            patcher.after(memo ? "type" : "default", memo ? mod.default : mod, (args, ret) => {
              try { return addNoteRow(ret, args[0]); } catch (e) { return ret; }
            })
          );
        });
      })
    );

    extraStops.push(() => {
      alive = false;
      for (const s of stops) s();
      stops.length = 0;
    });
    return true;
  }

  // يضيف Copy Note بعد أي صف "Copy Username" أياً كان نوع القائمة
  function menuFeature() {
    const TXT = "Copy Username";
    const isEl = (c) => !!c && typeof c === "object" && !!c.props && !!c.$$typeof;
    let diag = false;
    let diagInfo = null;

    // يبحث (بعمق محدود) عن عنصر يحتوي النص المطلوب
    const hasText = (n, d, want) => {
      const w = want ?? TXT;
      if (n == null || d > 4) return false;
      if (typeof n === "string") return n === w;
      if (Array.isArray(n)) return n.some((x) => hasText(x, d + 1, w));
      if (typeof n !== "object") return false;
      if (isEl(n)) {
        const p = n.props;
        return hasText(p.label, d + 1, w) || hasText(p.title, d + 1, w) ||
          hasText(p.text, d + 1, w) || hasText(p.children, d + 1, w);
      }
      return n.label === w || n.title === w || n.name === w || n.text === w;
    };

    const swapText = (n, d) => {
      if (n == null || d > 5) return n;
      if (typeof n === "string") return n === TXT ? "Copy Note" : n;
      if (Array.isArray(n)) return n.map((x) => swapText(x, d + 1));
      if (isEl(n)) {
        const p = {};
        for (const k of ["label", "title", "text", "children"]) {
          if (k in n.props) p[k] = swapText(n.props[k], d + 1);
        }
        return React.cloneElement(n, p);
      }
      return n;
    };

    const onPress = () => {
      for (const f of [
        () => getSheets()?.hideActionSheet(),
        () => findByProps("closeContextMenu")?.closeContextMenu(),
        () => findByProps("hideContextMenu")?.hideContextMenu(),
        () => findByProps("closePopout")?.closePopout?.(),
      ]) { try { f(); } catch (e) {} }
      copyNote(lastUser);
    };

    const noteRow = (row) => {
      if (isEl(row)) {
        const extra = { key: "copy-note", onPress };
        const p = row.props;
        if ("onSelect" in p) extra.onSelect = onPress;
        if ("onClick" in p) extra.onClick = onPress;
        if ("action" in p) extra.action = onPress;
        const c = React.cloneElement(row, { ...extra, ...swapProps(p) });
        return c;
      }
      const o = { ...row, key: "copy-note", id: "copy-note" };
      for (const k of ["onPress", "onSelect", "action", "onClick"]) if (k in row) o[k] = onPress;
      if (!("onPress" in o)) o.onPress = onPress;
      for (const k of ["label", "title", "name", "text"]) if (row[k] === TXT) o[k] = "Copy Note";
      return o;
    };
    const swapProps = (p) => {
      const out = {};
      for (const k of ["label", "title", "text", "children"]) {
        if (k in p) out[k] = swapText(p[k], 0);
      }
      return out;
    };

    const isRow = (c) => !!c && typeof c === "object" && hasText(c, 0) &&
      (isEl(c) ? true : (c.label === TXT || c.title === TXT || c.name === TXT || c.text === TXT));

    const inject = (arr) => {
      if (!Array.isArray(arr) || arr.some((c) => c?.key === "copy-note" || c?.id === "copy-note" || (c && typeof c === "object" && hasText(c, 0, "Copy Note")))) return false;
      const i = arr.findIndex(isRow);
      if (i < 0) return false;
      arr.splice(i + 1, 0, noteRow(arr[i]));
      return true;
    };

    // يمشي داخل props (حتى عمق 4) باحثاً عن مصفوفة تحوي صف Copy Username
    const seen = new Set();
    const walk = (v, d, path, budget) => {
      if (!v || typeof v !== "object" || d > 4 || budget.n-- <= 0 || seen.has(v)) return false;
      seen.add(v);
      if (Array.isArray(v)) {
        if (inject(v)) { if (diag) diagInfo.path = path; return true; }
        for (let i = 0; i < v.length; i++) if (walk(v[i], d + 1, path + "[" + i + "]", budget)) return true;
        return false;
      }
      const target = isEl(v) ? v.props : v;
      if (!target || typeof target !== "object") return false;
      for (const k of Object.keys(target)) {
        let c;
        try { c = target[k]; } catch (e) { continue; }
        if (c && typeof c === "object" && walk(c, d + 1, path + "." + k, budget)) return true;
      }
      return false;
    };

    const quick = (props) => {
      // فحص رخيص قبل المشي العميق
      if (!props || typeof props !== "object") return false;
      for (const k in props) {
        const v = props[k];
        if (v && typeof v === "object") return true;
      }
      return false;
    };

    const hasPropsText = (props) => {
      const b = { n: 80 };
      const go = (v, d) => {
        if (!v || d > 4 || b.n-- <= 0) return false;
        if (typeof v === "string") return v === TXT;
        if (typeof v !== "object") return false;
        const t = isEl(v) ? v.props : v;
        for (const k of Object.keys(t)) {
          let c;
          try { c = t[k]; } catch (e) { continue; }
          if (go(c, d + 1)) return true;
        }
        return false;
      };
      return go(props, 0);
    };

    const handler = (args) => {
      try {
        if (args.length < 2 || !(enabled("copyNote") || diag)) return;
        const props = args[1];
        if (!quick(props)) return;
        seen.clear();
        if (diag && !diagInfo.type && hasPropsText(props)) {
          const t = args[0];
          diagInfo.type = typeof t === "function" ? (t.displayName || t.name || "anon-fn") : String(t?.displayName ?? t?.name ?? t);
          diagInfo.keys = Object.keys(props).join(",");
        }
        if (!enabled("copyNote")) return;
        if (Date.now() - lastUserAt > 3600000) return;
        if (walk(props, 0, "props", { n: 80 })) return;
        for (let i = 2; i < args.length; i++) {
          if (Array.isArray(args[i]) && inject(args[i])) return;
        }
        const rest = args.slice(2);
        const i = rest.findIndex(isRow);
        if (i >= 0 && !rest.some((c) => c?.key === "copy-note" || (c && typeof c === "object" && hasText(c, 0, "Copy Note")))) {
          args.splice(2 + i + 1, 0, noteRow(rest[i]));
        }
      } catch (e) {}
    };

    let hooked = false;
    if (typeof React.createElement === "function") {
      extraStops.push(patcher.before("createElement", React, handler));
      hooked = true;
    }
    const runtime = findByProps("jsx", "jsxs");
    if (runtime) {
      for (const fn of ["jsx", "jsxs", "jsxDEV"]) {
        if (typeof runtime[fn] === "function") {
          extraStops.push(patcher.before(fn, runtime, handler));
          hooked = true;
        }
      }
    }

    // تشخيص: يلتقط أول عنصر يحتوي Copy Username وينسخ بنيته
    menuDiag = () => {
      diag = true;
      diagInfo = { type: null, keys: null, path: null };
      toast("افتح قائمة ⋯ الآن ثم عد وانسخ التشخيص");
    };
    menuDiagResult = () => {
      diag = false;
      const r = diagInfo ? JSON.stringify(diagInfo) : "no data";
      try { copy(r); } catch (e) {}
      toast("نُسخ التشخيص: " + r.slice(0, 80));
    };
    return hooked;
  }

  function patchTarget(exp) {
    const d = exp.default;
    if (typeof d === "function") return { holder: exp, key: "default", fn: d };
    if (d && typeof d === "object" && typeof d.type === "function") return { holder: d, key: "type", fn: d.type };
    return null;
  }

  function scan(patch) {
    const found = [];
    let patched = 0;
    const mods = metro.modules ?? globalThis.modules ?? {};
    for (const id in mods) {
      try {
        const exp = mods[id]?.publicModule?.exports;
        if (!exp || typeof exp !== "object") continue;
        const t = patchTarget(exp);
        if (!t) continue;
        const name = t.fn.displayName || t.fn.name || "";
        const isBio = t.key === "default" && STRICT.test(name);
        const isAtt = !isBio && ATT.test(name);
        const isAct = !isBio && !isAtt && ACT.test(name);
        if (!isBio && !isAtt && !isAct && !LOOSE.test(name)) continue;
        found.push(id + ":" + name);
        if (patch && (isBio || isAtt || isAct) && !done.has(exp)) {
          done.add(exp);
          unpatches.push(
            isBio
              ? patcher.after(t.key, t.holder, (args, ret) => addButton(args[0], ret))
              : isAct
              ? patcher.after(t.key, t.holder, (args, ret) => addActivityButtons(args[0], ret, name))
              : patcher.after(t.key, t.holder, (args, ret) => addAttachmentButtons(args[0], ret, name))
          );
          patched++;
        }
      } catch (e) {}
    }
    return { found, patched };
  }

  // ===== أزرار بجانب المرفقات (Download للفويس / Copy للملفات النصية) =====
  const AUDIO_URL = /^https?:\/\/\S+\.(ogg|oga|opus|mp3|m4a|wav|flac)(\?\S*)?$/i;

  function findAttachments(props) {
    const out = [];
    const seen = new Set();
    const walk = (v, d) => {
      if (!v || typeof v !== "object" || v.$$typeof || d > 3 || seen.has(v) || out.length >= 4) return;
      seen.add(v);
      const url = v.url ?? v.proxy_url ?? v.proxyURL;
      if (typeof v.filename === "string" && typeof url === "string") {
        out.push({
          filename: v.filename, url, size: v.size,
          content_type: String(v.content_type ?? v.contentType ?? ""),
          waveform: v.waveform || v.duration_secs || v.durationSecs || null,
        });
        return;
      }
      for (const k of Object.keys(v)) {
        let c;
        try { c = v[k]; } catch (e) { continue; }
        if (typeof c === "string" && AUDIO_URL.test(c) && !out.some((o) => o.url === c)) {
          out.push({ filename: c.split("?")[0].split("/").pop(), url: c, content_type: "audio", waveform: null });
        } else {
          walk(c, d + 1);
        }
      }
    };
    walk(props, 0);
    return out;
  }

  function addAttachmentButtons(props, ret, name) {
    try {
      if (!ret || !props || !enabled("attachButtons")) return ret;
      const buttons = [];
      for (const a of findAttachments(props)) {
        if (claimed.has(a.url) && claimed.get(a.url) !== name) continue;
        if (isAudio(a)) buttons.push(btn("Download", () => downloadAudio(a)));
        else if (isText(a)) buttons.push(btn("Copy contents", () => copyUrlText(a)));
        else continue;
        claimed.set(a.url, name);
      }
      if (!buttons.length) return ret;
      return React.createElement(
        View,
        { style: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" } },
        ret, ...buttons
      );
    } catch (e) {
      return ret;
    }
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
    const emojiRe = /<a?:\w+:\d+>|[\u{1F1E6}-\u{1F1FF}]{2}|[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\uFE0F?[\u{1F3FB}-\u{1F3FF}]?(\u200D[\u{1F300}-\u{1FAFF}\u2600-\u27BF]\uFE0F?[\u{1F3FB}-\u{1F3FF}]?)*/gu;
    for (const m of list) {
      let text = String(m.content ?? "").replace(/https?:\/\/\S+/g, " ");
      for (const e of text.match(emojiRe) ?? []) add(emojis, e.replace(/<a?(:\w+:)\d+>/, "$1"));
      text = text.replace(emojiRe, " ").replace(/<[@#][!&]?\d+>/g, " ");
      for (const w of text.toLowerCase().split(/[^0-9a-z_\u0621-\u065F\u0671-\u06D3]+/)) {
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

  function downloadAudio(a) {
    Linking.openURL(a.url)
      .then(() => toast("فُتح الملف الصوتي، اختر التنزيل من المتصفح إن لزم"))
      .catch(() => { copy(a.url); toast("تعذر الفتح، نُسخ الرابط"); });
  }

  function voiceDownload(message) {
    const f = getFiles(message).find(isAudio);
    if (!f) return toast("لا توجد رسالة صوتية في هذه الرسالة");
    const url = furl(f);
    if (!url) return toast("رابط الملف غير موجود");
    downloadAudio({ url, filename: f.filename });
  }

  // ===== نسخ محتوى الملف =====
  const TEXT_EXT = /\.(txt|md|json|jsx?|tsx?|py|java|kt|c|cpp|h|cs|go|rs|rb|php|html|css|xml|ya?ml|toml|ini|cfg|conf|log|csv|tsv|sql|sh|bat|lua)$/i;
  const isText = (f) =>
    ctype(f).startsWith("text") || /json|xml|javascript|yaml|csv/.test(ctype(f)) ||
    TEXT_EXT.test(f.filename ?? "");

  async function copyUrlText(f) {
    if (typeof f.size === "number" && f.size > 1048576) return toast("الملف أكبر من 1MB");
    try {
      const text = await (await fetch(furl(f) ?? f.url)).text();
      if (!text) return toast("الملف فارغ");
      copy(text);
      toast("نُسخ " + text.length + " حرفاً");
    } catch (e) {
      toast("تعذر جلب الملف");
    }
  }

  function copyFileContents(message) {
    const files = getFiles(message);
    const f = files.find(isText);
    if (!f) return toast(files.length ? "هذا الملف ليس نصياً" : "لا يوجد ملف في هذه الرسالة");
    return copyUrlText(f);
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
    allDMs().forEach(push);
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
      .replace(/\u00D7/g, "*").replace(/\u00F7/g, "/")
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

  // ===== المحادثات الخاصة: مجلدات + إخفاء =====
  const DEFAULT_FOLDERS = ["أصدقاء", "عمل", "عائلة", "أخرى"];
  const folderNames = () => [...DEFAULT_FOLDERS, ...(storage.folderNames ?? [])];

  function setFolder(channelId, name) {
    const f = { ...storage.folders };
    if (name) f[channelId] = name;
    else delete f[channelId];
    storage.folders = f;
  }

  function shapeDMs(ret) {
    if (bypass || !Array.isArray(ret)) return ret;
    let out = ret;
    const hidden = storage.hidden ?? {};
    if (enabled("hideChat") && Object.keys(hidden).length) {
      out = out.filter((x) => !hidden[idOf(x)]);
    }
    if (enabled("folders")) {
      const f = storage.folders ?? {};
      if (storage.dmFilter) {
        out = out.filter((x) => f[idOf(x)] === storage.dmFilter);
      } else if (storage.groupDMs) {
        const order = folderNames();
        const rank = (x) => {
          const i = order.indexOf(f[idOf(x)]);
          return i < 0 ? order.length : i;
        };
        out = out.map((x, i) => [x, i])
          .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
          .map((p) => p[0]);
      }
    }
    return out;
  }

  function dmFeature() {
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
        extraStops.push(patcher.after(fn, store, (args, ret) => shapeDMs(ret)));
        ok = true;
      }
    }
    return ok;
  }

  function allDMs() {
    return raw(() => {
      const a = findByStoreName("PrivateChannelSortStore")?.getPrivateChannelIds?.();
      if (Array.isArray(a)) return a.map(idOf);
      return (findByStoreName("ChannelStore")?.getSortedPrivateChannels?.() ?? []).map(idOf);
    });
  }

  function setHidden(id, v, api) {
    const h = { ...storage.hidden };
    if (v) h[id] = true;
    else delete h[id];
    storage.hidden = h;
    emitDMs();
    toast(v ? "أُخفيت من القائمة" : "أُعيد إظهارها");
    api.refresh();
  }

  // ===== السيرفرات: تصنيف + ترتيب =====
  const GUILD_CATS = ["ألعاب", "مجتمع", "عمل", "أخرى"];
  const catNames = () => [...GUILD_CATS, ...(storage.guildCatNames ?? [])];
  const catId = (name) =>
    900000000 + Array.from(name).reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 1000000, 7);
  const keyOf = (f) =>
    f.__cat ? "cat:" + f.__cat : f.folderId != null ? "folder:" + f.folderId : f.guildIds[0];
  const itemTitle = (f) =>
    f.__cat ?? f.folderName ?? (f.folderId != null ? "مجلد (" + f.guildIds.length + ")" : guildName(f.guildIds[0]));
  const guildConfigured = () =>
    enabled("servers") && (Object.keys(storage.guildCats ?? {}).length > 0 || (storage.guildOrder ?? []).length > 0);

  function shapeFolders(ret) {
    if (bypass || !Array.isArray(ret) || !guildConfigured()) return ret;
    const cats = storage.guildCats ?? {};
    const order = storage.guildOrder ?? [];
    const items = [];
    const byCat = new Map();
    for (const f of ret) {
      const ids = f.guildIds ?? [];
      const keep = ids.filter((id) => !cats[id]);
      ids.filter((id) => cats[id]).forEach((id) => {
        if (!byCat.has(cats[id])) byCat.set(cats[id], []);
        byCat.get(cats[id]).push(id);
      });
      if (keep.length === ids.length) items.push(f);
      else if (keep.length) items.push({ ...f, guildIds: keep });
    }
    for (const [name, ids] of byCat) {
      items.push({ folderId: catId(name), folderName: name, folderColor: 5793266, guildIds: ids, __cat: name });
    }
    if (!order.length) return items;
    const pos = (f) => {
      const i = order.indexOf(keyOf(f));
      return i < 0 ? 1e9 : i;
    };
    return items.map((f, i) => [f, i]).sort((a, b) => pos(a[0]) - pos(b[0]) || a[1] - b[1]).map((p) => p[0]);
  }

  function guildFeature() {
    const S = findByStoreName("SortedGuildStore");
    if (!S || typeof S.getGuildFolders !== "function") return false;
    extraStops.push(patcher.after("getGuildFolders", S, (args, ret) => shapeFolders(ret)));
    if (typeof S.getFlattenedGuildIds === "function") {
      extraStops.push(patcher.after("getFlattenedGuildIds", S, (args, ret) => {
        if (bypass || !guildConfigured()) return ret;
        const shaped = S.getGuildFolders();
        return Array.isArray(shaped) ? shaped.flatMap((f) => f.guildIds) : ret;
      }));
    }
    return true;
  }

  const topItems = () => {
    const a = findByStoreName("SortedGuildStore")?.getGuildFolders?.();
    return Array.isArray(a) ? a : [];
  };
  const allGuilds = () =>
    raw(() => findByStoreName("SortedGuildStore")?.getGuildFolders?.() ?? []).flatMap((f) => f.guildIds ?? []);

  function setGuildCat(id, cat, api) {
    const c = { ...storage.guildCats };
    if (cat) c[id] = cat;
    else delete c[id];
    storage.guildCats = c;
    emitGuilds();
    toast(cat ? guildName(id) + " ← " + cat : "أُزيل التصنيف");
    api.go("gcats");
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
    let t = TITLE[id];
    if (TOGGLES.has(id)) t += ": " + (flag(id) ? "On" : "Off");
    else if (id === "timeBetween") t = firstPick === null ? "Time Between: Start" : "Time Between: End";
    return unavailable(id) ? t + "  (غير متاحة)" : t;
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
    if (!message) return toast("افتح هذه الميزة من قائمة الضغط المطوّل على رسالة");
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
    }
  }

  function press(id, ctx, api) {
    if (id === "manager") return api.go("manager");
    if (id === "folders") return api.go("folders");
    if (id === "hideChat") return api.go("hidden");
    if (id === "servers") return api.go("servers");
    if (TOGGLES.has(id)) {
      if (unavailable(id)) return toast(TITLE[id] + " غير متاحة في هذا الإصدار");
      setFlag(id, !flag(id));
      if (id === "privacy") toast("الخصوصية " + (flag(id) ? "مفعّلة" : "متوقفة") + "، أعد فتح المحادثة");
      return api.refresh();
    }
    api.close();
    try {
      if (id === "readAll") readAll();
      else runAction(id, ctx);
    } catch (e) {
      console.log(e);
      toast("تعذر تنفيذ: " + TITLE[id]);
    }
  }

  function Item({ label, sub, onPress, onLongPress, dim }) {
    const color = dim ? "#80848E" : fg();
    return React.createElement(
      Pressable,
      { onPress, onLongPress, delayLongPress: 350, style: { paddingVertical: 13, paddingHorizontal: 22 } },
      React.createElement(Text, { style: { color, fontSize: 16 } }, label),
      sub ? React.createElement(Text, { style: { color: "#80848E", fontSize: 12, marginTop: 2 } }, sub) : null
    );
  }

  function NameInput({ placeholder, onAdd }) {
    const [text, setText] = React.useState("");
    return React.createElement(
      View,
      { style: { flexDirection: "row", alignItems: "center", paddingHorizontal: 22, paddingVertical: 8 } },
      React.createElement(ReactNative.TextInput, {
        value: text,
        onChangeText: setText,
        placeholder,
        placeholderTextColor: "#80848E",
        style: { flex: 1, color: fg(), borderBottomWidth: 1, borderColor: "#80848E", paddingVertical: 6, marginRight: 12 },
      }),
      btn("إضافة", () => {
        const n = text.trim();
        if (!n) return;
        onAdd(Array.from(n).slice(0, 20).join(""));
        setText("");
      })
    );
  }

  function renderView(view, ctx, api, item) {
    const root = ctx.home ?? "menu";
    const channelId = ctx.channelId;
    const back = (to) => item("back", "← رجوع", () => api.go(to));
    const hint = (key, t) => item("hint:" + key, t, () => {}, { dim: true });
    const go = (key, label, to, extra) => item(key, label, () => api.go(to), extra);
    const dmName = (id) => chanName(chanOf(id));
    const folders = () => storage.folders ?? {};
    const refreshDMs = () => { emitDMs(); api.refresh(); };
    const addNamed = (label, onAdd) => {
      if (ctx.home === "home") {
        return React.createElement(NameInput, {
          key: "ni:" + label, placeholder: label,
          onAdd: (n) => { onAdd(n); api.refresh(); },
        });
      }
      return item("ni:" + label, label + " (اكتب الاسم في مربع الرسائل ثم اضغط)", () => {
        const n = Array.from(draftOf(channelId)).slice(0, 20).join("");
        if (!n) return toast("اكتب الاسم في مربع الرسائل أولاً");
        onAdd(n);
        api.refresh();
      });
    };
    const folderChoices = (id, backTo) => [
      ...folderNames().map((n) => item("a:" + n, (folders()[id] === n ? "✓  " : "") + n, () => {
        setFolder(id, n);
        toast("أُضيفت إلى: " + n);
        refreshDMs();
        if (backTo) api.go(backTo);
      })),
      folders()[id] && item("rm", "بدون مجلد", () => {
        setFolder(id, null);
        refreshDMs();
        if (backTo) api.go(backTo);
      }),
    ];

    if (view === "home") {
      return [
        go("m", "Feature Manager", "manager"),
        go("f", "Chat Folders (تنسيق المحادثات الخاصة)", "folders"),
        go("h", "Hide Chat (المحادثات المخفية)", "hidden"),
        go("s", "Server Organizer (تصنيف وترتيب السيرفرات)", "servers"),
        item("tab", "افتح Messages Tab", openMessagesTab),
      ];
    }

    if (view === "menu") {
      const marker = storage.markers?.[channelId];
      return IDS
        .filter((id) => id === "manager" ||
          (enabled(id) && !BACKGROUND.has(id) && (id !== "goMarker" || marker)))
        .map((id) => item(id, rowLabel(id), () => press(id, ctx, api), {
          dim: unavailable(id),
          onLongPress: () => manage(id, api),
        }));
    }

    if (view === "manager") {
      return [
        back(root),
        hint("m", "اضغط لتبديل الميزة (✓ مفعّلة / ✗ مخفية)، أو اضغط مطولاً لاختيار On / Off"),
        ...IDS.filter((id) => id !== "manager").map((id) =>
          item(id, (enabled(id) ? "✓  " : "✗  ") + TITLE[id] + (unavailable(id) ? "  (غير متاحة)" : ""),
            () => { setEnabled(id, !enabled(id)); refreshDMs(); emitGuilds(); },
            { dim: !enabled(id), onLongPress: () => manage(id, api) })),
      ];
    }

    if (view === "folders") {
      const count = (n) => Object.values(folders()).filter((v) => v === n).length;
      return [
        back(root),
        storage.dmFilter && item("clear", "◉ الفلتر الحالي: " + storage.dmFilter + " — اضغط لعرض الكل", () => {
          storage.dmFilter = null;
          toast("تُعرض كل المحادثات");
          refreshDMs();
        }),
        isDM(chanOf(channelId)) && go("assign", "إضافة هذه المحادثة إلى مجلد…", "assign"),
        ...folderNames().map((n) => go("f:" + n, n + "  (" + count(n) + ")", "folder:" + n)),
        go("dms", "كل المحادثات الخاصة…", "dms"),
        item("group", "ترتيب القائمة حسب المجلدات: " + (storage.groupDMs ? "On" : "Off"), () => {
          storage.groupDMs = !storage.groupDMs;
          refreshDMs();
        }),
        addNamed("مجلد جديد", (n) => {
          storage.folderNames = [...new Set([...(storage.folderNames ?? []), n])];
        }),
        avail.folders === false && hint("na", "تعديل قائمة الرسائل غير متاح في هذا الإصدار"),
      ].filter(Boolean);
    }

    if (view === "assign") return [back("folders"), ...folderChoices(channelId, "folders")].filter(Boolean);

    if (view.startsWith("folder:")) {
      const name = view.slice(7);
      const ids = Object.keys(folders()).filter((id) => folders()[id] === name);
      return [
        back("folders"),
        item("filter",
          storage.dmFilter === name ? "◉ يُعرض فقط هذا المجلد — اضغط لعرض الكل" : "عرض هذا المجلد فقط في قائمة الرسائل",
          () => {
            storage.dmFilter = storage.dmFilter === name ? null : name;
            toast(storage.dmFilter ? "تُعرض محادثات «" + name + "» فقط" : "تُعرض كل المحادثات");
            refreshDMs();
          }),
        ...(ids.length
          ? ids.map((id) => item("c:" + id, dmName(id), () => { api.close(); openChannel(id); }, {
              sub: "اضغط مطولاً للإزالة من المجلد",
              onLongPress: () => ReactNative.Alert.alert(dmName(id), "إزالة من «" + name + "»؟", [
                { text: "إزالة", onPress: () => { setFolder(id, null); refreshDMs(); } },
                { text: "إلغاء", style: "cancel" },
              ]),
            }))
          : [hint("empty", "المجلد فارغ")]),
      ];
    }

    if (view === "dms") {
      const ids = allDMs().filter((id) => isDM(chanOf(id)));
      const hidden = storage.hidden ?? {};
      return [
        back("folders"),
        ...ids.map((id) => go("d:" + id,
          dmName(id) + (folders()[id] ? "  ·  " + folders()[id] : "") + (hidden[id] ? "  (مخفية)" : ""),
          "dm:" + id)),
        !ids.length && hint("none", "لا توجد محادثات خاصة محمّلة بعد"),
      ].filter(Boolean);
    }

    if (view.startsWith("dm:")) {
      const id = view.slice(3);
      const hid = !!(storage.hidden ?? {})[id];
      return [
        back("dms"),
        hint("t", dmName(id)),
        ...folderChoices(id, null),
        item("hide", hid ? "إظهار في القائمة" : "إخفاء من القائمة", () => setHidden(id, !hid, api)),
      ].filter(Boolean);
    }

    if (view === "hidden") {
      const ids = Object.keys(storage.hidden ?? {});
      return [
        back(root),
        isDM(chanOf(channelId)) && item("hide", "إخفاء هذه المحادثة من القائمة", () => setHidden(channelId, true, api)),
        ...ids.map((id) => item("h:" + id, "إظهار: " + dmName(id), () => setHidden(id, false, api))),
        !ids.length && hint("none", "لا توجد محادثات مخفية"),
        avail.hideChat === false && hint("na", "تعديل قائمة الرسائل غير متاح في هذا الإصدار"),
      ].filter(Boolean);
    }

    if (view === "servers") {
      return [
        back(root),
        avail.servers === false && hint("na", "تعديل قائمة السيرفرات غير متاح في هذا الإصدار"),
        go("gc", "تصنيف السيرفرات في مجلدات", "gcats"),
        go("go", "ترتيب قائمة السيرفرات", "gorder"),
        addNamed("تصنيف جديد", (n) => {
          storage.guildCatNames = [...new Set([...(storage.guildCatNames ?? []), n])];
        }),
        item("reset", "إعادة ضبط السيرفرات", () => {
          storage.guildCats = {};
          storage.guildOrder = [];
          emitGuilds();
          toast("أُعيد الضبط");
          api.refresh();
        }),
      ].filter(Boolean);
    }

    if (view === "gcats") {
      const cats = storage.guildCats ?? {};
      const ids = allGuilds();
      return [
        back("servers"),
        ...ids.map((id) => go("g:" + id, guildName(id) + "  ·  " + (cats[id] ?? "—"), "gcat:" + id)),
        !ids.length && hint("none", "لا توجد سيرفرات محمّلة"),
      ].filter(Boolean);
    }

    if (view.startsWith("gcat:")) {
      const id = view.slice(5);
      const cur = (storage.guildCats ?? {})[id];
      return [
        back("gcats"),
        hint("t", guildName(id)),
        ...catNames().map((n) => item("c:" + n, (cur === n ? "✓  " : "") + n, () => setGuildCat(id, n, api))),
        cur && item("none", "بدون تصنيف", () => setGuildCat(id, null, api)),
      ].filter(Boolean);
    }

    if (view === "gorder") {
      const items = topItems();
      return [
        back("servers"),
        ...items.map((f, i) => go("o:" + keyOf(f), (i + 1) + ".  " + itemTitle(f), "gmove:" + keyOf(f))),
        !items.length && hint("none", "لا توجد سيرفرات محمّلة"),
      ].filter(Boolean);
    }

    if (view.startsWith("gmove:")) {
      const key = view.slice(6);
      const keys = topItems().map(keyOf);
      const i = keys.indexOf(key);
      const move = (to) => {
        const rest = keys.filter((k) => k !== key);
        rest.splice(Math.max(0, Math.min(to, rest.length)), 0, key);
        storage.guildOrder = rest;
        emitGuilds();
        api.refresh();
      };
      return [
        back("gorder"),
        hint("t", (i + 1) + ".  " + (topItems()[i] ? itemTitle(topItems()[i]) : key)),
        item("up", "↑ للأعلى", () => move(i - 1)),
        item("down", "↓ للأسفل", () => move(i + 1)),
        item("top", "⇈ إلى البداية", () => move(0)),
        item("end", "⇊ إلى النهاية", () => move(keys.length)),
      ];
    }

    return [back(root)];
  }

  function iconEl() {
    try {
      const Row = rowComp();
      const I = Row?.Icon ?? findByProps("TableRowIcon")?.TableRowIcon;
      const src = ui.assets.getAssetIDByName("ic_arrow_up");
      return I && src ? React.createElement(I, { source: src }) : undefined;
    } catch (e) {
      return undefined;
    }
  }

  function ToolkitGroup({ message }) {
    const [, tick] = React.useReducer((x) => x + 1, 0);
    const [view, setView] = React.useState("closed");
    const Row = rowComp();
    const ctx = { message, channelId: channelOf(message) };
    const api = {
      refresh: tick,
      go: setView,
      close: () => { try { getSheets()?.hideActionSheet(); } catch (e) {} },
    };
    const mk = (key, label, onPress, extra) =>
      React.createElement(Row, {
        key, label, onPress,
        subLabel: extra?.sub,
        onLongPress: extra?.onLongPress,
      });
    const opened = view !== "closed";
    const head = React.createElement(Row, {
      key: "toolkit-header",
      label: "Toolkit Menu" + (opened ? "  ▾" : ""),
      icon: iconEl(),
      onPress: () => setView(opened ? "closed" : "menu"),
    });
    const rows = opened ? renderView(view, ctx, api, mk) : [];
    return React.createElement(Row.Group, null, head, ...rows);
  }

  function Panel() {
    const [, tick] = React.useReducer((x) => x + 1, 0);
    const [view, setView] = React.useState("home");
    const api = { refresh: tick, go: setView, close() {} };
    const item = (key, label, onPress, extra) =>
      React.createElement(Item, { key, label, onPress, ...extra });
    return React.createElement(
      View, null,
      ...renderView(view, { home: "home", channelId: null, message: null }, api, item)
    );
  }

  // ===== Messages Tab: تبويب محادثاتك المنسوخة =====
  function TabSheet() {
    const [, tick] = React.useReducer((x) => x + 1, 0);
    const [adding, setAdding] = React.useState(false);
    const saved = storage.tabChats ?? [];
    const ids = adding
      ? allDMs().filter((id) => isDM(chanOf(id)) && !saved.includes(id))
      : saved;
    const close = () => { try { getSheets()?.hideActionSheet(); } catch (e) {} };

    const rows = ids.map((id) =>
      React.createElement(Item, {
        key: id,
        label: chanName(chanOf(id)),
        sub: adding ? "اضغط للنسخ إلى التبويب" : "اضغط مطولاً للحذف من التبويب",
        onPress: () => {
          if (adding) {
            storage.tabChats = [...saved, id];
            toast("نُسخت إلى التبويب");
            tick();
          } else {
            close();
            openChannel(id);
          }
        },
        onLongPress: adding ? undefined : () =>
          ReactNative.Alert.alert(chanName(chanOf(id)), "حذف من التبويب؟", [
            { text: "حذف", onPress: () => { storage.tabChats = saved.filter((x) => x !== id); tick(); } },
            { text: "إلغاء", style: "cancel" },
          ]),
      })
    );

    return React.createElement(
      View,
      { style: { backgroundColor: isDark() ? "#1E1F22" : "#FFFFFF", paddingTop: 12, paddingBottom: 30, maxHeight: "80%" } },
      React.createElement(Text, {
        style: { color: fg(), fontSize: 20, fontWeight: "700", paddingHorizontal: 22, paddingBottom: 6 },
      }, adding ? "اختر محادثة للنسخ" : "Messages Tab"),
      React.createElement(
        ReactNative.ScrollView, null,
        ...rows,
        !rows.length && React.createElement(Text, {
          style: { color: "#80848E", padding: 22 },
        }, adding ? "لا توجد محادثات أخرى" : "التبويب فارغ، اضغط «+» لنسخ محادثات إليه")
      ),
      React.createElement(Item, {
        label: adding ? "← رجوع" : "+  نسخ محادثة إلى التبويب",
        onPress: () => setAdding(!adding),
      })
    );
  }

  function openMessagesTab() {
    try {
      getSheets().openLazy(Promise.resolve({ default: TabSheet }), "MessagesTab", {});
    } catch (e) {
      console.log(e);
      toast("تعذر فتح التبويب");
    }
  }

  let headerDiag = null;

  function headerFeature() {
    if (typeof React.createElement !== "function") return false;
    let busy = false;
    const isMsgs = (c) => c === "Messages" || (Array.isArray(c) && c.length === 1 && c[0] === "Messages");

    const make = (isJsx) => (args) => {
      try {
        if (busy) return;
        const type = args[0];
        const props = args[1];
        if (!props || props.__tab || !isMsgs(props.children)) return;
        if (typeof type === "string" || type === Pressable || type === View) return;
        const flat = ReactNative.StyleSheet.flatten(props.style) ?? {};
        const variant = String(props.variant ?? "");
        if (headerDiag) {
          headerDiag.push({
            via: isJsx ? "jsx" : "createElement",
            type: type.displayName || type.name || String(type),
            keys: Object.keys(props).join(","),
            fontSize: flat.fontSize, variant,
          });
        }
        if (!enabled("messagesTab")) return;
        const big = (flat.fontSize ?? 0) >= 18 || /heading|display/i.test(variant);
        if (!big) return;
        busy = true;
        try {
          const inner = React.createElement(type, { ...props, __tab: true });
          args[0] = Pressable;
          args[1] = { onPress: openMessagesTab, hitSlop: 10, children: inner };
          if (!isJsx) args.length = 2;
        } finally {
          busy = false;
        }
      } catch (e) {}
    };

    extraStops.push(patcher.before("createElement", React, make(false)));
    const runtime = findByProps("jsx", "jsxs");
    if (runtime) {
      for (const fn of ["jsx", "jsxs", "jsxDEV"]) {
        if (typeof runtime[fn] === "function") extraStops.push(patcher.before(fn, runtime, make(true)));
      }
    }
    return true;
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
      if (!Row?.Group || !ret) return ret;
      const group = React.createElement(ToolkitGroup, { key: "toolkit-group", message });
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
      [["hideChat", "folders"], dmFeature],
      [["servers"], guildFeature],
      [["copyNote"], profileMenuFeature],
      [["messagesTab"], headerFeature],
      [[], menuFeature],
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
        if (r.patched) {
          toast("Toolkit: patched " + r.patched);
          avail.attachButtons = true;
          avail.statusButtons = true;
        }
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
                React.createElement(
          Pressable,
          {
            style: { backgroundColor: "#F0B232", padding: 14, borderRadius: 8, marginTop: 16 },
            onPress: () => { headerDiag = []; toast("بدأ التشخيص، انتقل لتبويب آخر ثم ارجع لصفحة Messages"); },
          },
          React.createElement(Text, { style: { color: "#000", fontWeight: "600", textAlign: "center" } },
            "Header diagnostics: ابدأ")
        ),
        React.createElement(
          Pressable,
          {
            style: { backgroundColor: "#F0B232", padding: 14, borderRadius: 8, marginTop: 8 },
            onPress: () => {
              const r = JSON.stringify(headerDiag ?? "لم يبدأ");
              try { copy(r); } catch (e) {}
              toast("نُسخ: " + r.slice(0, 80));
            },
          },
          React.createElement(Text, { style: { color: "#000", fontWeight: "600", textAlign: "center" } },
            "Header diagnostics: انسخ النتيجة")
        ),
        ReactNative.ScrollView,
        { style: { flex: 1 }, contentContainerStyle: { padding: 16, paddingBottom: 90 } },
        React.createElement(Panel),
        React.createElement(
          Pressable,
          {
            style: { backgroundColor: "#3BA55C", padding: 14, borderRadius: 8, marginTop: 16 },
            onPress: () => (menuDiag ? menuDiag() : toast("غير متاح")),
          },
          React.createElement(Text, { style: { color: "#fff", fontWeight: "600", textAlign: "center" } },
            "1) Menu diagnostics: ابدأ")
        ),
        React.createElement(
          Pressable,
          {
            style: { backgroundColor: "#3BA55C", padding: 14, borderRadius: 8, marginTop: 8 },
            onPress: () => (menuDiagResult ? menuDiagResult() : toast("غير متاح")),
          },
          React.createElement(Text, { style: { color: "#fff", fontWeight: "600", textAlign: "center" } },
            "2) Menu diagnostics: انسخ النتيجة")
        ),
        React.createElement(
          Pressable,
          {
            style: { backgroundColor: "#5865F2", padding: 14, borderRadius: 8, marginTop: 16 },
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
