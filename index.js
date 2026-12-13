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
      const row = React.createElement(Row, {
        key: "firstmessage",
        label: "Firstmessage",
        icon: Row.Icon && icon ? React.createElement(Row.Icon, { source: icon }) : undefined,
        onPress: () => jump(message),
      });
      const group = Row.Group
        ? React.createElement(Row.Group, { key: "firstmessage-group" }, row)
        : row;
      const list = findInReactTree(
        ret,
        (n) => Array.isArray(n) && n.some((c) => c?.type?.name === "ActionSheetRowGroup")
      );
      if (!list) return React.createElement(View, null, ret, group);
      if (!list.some((c) => c?.key === "firstmessage-group" || c?.key === "firstmessage")) {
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

  let stopFirstMessage = null;

  return {
    onLoad() {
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
