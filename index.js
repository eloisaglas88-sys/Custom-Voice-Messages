(function () {
  // Custom Voice Messages Plus — Revenge (Android)
  // JS عادي بدون build: يستخدم الكائن العام `vendetta` الذي يوفره Revenge.

  const { findByProps, findByStoreName } = vendetta.metro;
  const { React, ReactNative: RN } = vendetta.metro.common;
  const { Forms } = vendetta.ui.components;
  const { showToast } = vendetta.ui.toasts;
  const { useProxy } = vendetta.storage;
  const storage = vendetta.plugin.storage;
  const { ScrollView, View } = RN;
  const h = React.createElement;

  const VOICE_FLAG = 1 << 13; // IS_VOICE_MESSAGE

  const toast = (msg) => showToast(msg);

  // ---------------- أدوات ثنائية ----------------
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const B64_LOOKUP = (() => {
    const t = new Uint8Array(128);
    for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
    return t;
  })();

  function base64ToBytes(b64) {
    b64 = b64.replace(/[^A-Za-z0-9+/]/g, "");
    const len = Math.floor((b64.length * 3) / 4);
    const out = new Uint8Array(len);
    let p = 0;
    for (let i = 0; i < b64.length; i += 4) {
      const a = B64_LOOKUP[b64.charCodeAt(i)];
      const b = B64_LOOKUP[b64.charCodeAt(i + 1)];
      const c = B64_LOOKUP[b64.charCodeAt(i + 2)];
      const d = B64_LOOKUP[b64.charCodeAt(i + 3)];
      if (p < len) out[p++] = (a << 2) | (b >> 4);
      if (p < len) out[p++] = ((b & 15) << 4) | (c >> 2);
      if (p < len) out[p++] = ((c & 3) << 6) | d;
    }
    return out;
  }

  function bytesToBase64(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
      const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
      out += B64[a >> 2] + B64[((a & 3) << 4) | ((b || 0) >> 4)];
      out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c || 0) >> 6)];
      out += c === undefined ? "=" : B64[c & 63];
    }
    return out;
  }

  const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
  const u32be = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

  function find(bytes, str, from = 0, to = bytes.length) {
    const n = str.length;
    outer: for (let i = from; i <= to - n; i++) {
      for (let j = 0; j < n; j++) if (bytes[i + j] !== str.charCodeAt(j)) continue outer;
      return i;
    }
    return -1;
  }

  function findLast(bytes, str) {
    const n = str.length;
    outer: for (let i = bytes.length - n; i >= 0; i--) {
      for (let j = 0; j < n; j++) if (bytes[i + j] !== str.charCodeAt(j)) continue outer;
      return i;
    }
    return -1;
  }

  function blobToBytes(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(r.error);
      r.onloadend = () => {
        const s = String(r.result || "");
        resolve(base64ToBytes(s.slice(s.indexOf(",") + 1)));
      };
      r.readAsDataURL(blob);
    });
  }

  // ---------------- حساب المدة ----------------
  function durationOgg(b) {
    let rate = 48000, preSkip = 0;
    const op = find(b, "OpusHead", 0, Math.min(b.length, 512));
    if (op >= 0) {
      preSkip = b[op + 10] | (b[op + 11] << 8);
    } else {
      const v = find(b, "vorbis", 0, Math.min(b.length, 512));
      if (v >= 0) rate = u32le(b, v + 11);
    }
    const last = findLast(b, "OggS");
    if (last < 0) return 0;
    const lo = u32le(b, last + 6), hi = u32le(b, last + 10);
    const granule = hi * 4294967296 + lo;
    return Math.max(0, (granule - preSkip) / rate);
  }

  function durationWav(b) {
    const fmt = find(b, "fmt ", 0, Math.min(b.length, 4096));
    const data = find(b, "data", 0, Math.min(b.length, 65536));
    if (fmt < 0 || data < 0) return 0;
    const byteRate = u32le(b, fmt + 16);
    let size = u32le(b, data + 4);
    if (!size || size > b.length) size = b.length - data - 8;
    return byteRate ? size / byteRate : 0;
  }

  function durationMp3(b) {
    let pos = 0;
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
      pos = 10 + (((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127));
    }
    while (pos < b.length - 4 && !(b[pos] === 0xff && (b[pos + 1] & 0xe0) === 0xe0)) pos++;
    if (pos >= b.length - 4) return 0;

    const verBits = (b[pos + 1] >> 3) & 3; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
    const brIdx = (b[pos + 2] >> 4) & 15;
    const srIdx = (b[pos + 2] >> 2) & 3;
    if (verBits === 1 || brIdx === 0 || brIdx === 15 || srIdx === 3) return 0;

    const v1 = verBits === 3;
    const bitrates = v1
      ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
      : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
    const rates = v1 ? [44100, 48000, 32000] : verBits === 2 ? [22050, 24000, 16000] : [11025, 12000, 8000];
    const bitrate = bitrates[brIdx] * 1000;
    const sampleRate = rates[srIdx];
    const spf = v1 ? 1152 : 576;

    const tag = Math.max(find(b, "Xing", pos, pos + 200), find(b, "Info", pos, pos + 200));
    if (tag >= 0 && (b[tag + 7] & 1)) {
      const frames = u32be(b, tag + 8);
      return (frames * spf) / sampleRate;
    }
    return ((b.length - pos) * 8) / bitrate;
  }

  function durationMp4(b) {
    const i = find(b, "mvhd");
    if (i < 0) return 0;
    const version = b[i + 4];
    if (version === 1) {
      const ts = u32be(b, i + 24);
      const dur = u32be(b, i + 28) * 4294967296 + u32be(b, i + 32);
      return ts ? dur / ts : 0;
    }
    const ts = u32be(b, i + 16);
    const dur = u32be(b, i + 20);
    return ts ? dur / ts : 0;
  }

  function getDuration(b) {
    try {
      let d = 0;
      if (find(b, "OggS", 0, 4) === 0) d = durationOgg(b);
      else if (find(b, "RIFF", 0, 4) === 0) d = durationWav(b);
      else if (find(b, "ftyp", 0, 16) >= 0) d = durationMp4(b);
      else d = durationMp3(b);
      return isFinite(d) && d > 0 ? d : 0;
    } catch (e) {
      return 0;
    }
  }

  // ---------------- موجة صوتية تقريبية ----------------
  // لا يوجد decoder داخل Revenge، لذا تُشتق الموجة من طاقة البايتات (شكل تقريبي).
  function makeWaveform(b) {
    const N = 100;
    const block = Math.max(1, Math.floor(b.length / N));
    const e = [];
    for (let i = 0; i < N; i++) {
      let s = 0, n = 0;
      const start = i * block;
      const step = Math.max(1, Math.floor(block / 256));
      for (let j = 0; j < block; j += step) {
        s += Math.abs((b[start + j] || 128) - 128);
        n++;
      }
      e.push(s / Math.max(1, n));
    }
    const sm = e.map((v, i) => (v + (e[i - 1] ?? v) + (e[i + 1] ?? v)) / 3);
    const max = Math.max(...sm, 0.0001);
    const bytes = new Uint8Array(N);
    for (let i = 0; i < N; i++) bytes[i] = Math.min(255, Math.round(255 * (0.25 + 0.75 * (sm[i] / max))));
    return bytesToBase64(bytes);
  }

  // ---------------- اختيار الملف ----------------
  function normalizePicked(r) {
    const f = Array.isArray(r) ? r[0] : r;
    if (!f || !f.uri) return null;
    let name = f.name;
    if (!name) {
      try { name = decodeURIComponent(String(f.uri).split("/").pop().split("?")[0]); } catch (e) { name = "audio"; }
    }
    return { uri: f.uri, name, type: f.type || "", size: f.size };
  }

  async function pickAudio() {
    const AUDIO = ["audio/*"];
    const dp = findByProps("pickSingle", "types") || findByProps("pickSingle") || findByProps("pick", "types");
    if (dp) {
      try {
        if (dp.pickSingle) return normalizePicked(await dp.pickSingle({ type: AUDIO }));
        return normalizePicked(await dp.pick({ type: AUDIO, allowMultiSelection: false }));
      } catch (e) {
        if (e && (e.code === "DOCUMENT_PICKER_CANCELED" || e.code === "OPERATION_CANCELED" || e.message?.includes?.("cancel"))) return null;
      }
    }
    const nm = RN.NativeModules && RN.NativeModules.RNDocumentPicker;
    if (nm && nm.pick) {
      try {
        return normalizePicked(await nm.pick({ type: AUDIO, allowMultiSelection: false, mode: "import" }));
      } catch (e) {
        if (e && String(e.code || e.message).toLowerCase().includes("cancel")) return null;
      }
    }
    throw new Error("NO_PICKER");
  }

  // ---------------- الإرسال ----------------
  async function sendAudio(file, name) {
    const SelectedChannelStore = findByStoreName("SelectedChannelStore");
    const RestAPI = findByProps("getAPIBaseURL", "get");
    const channelId = SelectedChannelStore.getChannelId();
    if (!channelId) throw new Error("لا توجد قناة محددة، افتح محادثة أولاً");

    const asVoice = !name.trim();
    const ext = (file.name.match(/\.[A-Za-z0-9]+$/) || [""])[0];
    const clean = name.trim();

    const filename = asVoice
      ? "voice-message.ogg"
      : clean.toLowerCase().endsWith(ext.toLowerCase()) ? clean : clean + ext;

    const blob = await (await fetch(file.uri)).blob();
    const size = blob.size || file.size || 0;
    const mime = asVoice ? "audio/ogg" : (file.type || blob.type || "audio/mpeg");

    // 1) طلب رابط الرفع
    const slot = await RestAPI.post({
      url: `/channels/${channelId}/attachments`,
      body: { files: [{ filename, file_size: size, id: "0" }] }
    });
    const att = slot.body.attachments[0];

    // 2) رفع الملف كما هو (بدون تغيير المحتوى)
    const put = await fetch(att.upload_url, {
      method: "PUT",
      headers: { "Content-Type": mime },
      body: blob
    });
    if (!put.ok) throw new Error("فشل رفع الملف (" + put.status + ")");

    // 3) إرسال الرسالة
    const attachment = { id: "0", filename, uploaded_filename: att.upload_filename };
    if (asVoice) {
      attachment.duration_secs = file.duration || 1;
      attachment.waveform = file.waveform || bytesToBase64(new Uint8Array(100).fill(128));
    }

    const body = { content: "", flags: asVoice ? VOICE_FLAG : 0, tts: false, attachments: [attachment] };
    try {
      body.nonce = String((BigInt(Date.now()) - 1420070400000n) << 22n);
    } catch (e) { /* nonce اختياري */ }

    await RestAPI.post({ url: `/channels/${channelId}/messages`, body });
  }

  // ---------------- الواجهة ----------------
  function fmtDur(s) {
    if (!s) return "غير معروفة";
    const m = Math.floor(s / 60), r = Math.floor(s % 60);
    return m + ":" + String(r).padStart(2, "0");
  }

  function Settings() {
    useProxy(storage);
    const [file, setFile] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const [manual, setManual] = React.useState("");
    const { FormSection, FormSwitchRow, FormInput, FormRow, FormText, FormDivider } = Forms;

    const analyze = async (picked) => {
      setBusy(true);
      try {
        const blob = await (await fetch(picked.uri)).blob();
        picked.size = blob.size || picked.size;
        if (picked.size && picked.size < 30 * 1024 * 1024) {
          const bytes = await blobToBytes(blob);
          picked.duration = getDuration(bytes);
          picked.waveform = makeWaveform(bytes);
        }
      } catch (e) {
        toast("تعذّر تحليل الملف");
      }
      setFile({ ...picked });
      setBusy(false);
    };

    const onSelect = async () => {
      try {
        const picked = await pickAudio();
        if (picked) await analyze(picked);
      } catch (e) {
        if (e && e.message === "NO_PICKER") toast("لم أجد أداة اختيار الملفات، استخدم حقل المسار اليدوي");
        else toast("فشل اختيار الملف");
      }
    };

    const onManual = async () => {
      const uri = manual.trim();
      if (!uri) return;
      const picked = normalizePicked({ uri });
      if (picked) await analyze(picked);
    };

    const onSend = async () => {
      if (!storage.enabled) return toast("الإضافة معطّلة (Enable)");
      if (!file) return toast("اختر ملفاً صوتياً أولاً");
      setBusy(true);
      try {
        await sendAudio(file, storage.name || "");
        toast("تم الإرسال");
      } catch (e) {
        toast("فشل الإرسال: " + (e && e.message ? e.message : e));
      }
      setBusy(false);
    };

    return h(ScrollView, { style: { flex: 1 } },
      h(FormSection, { title: "Custom Voice Messages Plus" },
        h(FormSwitchRow, {
          label: "Enable",
          value: !!storage.enabled,
          onValueChange: (v) => { storage.enabled = v; }
        }),
        h(FormDivider),
        h(FormInput, {
          title: "Name",
          placeholder: "اكتب اسم الملف (اختياري)",
          value: storage.name || "",
          onChange: (v) => { storage.name = v; }
        }),
        h(FormText, { style: { paddingHorizontal: 16, paddingBottom: 8 } },
          "فارغ = رسالة صوتية أصلية بدون اسم. مكتوب = يظهر الاسم فوق المشغّل."),
        h(FormDivider),
        h(FormRow, { label: file ? "Select Another Audio" : "Select Audio", onPress: busy ? undefined : onSelect }),
        h(FormRow, {
          label: "Selected Audio",
          subLabel: file ? file.name + "  •  " + fmtDur(file.duration) : "لم يتم اختيار ملف"
        }),
        h(FormInput, {
          title: "مسار الملف يدوياً (احتياطي)",
          placeholder: "file:///storage/emulated/0/Music/a.ogg",
          value: manual,
          onChange: setManual,
          onSubmitEditing: onManual
        }),
        h(FormRow, { label: "تحميل المسار اليدوي", onPress: busy ? undefined : onManual }),
        h(FormDivider),
        h(FormRow, { label: busy ? "جاري العمل..." : "Send Voice Message", onPress: busy ? undefined : onSend })
      ),
      h(View, { style: { height: 40 } })
    );
  }

  return {
    onLoad() {
      if (storage.enabled === undefined) storage.enabled = true;
      if (storage.name === undefined) storage.name = "";
    },
    onUnload() {},
    settings: Settings
  };
})()
