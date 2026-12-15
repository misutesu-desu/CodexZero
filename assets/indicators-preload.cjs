;(() => {
  if (window.top !== window || location.protocol !== "app:" || location.hostname !== "-") return;
  const { ipcRenderer } = require("electron");
  const invoke = (action, value) => ipcRenderer.invoke("codexzero:indicators", action, value);
  const number = value => value.toLocaleString("tr-TR");
  const ratio = (part, total) => total ? "%" + (part * 100 / total).toLocaleString("tr-TR", { maximumFractionDigits: 1 }) : "—";
  const rowStyle = "display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0";
  const control = "color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 17%,transparent);border-radius:7px;padding:4px 8px;font:inherit;cursor:pointer";
  function element(tag, text, style, parent) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (style) node.style.cssText = style;
    parent?.append(node);
    return node;
  }
  function row(parent, title, value) {
    const line = element("div", "", rowStyle, parent);
    element("span", title, "", line);
    if (value != null) element("strong", value, "font-weight:500;font-variant-numeric:tabular-nums", line);
    return line;
  }
  function chart(parent, title, values) {
    const max = Math.max(1, ...values.map(item => item.used));
    element("div", title, "opacity:.7;margin:12px 0 6px", parent);
    const bars = element("div", "", "display:flex;gap:6px;align-items:end", parent);
    values.forEach((item, index) => {
      const column = element("div", "", "flex:1;text-align:center;min-width:0", bars);
      const offset = values.length - index - 1;
      const label = values.length === 7 ? new Date(Date.now() - offset * 86400000).toLocaleDateString("tr-TR", { weekday: "short" })
        : offset ? "-" + offset + " hf" : "Son 7g";
      column.title = label + " · " + number(item.used) + " token · " + number(item.saved) + " tasarruf";
      element("div", item.used.toLocaleString("tr-TR", { notation: "compact", maximumFractionDigits: 1 }), "font-size:10px", column);
      element("div", "", "background:currentColor;opacity:.45;border-radius:3px;height:" + Math.max(1, 42 * item.used / max) + "px", column);
      element("div", label, "font-size:11px;opacity:.7", column);
    });
  }
  let prefs, settings, button, dialog, current, busy = false, last = 0;
  async function change(key, value, source, status) {
    source.disabled = true;
    try {
      prefs = await invoke("save", { ...prefs, [key]: value });
      status.textContent = key === "visible" ? "Kaydedildi" : "Yeni açılan sohbetlerde uygulanır.";
      last = 0;
      mount();
    } catch {
      status.textContent = "Kaydedilemedi.";
      if (key === "options") source.checked = !source.checked;
      else if (key === "visible") source.checked = prefs.visible;
      else source.value = prefs[key] ?? "";
    } finally { source.disabled = false; }
  }
  function modes(parent, status) {
    const select = element("select", "", control, row(parent, "Tasarruf modu"));
    select.setAttribute("aria-label", "Tasarruf modu");
    for (const [value, label] of [["standard", "Standart"], ["focused", "Odaklı"]]) {
      element("option", label, "color:CanvasText;background:Canvas", select).value = value;
    }
    select.value = prefs.mode;
    select.onchange = () => change("mode", select.value, select, status);
  }
  function checkbox(parent, title, checked) {
    const box = element("input", "", "appearance:auto;cursor:pointer;width:16px;height:16px", row(parent, title));
    box.type = "checkbox";
    box.checked = !!checked;
    box.setAttribute("aria-label", title);
    return box;
  }
  function projectPanel(parent) {
    const choose = element("button", "Proje klasörü seç", control + ";width:100%;margin:10px 0", parent);
    const panel = element("div", "", "", parent);
    choose.onclick = async () => {
      choose.disabled = true;
      try {
        const project = await invoke("choose");
        if (!project) return;
        const { dir, settings: values, labels } = project;
        panel.replaceChildren();
        element("div", dir, "overflow-wrap:anywhere;opacity:.7", panel);
        const notes = element("textarea", "", control + ";width:100%;min-height:72px;cursor:text", panel);
        notes.maxLength = 4000;
        notes.placeholder = "Yerel proje notları";
        notes.value = values.notes;
        const memory = checkbox(panel, "Notları bu klasördeki standart sohbetlere ekle", values.memory);
        const delta = checkbox(panel, "Delta Reading · değişen satırları oku", values.delta);
        const backups = checkbox(panel, "Tur öncesi yedekle", values.backups);
        element("div", "Yalnızca Git’in izlediği dosyalar yedeklenir. Yedekler yerelde saklanır. Dışa aktarma ayrı klasör açar.", "opacity:.7;font-size:12px", panel);
        const save = element("button", "Projeyi kaydet", control + ";margin:8px 0", panel);
        const state = element("div", "", "font-size:12px", panel);
        save.onclick = async () => {
          save.disabled = true;
          try {
            await invoke("project", { dir, settings: { notes: notes.value, memory: memory.checked, delta: delta.checked, backups: backups.checked } });
            state.textContent = "Kaydedildi";
          } catch { state.textContent = "Kaydedilemedi"; }
          finally { save.disabled = false; }
        };
        if (labels.length) {
          const list = element("select", "", control, panel);
          list.setAttribute("aria-label", "Yedek");
          for (const name of labels) element("option", name.slice(0,19).replace("T"," ") + " UTC", "background:Canvas;color:CanvasText", list).value = name.slice(0,-5);
          const restore = element("button", "Dışa aktar", control, panel);
          restore.onclick = async () => {
            try { await invoke("export", { dir, label: list.value }); }
            catch { state.textContent = "Yedek açılamadı"; }
          };
        }
      } catch { panel.textContent = "Proje açılamadı"; }
      finally { choose.disabled = false; }
    };
  }
  function openSettings() {
    if (settings?.open) return;
    settings = element("dialog", "", "margin:auto;width:min(420px,94vw);max-height:85vh;overflow:auto;background:var(--color-token-bg-primary,Canvas);color:var(--color-token-text-primary,CanvasText);border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:16px;padding:18px;font-size:13px;box-shadow:0 12px 48px #0002", document.body);
    settings.id = "codexzero-settings";
    settings.setAttribute("aria-label", "CodexZero");
    element("strong", "CodexZero", "font-weight:600", settings);
    const toggle = element("input", "", "appearance:auto;width:17px;height:17px;cursor:pointer;accent-color:currentColor", row(settings, "Kullanım göstergesini göster"));
    toggle.type = "checkbox";
    toggle.checked = prefs.visible;
    toggle.setAttribute("aria-label", "Kullanım göstergesini göster");
    const compact = element("select", "", control, row(settings, "AutoCompact"));
    compact.setAttribute("aria-label", "AutoCompact");
    element("option", "Varsayılan", "color:CanvasText;background:Canvas", compact).value = "";
    for (let i = 1; i <= 100; i++) element("option", "%" + i, "color:CanvasText;background:Canvas", compact).value = i;
    compact.value = prefs.percent ?? "";
    element("div", "Seçilen bağlam doluluğunda tur sonunda özetler. Modelin kendi sınırı daha erken devreye girebilir.", "opacity:.65;font-size:12px", settings);
    const status = element("div", "", "opacity:.7;font-size:12px");
    status.role = "status";
    modes(settings, status);
    const options = element("details", "", "padding:8px 0", settings);
    element("summary", "Optimizasyonlar ve güncellemeler", "cursor:pointer", options);
    for (const [key, label] of [
      ["smartCache", "Akıllı önbellek"], ["lazy", "MCP araçlarını gerektiğinde yükle"],
      ["compact", "Özetlerde karar ve görevleri koru"], ["performance", "Arka plan yazmalarını azalt"],
      ["updates", "Güncellemeleri günlük denetle"]
    ]) {
      const box = checkbox(options, label, prefs.options?.[key] ?? (key === "updates"));
      box.onchange = async () => {
        for (const item of options.querySelectorAll("input")) item.disabled = true;
        await change("options", { ...prefs.options, [key]: box.checked }, box, status);
        for (const item of options.querySelectorAll("input")) item.disabled = false;
      };
    }
    element("div", "Önbellek ayarı tek başına istek göndermez. Özet talimatı destekleyen modellerde uygulanır. Güncellemeler elle kurulur.", "font-size:12px;opacity:.7", options);
    const versions = element("div", "", "font-size:12px;margin-top:6px", options);
    options.ontoggle = async () => {
      if (!options.open) return;
      try {
        const result = await invoke("versions");
        versions.textContent = result.disabled ? "Denetim kapalı" : [
          result.latest ? (result.latest === result.current ? "Çekirdek güncel" : "Mevcut " + result.current + " · Yayın " + result.latest) : "Sürüm alınamadı",
          result.desktop ? result.desktop.version + (result.desktop.compatible ? " · Menü ve mesaj alanı bulundu" : " · Arayüz kontrolü gerekli") : "Masaüstü denetlenemedi"
        ].join(" · ");
      } catch { versions.textContent = "Denetim başarısız"; }
    };
    projectPanel(settings);
    settings.append(status);
    toggle.onchange = () => change("visible", toggle.checked, toggle, status);
    compact.onchange = () => change("percent", compact.value ? Number(compact.value) : null, compact, status);
    const close = element("button", "Kapat", control + ";margin-top:10px;width:100%", settings);
    close.type = "button";
    close.onclick = () => settings.close();
    settings.onclose = event => event.currentTarget.remove();
    settings.showModal();
  }
  function mountSettings() {
    const nav = document.querySelector("[data-settings-nav-scroll-container]") ??
      document.querySelector("[data-settings-panel-slug]")?.closest("nav") ??
      document.querySelector("[data-settings-panel]");
    const existing = document.getElementById("codexzero-settings-button");
    if (existing && existing.parentElement !== nav) existing.remove();
    if (!nav || existing?.parentElement === nav) return;
    const entry = element("button", "CodexZero", control + ";display:block;width:100%;text-align:start;flex:none;padding:8px 12px;margin:4px 0;pointer-events:auto;-webkit-app-region:no-drag");
    entry.type = "button";
    entry.id = "codexzero-settings-button";
    entry.title = "CodexZero · Ctrl+Alt+Shift+Z";
    entry.setAttribute("aria-haspopup", "dialog");
    entry.onclick = openSettings;
    nav.prepend(entry);
  }
  function render(data) {
    const { chat, all, usd, partial } = data;
    const scope = current ? chat : all;
    const saved = scope ? ratio(scope.saved, scope.before) : "—";
    const cached = scope ? ratio(scope.cached, scope.input) : "—";
    const price = usd == null ? "—" : (partial ? "kısmi " : "") + "$" + usd.toFixed(4);
    const context = data.context ? number(data.context.used) + "/" + number(data.context.limit) : "";
    button.textContent = "Zero  ·  Çıktı tasarrufu " + saved + "  ·  Önbellek " + cached + (current ? "  ·  Tahmini " + price : "");
    const info = dialog.firstElementChild;
    if (context) button.textContent += " · ≈" + context;
    info.replaceChildren();
    element("strong", current ? "Bu sohbet" : "Tüm sohbetler", "font-size:14px", info);
    row(info, "Kullanım · token", scope ? number(scope.used) : "—");
    if (context) row(info, "Tahmini bağlam", context);
    if (data.recent?.length) {
      const section = element("details", "", "", info);
      section.open = dialog.dataset.profiler === "yes";
      element("summary", "Son işlemler · token", "cursor:pointer", section);
      section.ontoggle = () => { if (section.isConnected) dialog.dataset.profiler = section.open ? "yes" : "no"; };
      for (const item of data.recent) row(section, item.kind === "usage" ? "Tur toplamı" :
        item.kind === "exact_duplicate_result" ? "Tekrar" : "Araç çıktısı", number(item.used) + (item.saved ? " · −" + number(item.saved) : ""));
    }
    row(info, "Araç çıktısı tasarrufu", scope?.before ? number(scope.saved) + " token · " + saved : "—");
    row(info, "Önbellekten okunan girdi", cached);
    if (current) row(info, "Tahmini maliyet", price);
    if (data.remaining != null) row(info, "Tahmini önbellek süresi", Math.ceil(data.remaining / 60000) + " dk");
    if (typeof data.warm === "boolean") {
      const warm = element("input", "", "appearance:auto;cursor:pointer", row(info, "Bu sohbetin önbelleğini sıcak tut"));
      warm.type = "checkbox";
      warm.checked = data.warm;
      warm.setAttribute("aria-label", "Bu sohbetin önbelleğini sıcak tut");
      const note = element("div", "Son etkinlikten itibaren " + data.minutes + " dk boyunca gerekirse ek istek gönderir. Token harcar.", "opacity:.7;font-size:12px", info);
      warm.onchange = async () => {
        warm.disabled = true;
        try { warm.checked = await invoke("warm", { id: current, enabled: warm.checked }); }
        catch { warm.checked = data.warm; note.textContent = "Kaydedilemedi."; }
        finally { warm.disabled = false; }
      };
    }
    row(info, "Toplam tasarruf", number(all.saved) + " token");
    chart(info, "Tüm sohbetler · günlük token", data.daily);
    chart(info, "Tüm sohbetler · haftalık token", data.weekly);
    element("div", "Çıktı sıkıştırma · Kayıpsız kodlama · Komuta göre filtreleme · Tekrarları azaltma · Olay tabanlı bekleme", "opacity:.7;margin-top:12px", info);
  }
  async function refresh() {
    if (busy || !button?.isConnected || Date.now() - last < 5000) return;
    busy = true;
    last = Date.now();
    const target = button, id = current;
    try {
      const data = await invoke("stats", id);
      if (target === button && current === id) render(data);
    } catch {
      if (target === button) button.textContent = "Zero · Kullanım verileri alınamadı";
    } finally { busy = false; }
  }
  function mount() {
    mountSettings();
    const body = prefs.visible && document.querySelector("[data-composer-body]");
    const composerId = body && body.querySelector("[data-conversation-id]")?.dataset.conversationId;
    const id = (location.pathname + location.hash).match(/\/local\/([a-zA-Z0-9_-]+)/)?.[1] ??
      (composerId && /^[a-zA-Z0-9_-]{1,128}$/.test(composerId) ? composerId : null);
    if (!body || !button?.isConnected || current !== id) {
      button?.remove();
      dialog?.remove();
      if (!body) return;
      current = id;
      last = 0;
      button = element("button", "Zero · …", "display:block;max-width:100%;margin:3px auto;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:inherit;opacity:.72;font-size:11px;cursor:pointer;pointer-events:auto");
      button.type = "button";
      button.id = "codexzero-usage";
      body.after(button);
      dialog = element("dialog", "", "margin:auto;width:min(360px,94vw);max-height:85vh;overflow:auto;background:var(--color-token-bg-primary,Canvas);color:var(--color-token-text-primary,CanvasText);border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:16px;padding:18px;font-size:13px;box-shadow:0 12px 48px #0002", document.body);
      dialog.setAttribute("aria-label", "CodexZero");
      element("div", "", "", dialog);
      const status = element("div", "", "opacity:.7;font-size:12px");
      modes(dialog, status);
      dialog.append(status);
      const close = element("button", "Kapat", control + ";margin-top:10px;width:100%", dialog);
      close.onclick = () => dialog.close();
      button.onclick = () => dialog.showModal();
    }
    void refresh();
  }
  async function start() {
    try { prefs = await invoke("read"); }
    catch { setTimeout(start, 2000); return; }
    window.addEventListener("keydown", event => {
      if (event.code !== "KeyZ" || !event.ctrlKey || !event.shiftKey || !event.altKey || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      if (settings?.open) settings.close();
      else openSettings();
    }, true);
    mount();
    setInterval(() => { if (!document.hidden) mount(); }, 750);
  }
  if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", start, { once: true });
  else void start();
})();
