/* CareDesk Facility Outreach – plain JS + Supabase (same master project as CareDesk Pro)
 * Flow: pick template → pick receivers → generate one personalized draft each → open each in Gmail.
 */
(() => {
  "use strict";

  // ---------------------------------------------------------------- setup
  const cfg = window.APP_CONFIG || {};
  const lsGet = (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const LS_URL = "caredesk_master_url", LS_KEY = "caredesk_master_key"; // same keys CareDesk Pro saves
  const real = (v) => v && !/YOUR-|xxxx|abcdefgh/i.test(v);
  const SB_URL = real(cfg.SUPABASE_URL) ? cfg.SUPABASE_URL : lsGet(LS_URL);
  const SB_KEY = real(cfg.SUPABASE_ANON_KEY) ? cfg.SUPABASE_ANON_KEY : lsGet(LS_KEY);
  const configured = real(SB_URL) && real(SB_KEY);

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const show = (el, on = true) => el.classList.toggle("hidden", !on);

  // "Back to Admin" links
  const adminUrl = cfg.ADMIN_URL || "../caredesk-pro.html";
  $$(".admin-link").forEach((a) => (a.href = adminUrl));

  if (!configured) {
    show($("#config-view"));
    $("#config-form").addEventListener("submit", (e) => {
      e.preventDefault();
      lsSet(LS_URL, $("#cfg-url").value.trim().replace(/\/+$/, ""));
      lsSet(LS_KEY, $("#cfg-key").value.trim());
      location.reload();
    });
    return;
  }

  const sb = window.supabase.createClient(SB_URL, SB_KEY);

  const CATEGORY_LABEL = {
    hospital: "Hospital",
    snf: "Skilled nursing",
    rehab: "Rehab",
    memory_care: "Memory care / AL",
    afh: "Adult family home",
  };
  const STATUS_LABEL = {
    not_contacted: "Not contacted",
    in_sequence: "In sequence",
    replied: "Replied",
    meeting: "Meeting",
    partner: "Partner",
    do_not_contact: "Do not contact",
  };
  const STAGE_LABEL = {
    1: "1 · Introduction",
    2: "2 · Value follow-up (day 4)",
    3: "3 · Meeting offer (day 10)",
    4: "4 · Final follow-up (day 21)",
    5: "5 · After a reply",
    6: "★ Quick pitch",
    7: "★ Website upgrade · they already have a site",
  };
  const SHORT = "Quick pitch"; // campaign tag for quick, highlighted outreach lists
  const isShort = (c) => (c.campaign || "") === SHORT;
  // Two lists: a company-domain email usually means the facility already has a website (upgrade pitch);
  // a free-mail address (Gmail, Yahoo…) usually means it doesn't (new website pitch).
  const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "hotmail.com", "outlook.com", "live.com",
    "msn.com", "aol.com", "icloud.com", "me.com", "mac.com", "comcast.net", "att.net", "sbcglobal.net", "verizon.net",
    "centurylink.net", "frontier.com", "q.com", "proton.me", "protonmail.com", "gmx.com", "mail.com"]);
  const emailDomain = (c) => ((c.email || "").split("@")[1] || "").trim().toLowerCase();
  const listOf = (c) => (emailDomain(c) && !FREE_MAIL.has(emailDomain(c)) ? "upgrade" : "new");
  const LIST_LABEL = { upgrade: "Website upgrade", new: "New website" };
  const listTag = (c) => el("span", { class: "tag list-" + listOf(c), title: listOf(c) === "upgrade" ? `Business email (${emailDomain(c)}) – probably has a website` : "Personal email – probably no website yet" },
    listOf(c) === "upgrade" ? `↻ Upgrade · ${emailDomain(c)}` : "✚ New website");
  // Greeting used when we don't know the person's name
  const TEAM_GREETING = {
    hospital: "Care Management Team",
    snf: "Admissions Team",
    rehab: "Admissions Team",
    memory_care: "Community Relations Team",
    afh: "Care Team",
  };
  const CLIENT_NOUN = {
    hospital: "patient",
    snf: "resident",
    rehab: "resident",
    memory_care: "family",
    afh: "client",
  };
  // One line per facility type about what a website/system would do for them
  const CATEGORY_LINE = {
    hospital:
      "For discharge and case-management teams, that usually means a clean post-acute partner directory and a referral intake form your staff can keep up to date without IT tickets.",
    snf: "For a skilled nursing facility, that usually means a clear admissions page, an online referral form that lands straight in your inbox, and a simple tracker for staff credentials and trainings.",
    rehab:
      "For a rehab team, that usually means a clear admissions page for discharge planners, an online referral form, and a simple way to share therapy outcomes with families.",
    memory_care: "For memory care, that usually means a warm, family-friendly website with tour booking and a waitlist form that comes straight to your inbox.",
    afh: "For an adult family home, that includes resident records, progress notes, vitals, medication and incident reports, and caregiver credential tracking — all in one system your caregivers can use on a phone.",
  };
  const AUTO_FIELDS = new Set([
    "first_name", "contact_name", "facility", "city", "county", "sender_name", "sender_title",
    "direct_line", "client_noun", "category_line", "signature", "previous_subject", "image_link",
    "portfolio_url", "portfolio_link", "whatsapp", "whatsapp_link", "whatsapp_url", "greeting", "day_part", "weekday",
  ]);
  const IMAGE_BUCKET = "outreach-images";
  const DEFAULT_IMAGE_CAPTION = "Here's a one-page overview of our services you can share with your team";

  const state = {
    contacts: [],
    templates: [],
    settings: {},
    lastSubjectByContact: {}, // contact_id → most recent subject sent
    selectedTemplateId: null,
    selectedIds: new Set(),
    drafts: [], // {contact, to, subject, body, opened}
    manualValues: {},
    editingTemplateId: null,
    editingContactId: null,
    images: [],
    imagesError: null,
    draftImage: null, // image attached to the current set of drafts
  };

  // ---------------------------------------------------------------- helpers
  function toast(msg, isError = false) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.toggle("error", isError);
    show(t);
    clearTimeout(toast._t);
    toast._t = setTimeout(() => show(t, false), 3500);
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled" || k === "value") node[k] = v;
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) +
      " " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function firstName(contact) {
    const n = (contact.contact_name || "").trim();
    if (n) return n.split(/\s+/)[0];
    return TEAM_GREETING[contact.category] || "there";
  }

  // The Gmail account emails open in: Settings value first, then config.js SENDER_EMAIL.
  function senderEmail() {
    return ((state.settings.gmail_account || "").trim() || (cfg.SENDER_EMAIL || "").trim()).toLowerCase();
  }

  const portfolioUrl = () => ((state.settings.portfolio_url || "").trim() || cfg.PORTFOLIO_URL || "").replace(/\/+$/, "");
  const whatsappNumber = () => (state.settings.direct_line || "").trim() || cfg.WHATSAPP || "+254 115 446 363";
  const whatsappLink = () => "https://wa.me/" + whatsappNumber().replace(/\D/g, "");
  // "Label (url)" — shown as-is in plain text, and as a clickable Label in the pasted (rich) email
  const portfolioLink = () => (portfolioUrl() ? `Portfolio (${portfolioUrl()})` : "");
  const whatsappLabelLink = () => `WhatsApp (${whatsappLink()})`;
  const LINK_LABELS = ["Portfolio", "WhatsApp"];

  function signature() {
    const s = state.settings;
    return [
      s.sender_name || "{sender_name}",
      s.sender_title || "{sender_title}",
      `${whatsappLabelLink()} · ${whatsappNumber()}`,
      senderEmail() || null,
      portfolioLink() || "Portfolio ({portfolio_url})",
      "",
      "If you'd prefer not to hear from me, just reply \"unsubscribe\" and I won't email again.",
    ].filter((l) => l !== null).join("\n");
  }

  function previousSubject(contact) {
    const prev = state.lastSubjectByContact[contact.id];
    if (prev) return prev.subject.replace(/^(re:\s*)+/i, "");
    // fall back to the intro template written for this contact's category
    const intros = state.templates.filter((t) => t.stage === 1 && (!t.list || t.list === listOf(contact)));
    const intro = intros.find((t) => t.categories.includes(contact.category)) || intros.find((t) => !t.categories.length);
    return intro ? fill(intro.subject, contact) : `A website for ${contact.facility}`;
  }

  // Time of day in Washington State (Pacific time), so greetings match the recipient's clock
  function waClock() {
    const now = new Date();
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(now));
    const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "long" }).format(now);
    const part = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
    return { hour, weekday, part, greeting: "Good " + part };
  }
  // "Sumner / Bonney Lake (+ King)" → "Sumner"
  const cleanCity = (c) => (c.city || c.county || "your area").split(/\s*[\/(]|\s+\+/)[0].trim() || "your area";

  function autoValues(contact) {
    const s = state.settings;
    const clock = waClock();
    return {
      greeting: clock.greeting,
      day_part: clock.part,
      weekday: clock.weekday,
      first_name: firstName(contact),
      contact_name: contact.contact_name || TEAM_GREETING[contact.category],
      facility: contact.facility.replace(/\s*\([^)]*\)\s*$/, ""), // drop notes like "(2 homes)"
      city: cleanCity(contact),
      county: contact.county ? `${contact.county} County` : "",
      sender_name: s.sender_name || "",
      sender_title: s.sender_title || "",
      direct_line: whatsappNumber(),
      whatsapp: whatsappNumber(),
      whatsapp_link: whatsappLabelLink(),
      whatsapp_url: whatsappLink(),
      portfolio_url: portfolioUrl(),
      portfolio_link: portfolioLink(),
      client_noun: CLIENT_NOUN[contact.category] || "client",
      category_line: CATEGORY_LINE[contact.category] || "",
      signature: signature(),
    };
  }

  // Replace {placeholders}. Unknown ones are left as {name} so the user sees what's missing.
  function fill(text, contact, extra = {}) {
    const values = { ...autoValues(contact), ...extra };
    return text.replace(/\{([a-z0-9_]+)\}/gi, (m, key) => {
      if (key === "previous_subject") return previousSubject(contact);
      const v = values[key];
      return v !== undefined && v !== "" ? v : m;
    });
  }

  function placeholdersIn(text) {
    return [...new Set([...text.matchAll(/\{([a-z0-9_]+)\}/gi)].map((m) => m[1]))];
  }

  function gmailUrl(to, subject, body) {
    const p = new URLSearchParams({ view: "cm", fs: "1", tf: "1", to, su: subject, body });
    // /mail/u/<email>/ makes Gmail open in that exact account even when several are signed in.
    const acct = senderEmail().replace(/[^a-z0-9@._+-]/g, "");
    if (!acct) return "https://mail.google.com/mail/?" + p.toString();
    p.set("authuser", acct);
    return `https://mail.google.com/mail/u/${acct}/?` + p.toString();
  }

  // ---------------------------------------------------------------- data
  async function loadAll() {
    const [c, t, s, l] = await Promise.all([
      sb.from("outreach_contacts").select("*").order("facility"),
      sb.from("outreach_templates").select("*").order("stage").order("sort_order"),
      sb.from("outreach_settings").select("*"),
      sb.from("outreach_email_log").select("contact_id, template_id, subject, opened_at, channel").order("opened_at", { ascending: true }),
    ]);
    for (const r of [c, t, s, l]) if (r.error) throw r.error;
    const im = await sb.from("outreach_images").select("*").order("created_at", { ascending: false });
    state.images = im.error ? [] : im.data;
    state.imagesError = im.error ? "Images aren't set up yet. Run outreach/sql/setup.sql in the Supabase SQL Editor, then reload." : null;
    // Only facilities with an email address are part of this outreach list
    state.contacts = c.data.filter((x) => (x.email || "").trim());
    state.hiddenNoEmail = c.data.length - state.contacts.length;
    state.templates = t.data.map((x) => ({ ...x, categories: x.categories || [] }));
    state.settings = Object.fromEntries(s.data.map((r) => [r.key, r.value]));
    state.lastSubjectByContact = {};
    // Email 2 replies to the intro thread: remember the last intro (stage 1) subject per contact,
    // falling back to the last subject of any kind.
    const stageOf = Object.fromEntries(state.templates.map((x) => [x.id, x.stage]));
    state.sentTpl = {};
    for (const row of l.data) {
      (state.sentTpl[row.contact_id] ||= new Set()).add(row.template_id);
      const isIntro = stageOf[row.template_id] === 1;
      const prev = state.lastSubjectByContact[row.contact_id];
      if (isIntro || !prev || !prev.intro) state.lastSubjectByContact[row.contact_id] = { subject: row.subject, intro: isIntro };
    }
  }

  async function refresh() {
    try {
      await loadAll();
      renderAll();
    } catch (e) {
      console.error(e);
      toast("Could not load data: " + (e.message || e), true);
    }
  }

  // ---------------------------------------------------------------- auth
  async function initAuth() {
    const { data } = await sb.auth.getSession();
    sb.auth.onAuthStateChange((_evt, session) => setSignedIn(!!session));
    setSignedIn(!!data.session);
  }

  function setSignedIn(on) {
    show($("#login-view"), !on);
    show($("#app-view"), on);
    if (on && !setSignedIn._loaded) {
      setSignedIn._loaded = true;
      refresh();
    }
    if (!on) setSignedIn._loaded = false;
  }

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#login-error").textContent = "";
    const { error } = await sb.auth.signInWithPassword({
      email: $("#login-email").value.trim(),
      password: $("#login-password").value,
    });
    if (error) $("#login-error").textContent = error.message;
  });
  $("#logout").addEventListener("click", () => sb.auth.signOut());

  // ---------------------------------------------------------------- tabs
  $("#tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (!b) return;
    $$("#tabs button").forEach((x) => x.classList.toggle("active", x === b));
    $$(".tab").forEach((t) => show(t, t.id === "tab-" + b.dataset.tab));
  });

  state.channel = localStorage.getItem("outreach_channel") === "whatsapp" ? "whatsapp" : "email";
  function setChannel(ch) {
    state.channel = ch;
    try { localStorage.setItem("outreach_channel", ch); } catch {}
    state.drafts = [];
    state.pickerTab = null;
    for (const id of [...state.selectedIds]) { const c = state.contacts.find((x) => x.id === id); if (!c || !sendable(c)) state.selectedIds.delete(id); }
    show($("#drafts-section"), false);
    renderChannel();
    renderTemplatePicker();
    renderRecipients();
  }
  function renderChannel() {
    $$(".chan-btn").forEach((b) => b.classList.toggle("active", b.dataset.channel === chan()));
    document.body.classList.toggle("mode-wa", isWA());
    $("#generate").textContent = isWA() ? "3. Prepare WhatsApp messages →" : "3. Prepare personalized emails →";
    $("#step4-hint").textContent = isWA()
      ? "Each button opens WhatsApp Web with the number and message filled in – check it and press Enter. Messages open one at a time in the same tab."
      : "Each button opens a Gmail tab with the recipient, subject and personalized email filled in – check it and press Send.";
    $("#recipients-note").textContent = isWA()
      ? "WhatsApp only works if that number has WhatsApp – most facility landlines don't. Cell numbers are used when we have them; you can edit any number before sending."
      : 'Only facilities with an email address are listed. Contacts marked "Do not contact" can\'t be selected.';
  }
  $$(".chan-btn").forEach((b) => b.addEventListener("click", () => setChannel(b.dataset.channel)));

  function renderAll() {
    renderChannel();
    renderTemplatePicker();
    renderCountyFilter();
    renderRecipients();
    renderContacts();
    renderTemplateEditorList();
    renderSettings();
    renderLog();
    renderImages();
    renderImagePicker();
  }

  // ================================================================ COMPOSE
  function selectedTemplate() {
    return state.templates.find((t) => t.id === state.selectedTemplateId) || null;
  }

  // Step 1: templates grouped by list (Website upgrade / New website / Both), then by facility type
  const TPL_TABS = [
    { key: "upgrade", label: "↻ Website upgrade", hint: "Facilities with a business email – they probably already have a website" },
    { key: "new", label: "✚ New website", hint: "Facilities with Gmail/Yahoo – they probably don't have a website yet" },
    { key: "both", label: "Both lists", hint: "Meeting offers and replies – work for everyone" },
  ];
  const tplList = (t) => t.list || "both";
  const CAT_ORDER = ["hospital", "snf", "rehab", "memory_care", "afh"];
  const tplCatLabel = (t) => (t.categories.length ? t.categories.map((c) => CATEGORY_LABEL[c]).join(", ") : "Any business / individual");
  const STEP_LABEL = { 1: "Introductions – first email", 2: "Follow-up (day 5)", 3: "Meeting offer (day 10)", 4: "Final follow-up (day 14)", 5: "After a reply" };

  function selectTemplate(t) {
    state.selectedTemplateId = t.id;
    // step 2 follows the template: same list, same facility type
    $("#r-campaign").value = t.list || "";
    $("#r-category").value = t.categories.length === 1 ? t.categories[0] : "";
    $("#r-match").checked = true;
    for (const id of [...state.selectedIds]) {
      const c = state.contacts.find((x) => x.id === id);
      if (!c || !templateFits(t, c)) state.selectedIds.delete(id);
    }
    // follow-up templates look for people who are due; introductions look for people never contacted
    $("#r-due").value = t.stage >= 2 && t.stage <= 4 ? "followup" : t.stage === 5 ? "replied" : "";
    renderTemplatePicker();
    renderRecipients();
    if (autoOn()) autoRun({ scroll: true });
    else $("#step2").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---- Auto mode: picking a template or changing a filter selects everyone shown and prepares the messages
  const autoOn = () => $("#auto-mode").checked;
  function autoRun({ scroll = false } = {}) {
    const t = selectedTemplate();
    if (!t) return;
    state.selectedIds = new Set(filteredRecipients().filter(sendable).map((c) => c.id));
    renderRecipients();
    if (!state.selectedIds.size) {
      state.drafts = [];
      show($("#drafts-section"), false);
      const skip = $("#r-skip-sent");
      if (skip.checked) { skip.checked = false; const any = filteredRecipients().some(sendable); skip.checked = true;
        if (any) return toast("Everyone matching these filters has already received this template. Untick \"Skip anyone who already got this template\" to send again.", true); }
      return toast("No one matches these filters" + ($("#r-county").value ? " in this county" : "") + ". Try clearing a filter.", true);
    }
    generateDrafts({ scroll });
  }

  function renderTemplatePicker() {
    const box = $("#template-list");
    box.replaceChildren();
    if (!state.templates.some((t) => tplChan(t) === chan()))
      return box.append(el("p", { class: "muted" }, isWA() ? "No WhatsApp templates yet. Run the latest outreach/sql/setup.sql in Supabase." : "No templates yet. Run outreach/sql/setup.sql or add one in Templates."));
    let sel = selectedTemplate();
    if (sel && tplChan(sel) !== chan()) { state.selectedTemplateId = null; sel = null; }
    if (!state.pickerTab) state.pickerTab = sel ? tplList(sel) : "upgrade";
    const tabs = el("div", { class: "tpl-tabs", role: "tablist" },
      ...TPL_TABS.map((tb) => el("button", {
        type: "button", role: "tab", class: "tpl-tab " + tb.key + (state.pickerTab === tb.key ? " active" : ""), title: tb.hint,
        onclick: () => { state.pickerTab = tb.key; renderTemplatePicker(); },
      }, tb.label, el("span", { class: "count" }, String(state.templates.filter((t) => tplChan(t) === chan() && tplList(t) === tb.key).length)))));
    box.append(tabs, el("p", { class: "muted small tpl-hint" }, TPL_TABS.find((x) => x.key === state.pickerTab).hint));
    const items = state.templates.filter((t) => tplChan(t) === chan() && tplList(t) === state.pickerTab)
      .sort((a, b) => a.stage - b.stage
        || (a.categories.length ? CAT_ORDER.indexOf(a.categories[0]) : 99) - (b.categories.length ? CAT_ORDER.indexOf(b.categories[0]) : 99)
        || a.sort_order - b.sort_order);
    let stage = null;
    for (const t of items) {
      if (t.stage !== stage) { stage = t.stage; box.append(el("div", { class: "stage-label" }, STEP_LABEL[stage] || STAGE_LABEL[stage] || `Stage ${stage}`)); }
      const fits = state.contacts.filter((c) => sendable(c) && templateFits(t, c)).length;
      box.append(el("button", {
        type: "button", class: "tpl " + tplList(t) + (t.id === state.selectedTemplateId ? " active" : ""),
        onclick: () => selectTemplate(t),
      },
        el("span", { class: "tpl-top" }, el("span", { class: "tpl-cat" }, tplCatLabel(t)), el("span", { class: "tpl-fit" }, `${fits} recipient${fits === 1 ? "" : "s"}`)),
        el("strong", {}, t.name.replace(/^.*?—\s*/, "")),
        el("span", { class: "muted small tpl-preview" }, (t.code ? t.code + " · " : "") + (tplChan(t) === "whatsapp" ? t.body.split("\n").filter(Boolean).slice(0, 2).join(" ").slice(0, 110) + "…" : "Subject: " + t.subject)),
      ));
    }
  }

  function renderCountyFilter() {
    const sel = $("#r-county");
    const current = sel.value;
    const counties = [...new Set(state.contacts.map((c) => c.county).filter(Boolean))].sort();
    sel.replaceChildren(el("option", { value: "" }, "All counties"), ...counties.map((c) => el("option", { value: c }, c)));
    sel.value = current;
  }

  function filteredRecipients() {
    const q = $("#r-search").value.trim().toLowerCase();
    const cat = $("#r-category").value;
    const county = $("#r-county").value;
    const status = $("#r-status").value;
    const campaign = $("#r-campaign").value;
    const t = selectedTemplate();
    const matchOnly = $("#r-match").checked && t;
    const skipSent = $("#r-skip-sent").checked && t;
    const due = $("#r-due").value;
    const DAY = 86400000;
    return state.contacts.filter((c) => {
      if (skipSent && state.sentTpl?.[c.id]?.has(t.id)) return false;
      if (due === "never" && c.last_contacted_at) return false;
      if (due === "replied" && c.status !== "replied") return false;
      if (due === "followup") {
        if (!c.last_contacted_at || ["replied", "meeting", "partner", "do_not_contact"].includes(c.status)) return false;
        if (Date.now() - new Date(c.last_contacted_at).getTime() < 5 * DAY) return false;
      }
      if (cat && c.category !== cat) return false;
      if (county && c.county !== county) return false;
      if (status && c.status !== status) return false;
      if (campaign && listOf(c) !== campaign) return false;
      if (matchOnly && !templateFits(t, c)) return false;
      if (q) {
        const hay = [c.facility, c.contact_name, c.city, c.county, c.email, c.role].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  // ---- channel: email (Gmail) or WhatsApp (WhatsApp Web)
  const chan = () => state.channel || "email";
  const isWA = () => chan() === "whatsapp";
  const tplChan = (t) => t.channel || "email";
  // Phone → international digits for WhatsApp. Prefers a number marked cell/mobile; US 10-digit numbers get the 1 prefix.
  function waNumber(c) {
    const raw = (c.phone || "").trim();
    if (!raw) return "";
    const parts = raw.split(/[;,]/);
    const pick = parts.find((p) => /cell|mobile|whats/i.test(p)) || parts[0];
    const m = pick.match(/\+?\d[\d\s().-]{6,}\d/);
    if (!m) return "";
    let d = m[0].replace(/\D/g, "");
    if (d.length === 10) d = "1" + d;
    return d.length >= 11 ? d : "";
  }
  const prettyPhone = (d) => (d.length === 11 && d[0] === "1" ? `+1 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}` : "+" + d);
  const sendable = (c) => c.status !== "do_not_contact" && (isWA() ? !!waNumber(c) : !!c.email);
  const templateFits = (t, c) => (!t.list || listOf(c) === t.list) && (!t.categories.length || t.categories.includes(c.category));

  function renderRecipients() {
    const list = $("#recipient-list");
    list.replaceChildren();
    const rows = filteredRecipients();
    // emailable first
    rows.sort((a, b) => listOf(b).localeCompare(listOf(a)) || (sendable(b) - sendable(a)) || a.facility.localeCompare(b.facility));
    for (const c of rows) {
      const ok = sendable(c);
      list.append(
        el("label", { class: "recipient" + (ok ? "" : " disabled") + (isShort(c) ? " short" : "") },
          el("input", {
            type: "checkbox",
            checked: state.selectedIds.has(c.id),
            disabled: !ok,
            onchange: (e) => {
              e.target.checked ? state.selectedIds.add(c.id) : state.selectedIds.delete(c.id);
              updateSelectedCount();
              if (autoOn() && selectedTemplate()) generateDrafts({ scroll: false, quiet: true });
            },
          }),
          el("div", { class: "r-main" },
            el("div", {}, el("strong", {}, c.facility), " ", el("span", { class: "tag " + c.category }, CATEGORY_LABEL[c.category]),
              listTag(c)),
            el("div", { class: "muted small" },
              [c.contact_name, [c.city, c.county].filter(Boolean).join(", "),
                isWA() ? (waNumber(c) ? "WhatsApp " + prettyPhone(waNumber(c)) : "no phone") : c.email || (c.phone ? `no email · call ${c.phone}` : "no email")].filter(Boolean).join(" · ")),
          ),
          el("div", { class: "r-side" },
            el("span", { class: "status " + c.status }, STATUS_LABEL[c.status] || c.status),
            c.status === "in_sequence" ? replyButton(c) : null),
        ),
      );
    }
    if (!rows.length) list.append(el("p", { class: "muted pad" }, "No contacts match these filters."));
    updateSelectedCount();
  }

  function updateSelectedCount() {
    $("#selected-count").textContent = `${state.selectedIds.size} selected`;
  }

  let autoTimer = null;
  ["#r-search", "#r-category", "#r-county", "#r-status", "#r-campaign", "#r-match", "#r-skip-sent", "#r-due"].forEach((s) =>
    $(s).addEventListener("input", () => {
      renderRecipients();
      if (autoOn()) { clearTimeout(autoTimer); autoTimer = setTimeout(() => autoRun(), 250); }
    }));
  // remember the auto / skip choices
  for (const id of ["auto-mode", "r-skip-sent"]) {
    const saved = localStorage.getItem("outreach_" + id);
    if (saved !== null) $("#" + id).checked = saved === "1";
    $("#" + id).addEventListener("change", (e) => {
      try { localStorage.setItem("outreach_" + id, e.target.checked ? "1" : "0"); } catch {}
      if (id === "auto-mode") show($("#generate"), !e.target.checked);
    });
  }
  show($("#generate"), !$("#auto-mode").checked);
  $("#r-select-all").addEventListener("click", () => {
    filteredRecipients().filter(sendable).forEach((c) => state.selectedIds.add(c.id));
    renderRecipients();
  });
  $("#r-clear").addEventListener("click", () => {
    state.selectedIds.clear();
    renderRecipients();
  });

  // ---------- generate drafts
  $("#generate").addEventListener("click", () => generateDrafts({ scroll: true }));
  function generateDrafts({ scroll = true, quiet = false } = {}) {
    const t = selectedTemplate();
    if (!t) return toast("Pick a template first.", true);
    const chosen = state.contacts.filter((c) => state.selectedIds.has(c.id) && sendable(c));
    if (!chosen.length) {
      state.drafts = []; show($("#drafts-section"), false);
      return quiet ? null : toast(isWA() ? "Select at least one receiver with a phone number." : "Select at least one receiver with an email.", true);
    }

    const mismatched = chosen.filter((c) => !templateFits(t, c));
    state.manualValues = {};
    const img = isWA() ? null : state.images.find((x) => String(x.id) === $("#c-image").value) || null;
    state.draftImage = img;
    const body = img ? withImageLine(t.body, img) : t.body;
    const extra = img ? { image_link: img.url } : {};
    state.drafts = chosen.map((c) => ({
      contact: c,
      template: t,
      channel: chan(),
      to: isWA() ? "+" + waNumber(c) : c.email,
      subject: isWA() ? "WhatsApp message" : fill(t.subject, c, extra),
      body: fill(body, c, extra),
      image: img,
      opened: false,
      pick: true,
    }));
    const tip = $("#image-tip");
    if (img) {
      tip.textContent = `"${img.name}" is linked in every email. When you open a draft, the picture is also copied: click inside the Gmail message where you want it and press Ctrl+V.`;
      show(tip);
    } else show(tip, false);
    renderManualFields();
    renderDrafts();
    const msg = $("#drafts-msg");
    if (mismatched.length) {
      msg.textContent = `Heads up: "${t.name}" is written for ${tplCatLabel(t)}${t.list ? " (" + LIST_LABEL[t.list] + " list)" : ""}, but ${mismatched.length} receiver(s) don't match. Check their drafts before sending.`;
      show(msg);
    } else show(msg, false);
    show($("#drafts-section"));
    if (scroll) $("#drafts-section").scrollIntoView({ behavior: "smooth" });
  }

  // Fields like {day_option_1} that can't be auto-filled: one box applies to every draft.
  function renderManualFields() {
    const box = $("#manual-fields");
    box.replaceChildren();
    const keys = new Set();
    for (const d of state.drafts) placeholdersIn(d.subject + "\n" + d.body).forEach((k) => keys.add(k));
    if (!keys.size) return show(box, false);
    box.append(el("p", { class: "small" }, el("strong", {}, "Fill these in once for all drafts"), " (you can still edit each draft below):"));
    const grid = el("div", { class: "row wrap" });
    for (const k of keys) {
      const input = el("input", { placeholder: k.replace(/_/g, " "), "data-key": k });
      grid.append(el("label", {}, k.replace(/_/g, " "), input));
    }
    const apply = el("button", {
      class: "btn small",
      onclick: () => {
        $$("input[data-key]", box).forEach((i) => { if (i.value.trim()) state.manualValues[i.dataset.key] = i.value.trim(); });
        for (const d of state.drafts) {
          d.subject = replaceManual(d.subject);
          d.body = replaceManual(d.body);
        }
        renderManualFields();
        renderDrafts();
      },
    }, "Apply to all drafts");
    box.append(grid, apply);
    show(box);
  }

  function replaceManual(text) {
    return text.replace(/\{([a-z0-9_]+)\}/gi, (m, k) => state.manualValues[k] ?? m);
  }

  function renderDrafts() {
    const box = $("#drafts");
    box.replaceChildren();
    const openedCount = state.drafts.filter((d) => d.opened).length;
    $("#draft-count").textContent = `${openedCount} of ${state.drafts.length} opened`;
    $("#sending-from").textContent = isWA()
      ? ""
      : senderEmail() ? `Opens in Gmail as ${senderEmail()}` : "No sending account set – Gmail will use your default account. Set one in Settings.";

    updateOpenSelected();
    state.drafts.forEach((d, i) => {
      const subj = el("input", { value: d.subject, oninput: (e) => { d.subject = e.target.value; refreshWarn(); } });
      const wa = d.channel === "whatsapp";
      const to = el("input", { type: wa ? "tel" : "email", value: d.to, oninput: (e) => (d.to = e.target.value.trim()) });
      const body = el("textarea", { rows: 14, oninput: (e) => { d.body = e.target.value; refreshWarn(); } });
      body.value = d.body;
      const warn = el("p", { class: "warn small" });
      function refreshWarn() {
        const m = placeholdersIn(d.subject + "\n" + d.body);
        warn.textContent = m.length ? "Still to fill: " + m.map((x) => `{${x}}`).join(", ") : "";
        show(warn, m.length > 0);
      }
      refreshWarn();

      const card = el("article", { class: "draft" + (d.opened ? " opened" : "") + (d.pick ? " picked" : "") },
        el("header", {},
          el("label", { class: "draft-pick", title: "Include in \"Open selected\"" },
            el("input", { type: "checkbox", checked: d.pick, onchange: (e) => { d.pick = e.target.checked; card.classList.toggle("picked", d.pick); updateOpenSelected(); } })),
          el("div", { class: "draft-who" },
            el("strong", {}, d.contact.facility), " ",
            el("span", { class: "tag " + d.contact.category }, CATEGORY_LABEL[d.contact.category]),
            d.contact.email_note ? el("div", { class: "muted small" }, "Note: " + d.contact.email_note) : null,
          ),
          el("span", { class: "muted small" }, `#${i + 1}`),
        ),
        el("label", {}, wa ? "WhatsApp number (with country code)" : "To", to),
        wa ? null : el("label", {}, "Subject", subj),
        el("label", {}, wa ? "Message" : "Body", body),
        warn,
        el("div", { class: "actions" },
          wa ? el("button", { class: "btn ghost small", onclick: () => copyText(d.body, "Message copied.") }, "Copy message")
            : el("button", { class: "btn ghost small", onclick: () => copyRichEmail(d).then(() => toast("Email copied with clickable links – paste it into Gmail with Ctrl+V.")).catch(() => copyDraft(d)) }, "Copy email"),
          d.image && !wa ? el("button", { class: "btn ghost small", onclick: () => copyImage(d.image) }, "Copy image") : null,
          el("button", { class: "btn ghost small", onclick: () => { state.drafts.splice(i, 1); renderDrafts(); } }, "Remove"),
          el("button", { class: "btn primary small" + (wa ? " wa" : ""), onclick: () => openDraft(d) }, d.sent ? "Sent ✓" : d.opened ? "Opened ✓ · open again" : wa ? "Open in WhatsApp ↗" : "Send ↗ (open in Gmail)"),
        ),
      );
      box.append(card);
    });
  }

  async function copyDraft(d) {
    try {
      await navigator.clipboard.writeText(`To: ${d.to}\nSubject: ${d.subject}\n\n${d.body}`);
      toast("Copied.");
    } catch {
      toast("Copy failed – select the text manually.", true);
    }
  }

  function draftProblems(d) {
    if (d.channel === "whatsapp") {
      if (d.to.replace(/\D/g, "").length < 11) return `Add the full WhatsApp number with country code for ${d.contact.facility} (e.g. +1 253 555 0100).`;
      const m = placeholdersIn(d.body);
      return m.length ? `Fill ${m.map((x) => `{${x}}`).join(", ")} for ${d.contact.facility} first.` : null;
    }
    if (!d.to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.to)) return "This draft has no valid email address.";
    const m = placeholdersIn(d.subject + "\n" + d.body);
    if (m.length) return `Fill ${m.map((x) => `{${x}}`).join(", ")} for ${d.contact.facility} first.`;
    return null;
  }

  // Opens Gmail compose. Returns false if the browser blocked the pop-up.
  function openDraft(d, { silent = false } = {}) {
    const problem = draftProblems(d);
    if (problem) {
      if (!silent) toast(problem, true);
      return "invalid";
    }
    if (d.channel === "whatsapp") {
      // WhatsApp Web, reusing one named tab so only one WhatsApp session is open
      const url = `https://web.whatsapp.com/send?phone=${d.to.replace(/\D/g, "")}&text=${encodeURIComponent(d.body)}`;
      const w = window.open(url, "caredesk-whatsapp");
      if (!w) return "blocked";
      d.opened = true;
      logSend(d);
      renderDrafts();
      return "ok";
    }
    const rich = pasteMode() && !silent;
    const url = gmailUrl(d.to, d.subject, rich ? "" : d.body);
    if (!rich && url.length > 8000 && !silent) toast("This email is very long; Gmail may cut it off. Consider shortening it.", true);
    if (rich) {
      copyRichEmail(d)
        .then(() => toast("Email copied with clickable links. In Gmail, click in the message box and press Ctrl+V, then Send.", false))
        .catch(() => toast("Couldn't copy the email. Use \"Copy email\" on the draft, then paste into Gmail.", true));
    } else if (d.image && !silent) copyImage(d.image);
    const w = window.open(url, "_blank");
    if (!w) return "blocked";
    d.opened = true;
    logSend(d);
    renderDrafts();
    return "ok";
  }

  // Quick status change (e.g. Mark replied) from anywhere in the app
  async function setStatus(c, status) {
    const { error } = await sb.from("outreach_contacts").update({ status }).eq("id", c.id);
    if (error) return toast(error.message, true);
    c.status = status;
    toast(`${c.facility}: ${STATUS_LABEL[status]}${status === "replied" ? " – pick an \"After a reply\" template to answer everyone who replied in one go." : ""}`);
    renderRecipients(); renderContacts(); renderLog();
  }
  function replyButton(c) {
    if (c.status === "replied") return el("span", { class: "status replied" }, "Replied ✓");
    return el("button", { type: "button", class: "btn ghost small reply-btn", title: "They answered – mark as replied",
      onclick: (e) => { e.preventDefault(); e.stopPropagation(); setStatus(c, "replied"); } }, "✓ Mark replied");
  }

  async function logSend(d) {
    const c = d.contact;
    const { error } = await sb.from("outreach_email_log").insert({
      contact_id: c.id, template_id: d.template?.id ?? null, to_email: d.to, subject: d.subject, body: d.body,
      ...(d.channel === "whatsapp" ? { channel: "whatsapp" } : {}),
      ...(d.image ? { image_url: d.image.url } : {}),
    });
    if (error) return toast("Opened, but logging failed: " + error.message, true);
    const patch = { last_contacted_at: new Date().toISOString() };
    if (c.status === "not_contacted") patch.status = "in_sequence";
    await sb.from("outreach_contacts").update(patch).eq("id", c.id);
    Object.assign(c, patch);
    const isIntro = d.template?.stage === 1 && d.channel !== "whatsapp";
    const prev = state.lastSubjectByContact[c.id];
    if (d.channel !== "whatsapp" && (isIntro || !prev || !prev.intro)) state.lastSubjectByContact[c.id] = { subject: d.subject, intro: isIntro };
    renderRecipients();
    renderContacts();
    renderLog();
  }



  function updateOpenSelected() {
    const n = state.drafts.filter((d) => d.pick && !d.opened).length;
    $("#open-selected").textContent = isWA() ? `Open next in WhatsApp (${n} left)` : `Open selected (${n})`;
    $("#open-selected").disabled = !n;
    show($("#open-all"), !isWA());
    show($(".paste-toggle"), !isWA());
    show($("#send-all-email"), !isWA());
    show($("#wa-loop"), isWA());
    const left = state.drafts.filter((d) => d.pick && !d.opened).length;
    $("#send-all-email").textContent = scriptUrl() ? `Send all now via Gmail (${left})` : "Send all at once (set up free)";
  }

  function openMany(list) {
    if (isWA()) return waNext(); // WhatsApp Web runs in one tab, so messages go one after another
    const pending = list.filter((d) => !d.opened);
    if (!pending.length) return toast("Those emails have all been opened already.");
    if (pasteMode() && pending.length > 1)
      return toast('"Clickable Portfolio word" is on, so each email needs its own paste. Untick it to open several tabs at once with everything filled in.', true);
    const bad = pending.map(draftProblems).filter(Boolean);
    if (bad.length) return toast(bad[0], true);
    let opened = 0;
    for (const d of pending) {
      const r = openDraft(d, { silent: pending.length > 1 });
      if (r === "blocked") break;
      if (r === "ok") opened++;
    }
    if (opened < pending.length) {
      toast(`Opened ${opened} of ${pending.length}. Chrome blocked the rest – click the blocked pop-up icon at the right of the address bar, choose "Always allow pop-ups" for this site, then click again.`, true);
    } else toast(`Opened ${opened} Gmail tab${opened === 1 ? "" : "s"} – review each one and press Send.`);
  }

  $("#open-all").addEventListener("click", () => openMany(state.drafts));

  // ---- One-click email: send through the user's own Gmail via a free Google Apps Script web app
  const scriptUrl = () => (state.settings.gmail_script_url || "").trim();
  async function sendViaScript(d) {
    const res = await fetch(scriptUrl(), {
      method: "POST", // text/plain body keeps it a "simple" request (no CORS preflight)
      body: JSON.stringify({
        secret: (state.settings.gmail_script_secret || "").trim(),
        to: d.to, subject: d.subject, body: d.body, html: toHtml(d.body, d.image),
        name: state.settings.sender_name || "Joseph",
      }),
    });
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || "send failed");
    return j;
  }
  $("#copy-script").addEventListener("click", async () => {
    try {
      const code = await (await fetch("gmail-sender.gs", { cache: "no-store" })).text();
      await navigator.clipboard.writeText(code);
      toast("Script copied – paste it into the Apps Script editor.");
    } catch (err) { toast("Couldn't copy: " + (err.message || err), true); }
  });
  $("#send-all-email").addEventListener("click", async () => {
    if (!scriptUrl()) { show($("#script-help")); return toast("Set up one-click sending first (free) – see the steps below the buttons.", true); }
    const list = state.drafts.filter((d) => d.pick && !d.opened);
    if (!list.length) return toast("Nothing selected to send.");
    const bad = list.map(draftProblems).filter(Boolean);
    if (bad.length) return toast(bad[0], true);
    if (!confirm(`Send ${list.length} email${list.length === 1 ? "" : "s"} now from your Gmail? They go out immediately.`)) return;
    const btn = $("#send-all-email"); btn.disabled = true;
    let sent = 0, remaining = null;
    for (const d of list) {
      btn.textContent = `Sending ${sent + 1} of ${list.length}…`;
      try {
        const j = await sendViaScript(d);
        remaining = j.remaining;
        d.opened = true; d.sent = true; sent++;
        await logSend(d);
        renderDrafts();
      } catch (err) {
        toast(`Stopped after ${sent} sent: ${err.message || err}`, true);
        break;
      }
      await new Promise((r) => setTimeout(r, 1200)); // gentle pace, kinder to spam filters
    }
    btn.disabled = false;
    updateOpenSelected();
    if (sent === list.length) toast(`Sent ${sent} email${sent === 1 ? "" : "s"} ✓${remaining != null ? ` · ${remaining} left today` : ""}`);
  });

  // ---- WhatsApp: open the next message automatically when you come back to this tab, or press N
  let lastWaOpen = 0;
  function waNext() {
    if (!isWA()) return;
    const next = state.drafts.find((d) => d.pick && !d.opened);
    if (!next) return toast("All selected WhatsApp messages have been opened ✓");
    if (openDraft(next) === "ok") {
      lastWaOpen = Date.now();
      const left = state.drafts.filter((d) => d.pick && !d.opened).length;
      toast(`Opened ${next.contact.facility} in WhatsApp – press Enter there, then come back here${left ? ` (${left} left)` : ""}.`);
    }
  }
  window.addEventListener("focus", () => {
    if (isWA() && $("#wa-auto-next").checked && lastWaOpen && Date.now() - lastWaOpen > 2500) setTimeout(waNext, 400);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "n" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/input|textarea|select/i.test(document.activeElement?.tagName || "")) return;
    if (isWA() && state.drafts.length) { e.preventDefault(); waNext(); }
  });
  $("#open-selected").addEventListener("click", () => openMany(state.drafts.filter((d) => d.pick)));
  $("#pick-all").addEventListener("click", () => { const all = state.drafts.some((d) => !d.pick); state.drafts.forEach((d) => (d.pick = all)); renderDrafts(); });

  // ================================================================ CONTACTS
  function renderContacts() {
    const q = $("#c-search").value.trim().toLowerCase();
    const body = $("#contact-rows");
    body.replaceChildren();
    const rows = state.contacts.filter((c) =>
      !q || [c.facility, c.contact_name, c.city, c.county, c.email, c.phone, c.category, c.campaign].join(" ").toLowerCase().includes(q))
      .sort((a, b) => listOf(a).localeCompare(listOf(b)) || a.facility.localeCompare(b.facility));
    const up = state.contacts.filter((x) => listOf(x) === "upgrade").length;
    $("#contact-count").textContent = `${rows.length} of ${state.contacts.length} · ${up} website upgrade · ${state.contacts.length - up} new website`;
    for (const c of rows) {
      body.append(el("tr", {},
        el("td", {}, el("strong", {}, c.facility), el("div", {}, listTag(c))),
        el("td", {}, el("span", { class: "tag " + c.category }, CATEGORY_LABEL[c.category])),
        el("td", {}, [c.city, c.county].filter(Boolean).join(", ")),
        el("td", {}, c.contact_name || "—"),
        el("td", {}, c.email || el("span", { class: "muted" }, "not published")),
        el("td", { class: "small" }, waNumber(c)
          ? el("a", { href: `https://web.whatsapp.com/send?phone=${waNumber(c)}`, target: "caredesk-whatsapp", class: "wa-link", title: c.phone }, "● " + prettyPhone(waNumber(c)))
          : el("span", { class: "muted" }, c.phone || "—")),
        el("td", {}, el("select", { class: "status-select status " + c.status, title: "Change status",
          onchange: (e) => setStatus(c, e.target.value) },
          ...Object.entries(STATUS_LABEL).map(([k, v]) => el("option", { value: k, selected: k === c.status }, v)))),
        el("td", { class: "small" }, fmtDate(c.last_contacted_at)),
        el("td", {}, el("button", { class: "btn ghost small", onclick: () => openContact(c) }, "Edit")),
      ));
    }
  }
  $("#c-search").addEventListener("input", renderContacts);
  $("#c-add").addEventListener("click", () => openContact(null));

  const CONTACT_FIELDS = ["facility", "category", "county", "city", "contact_name", "role", "email", "email_note", "phone", "status", "campaign", "notes", "source"];

  function openContact(c) {
    state.editingContactId = c ? c.id : null;
    $("#contact-dialog-title").textContent = c ? "Edit contact" : "Add contact";
    for (const f of CONTACT_FIELDS) $("#f-" + f).value = c ? (c[f] ?? "") : (f === "status" ? "not_contacted" : f === "category" ? "afh" : "");
    show($("#contact-delete"), !!c);
    $("#contact-dialog").showModal();
  }

  $("#contact-form").addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const row = {};
    for (const f of CONTACT_FIELDS) row[f] = $("#f-" + f).value.trim() || null;
    if (!row.facility) return toast("Facility is required.", true);
    row.status = row.status || "not_contacted";
    const q = state.editingContactId
      ? sb.from("outreach_contacts").update(row).eq("id", state.editingContactId)
      : sb.from("outreach_contacts").insert(row);
    const { error } = await q;
    if (error) return toast(error.message, true);
    $("#contact-dialog").close();
    toast("Contact saved.");
    refresh();
  });

  $("#contact-delete").addEventListener("click", async () => {
    if (!state.editingContactId || !confirm("Delete this contact and its sent log?")) return;
    const { error } = await sb.from("outreach_contacts").delete().eq("id", state.editingContactId);
    if (error) return toast(error.message, true);
    state.selectedIds.delete(state.editingContactId);
    $("#contact-dialog").close();
    toast("Contact deleted.");
    refresh();
  });

  // ================================================================ TEMPLATES
  function renderTemplateEditorList() {
    const box = $("#tpl-edit-list");
    box.replaceChildren();
    for (const t of state.templates) {
      box.append(el("button", {
        class: "tpl" + (t.id === state.editingTemplateId ? " active" : ""),
        onclick: () => editTemplate(t),
      }, el("strong", {}, `${t.code ? t.code + " · " : ""}${t.name}`), el("span", { class: "muted small" }, STAGE_LABEL[t.stage] || "")));
    }
    if (state.editingTemplateId === null && state.templates[0] && !renderTemplateEditorList._init) {
      renderTemplateEditorList._init = true;
      editTemplate(state.templates[0]);
    }
  }

  function editTemplate(t) {
    state.editingTemplateId = t ? t.id : null;
    $("#t-code").value = t?.code || "";
    $("#t-stage").value = t?.stage || 1;
    $("#t-list").value = t?.list || "";
    $("#t-channel").value = t?.channel || "email";
    $("#t-order").value = t?.sort_order ?? (state.templates.length + 1) * 10;
    $("#t-name").value = t?.name || "";
    $("#t-subject").value = t?.subject || "";
    $("#t-body").value = t?.body || "Hi {first_name},\n\n\n\n{signature}";
    $$(".cats input").forEach((i) => (i.checked = !!t && t.categories.includes(i.value)));
    show($("#t-delete"), !!t);
    renderTemplateEditorList();
  }

  $("#t-new").addEventListener("click", () => editTemplate(null));

  $("#tpl-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const row = {
      code: $("#t-code").value.trim() || null,
      stage: Number($("#t-stage").value),
      list: $("#t-list").value || null,
      channel: $("#t-channel").value,
      sort_order: Number($("#t-order").value) || 0,
      name: $("#t-name").value.trim(),
      subject: $("#t-subject").value.trim(),
      body: $("#t-body").value,
      categories: $$(".cats input:checked").map((i) => i.value),
    };
    const q = state.editingTemplateId
      ? sb.from("outreach_templates").update(row).eq("id", state.editingTemplateId).select().single()
      : sb.from("outreach_templates").insert(row).select().single();
    const { data, error } = await q;
    if (error) return toast(error.message, true);
    state.editingTemplateId = data.id;
    toast("Template saved.");
    refresh();
  });

  $("#t-delete").addEventListener("click", async () => {
    if (!state.editingTemplateId || !confirm("Delete this template?")) return;
    const { error } = await sb.from("outreach_templates").delete().eq("id", state.editingTemplateId);
    if (error) return toast(error.message, true);
    if (state.selectedTemplateId === state.editingTemplateId) state.selectedTemplateId = null;
    state.editingTemplateId = null;
    renderTemplateEditorList._init = false;
    toast("Template deleted.");
    refresh();
  });

  // ================================================================ LOG
  async function renderLog() {
    const { data, error } = await sb
      .from("outreach_email_log")
      .select("opened_at, to_email, subject, channel, contact_id, outreach_contacts(facility), outreach_templates(code, name)")
      .order("opened_at", { ascending: false })
      .limit(300);
    const body = $("#log-rows");
    body.replaceChildren();
    if (error) return body.append(el("tr", {}, el("td", { colspan: 6 }, error.message)));
    if (!data.length) return body.append(el("tr", {}, el("td", { colspan: 6, class: "muted" }, "Nothing sent yet.")));
    for (const r of data) {
      const c = state.contacts.find((x) => x.id === r.contact_id);
      body.append(el("tr", {},
        el("td", { class: "small" }, fmtDate(r.opened_at)),
        el("td", {}, r.outreach_contacts?.facility || "—"),
        el("td", {}, (r.channel === "whatsapp" ? "WhatsApp " : "") + r.to_email),
        el("td", {}, r.outreach_templates ? `${r.outreach_templates.code || ""} ${r.outreach_templates.name}` : "—"),
        el("td", {}, r.channel === "whatsapp" ? "—" : r.subject),
        el("td", {}, c ? replyButton(c) : ""),
      ));
    }
  }

  // ================================================================ IMAGES
  // Put the image link in the email: at {image_link} if the template has it,
  // otherwise as its own paragraph just above the sign-off ("Best regards," etc.).
  function withImageLine(body, img) {
    if (body.includes("{image_link}")) return body;
    const line = `${(img.caption || DEFAULT_IMAGE_CAPTION).replace(/[:.\s]+$/, "")}:\n{image_link}`;
    const parts = body.split("\n\n");
    let at = parts.findIndex((p) => p.includes("{signature}"));
    if (at === -1) at = parts.length;
    else if (at > 0 && parts[at - 1].trim().length < 40) at -= 1; // keep it above the sign-off
    parts.splice(at, 0, line);
    return parts.join("\n\n");
  }

  // ---------- rich (HTML) email: clickable "Portfolio" / "WhatsApp" words, linked URLs, inline image
  const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function toHtml(text, image) {
    const links = [];
    const keep = (html) => `\u0000${links.push(html) - 1}\u0000`;
    let t = text;
    if (image) t = t.split(image.url).join(keep(
      `<a href="${esc(image.url)}"><img src="${esc(image.url)}" alt="${esc(image.name || "")}" width="480" style="max-width:100%;border-radius:8px"></a>`));
    const labels = LINK_LABELS.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    t = t.replace(new RegExp(`\\b(${labels}) \\((https?:\\/\\/[^\\s)]+)\\)`, "g"),
      (m, label, url) => keep(`<a href="${esc(url)}"><b>${esc(label)}</b></a>`));
    t = t.replace(/https?:\/\/[^\s<>()"]+[^\s<>()".,;:!?]/g, (url) => keep(`<a href="${esc(url)}">${esc(url)}</a>`));
    // the phone number opens WhatsApp (Kenyan number, US clients)
    const num = whatsappNumber();
    if (num) t = t.split(num).join(keep(`<a href="${esc(whatsappLink())}">${esc(num)}</a>`));
    let html = esc(t).replace(/\n/g, "<br>");
    html = html.replace(/\u0000(\d+)\u0000/g, (m, i) => links[+i]);
    return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222">${html}</div>`;
  }
  function copyRichEmail(d) {
    if (!navigator.clipboard || !window.ClipboardItem) return Promise.reject(new Error("no clipboard"));
    const html = new Blob([toHtml(d.body, d.image)], { type: "text/html" });
    const text = new Blob([d.body], { type: "text/plain" });
    return navigator.clipboard.write([new ClipboardItem({ "text/html": html, "text/plain": text })]);
  }
  const pasteMode = () => $("#paste-mode")?.checked;

  // Copy the picture itself so it can be pasted into the Gmail message (Ctrl+V).
  // Must be called straight from a click. Gmail only accepts PNG from the clipboard.
  function copyImage(img) {
    if (!navigator.clipboard || !window.ClipboardItem) {
      toast("This browser can't copy images. The image link is already in the email.", true);
      return;
    }
    const png = fetch(img.url, { mode: "cors", cache: "force-cache" })
      .then((r) => { if (!r.ok) throw new Error("download failed"); return r.blob(); })
      .then(async (blob) => {
        if (blob.type === "image/png") return blob;
        const bmp = await createImageBitmap(blob);
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        c.getContext("2d").drawImage(bmp, 0, 0);
        return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("convert failed"))), "image/png"));
      });
    navigator.clipboard.write([new ClipboardItem({ "image/png": png })])
      .then(() => toast("Image copied. Click inside the Gmail message and press Ctrl+V to show it."))
      .catch(() => toast("Couldn't copy the image. The image link is still in the email.", true));
  }

  function renderImagePicker() {
    const sel = $("#c-image");
    const current = sel.value;
    sel.replaceChildren(el("option", { value: "" }, "No image"),
      ...state.images.map((im) => el("option", { value: String(im.id) }, im.name)));
    sel.value = state.images.some((im) => String(im.id) === current) ? current : "";
    updateImagePreview();
  }

  function updateImagePreview() {
    const im = state.images.find((x) => String(x.id) === $("#c-image").value);
    const thumb = $("#c-image-preview");
    if (im) thumb.src = im.url;
    show(thumb, !!im);
  }
  $("#c-image").addEventListener("change", updateImagePreview);

  function renderImages() {
    const err = $("#images-error");
    err.textContent = state.imagesError || "";
    show(err, !!state.imagesError);
    $("#i-upload").disabled = !!state.imagesError;
    const list = $("#image-list");
    list.replaceChildren();
    for (const im of state.images) {
      list.append(el("article", { class: "image-card" },
        el("img", { src: im.url, alt: im.name, loading: "lazy" }),
        el("div", { class: "body" },
          el("strong", {}, im.name),
          el("span", { class: "small" }, im.caption || DEFAULT_IMAGE_CAPTION),
          el("span", { class: "url" }, im.url),
          el("div", { class: "actions" },
            el("button", { class: "btn ghost small", onclick: () => copyText(im.url, "Link copied.") }, "Copy link"),
            el("button", { class: "btn ghost small", onclick: () => copyImage(im) }, "Copy image"),
            el("button", { class: "btn danger small", onclick: () => deleteImage(im) }, "Delete"),
          ),
        ),
      ));
    }
    if (!state.images.length && !state.imagesError) list.append(el("p", { class: "muted pad" }, "No images yet. Upload your first flyer above."));
  }

  async function copyText(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); } catch { toast("Copy failed – select the text manually.", true); }
  }

  $("#image-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = $("#i-file").files[0];
    if (!file) return toast("Choose an image file first.", true);
    if (!file.type.startsWith("image/")) return toast("That file isn't an image.", true);
    if (file.size > 5 * 1024 * 1024) return toast("That image is over 5 MB. Please use a smaller file (under 1 MB is best for email).", true);
    const btn = $("#i-upload");
    btn.disabled = true; btn.textContent = "Uploading…";
    try {
      const safe = file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "") || "image";
      const path = `${Date.now()}-${safe}`;
      const up = await sb.storage.from(IMAGE_BUCKET).upload(path, file, { contentType: file.type, cacheControl: "31536000", upsert: false });
      if (up.error) throw up.error;
      const url = sb.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
      const row = { name: $("#i-name").value.trim() || file.name, caption: $("#i-caption").value.trim() || null, path, url };
      const ins = await sb.from("outreach_images").insert(row);
      if (ins.error) throw ins.error;
      $("#image-form").reset();
      toast("Image uploaded. Pick it in Compose to share it.");
      await refresh();
    } catch (err) {
      toast("Upload failed: " + (err.message || err), true);
    } finally {
      btn.disabled = false; btn.textContent = "Upload image";
    }
  });

  async function deleteImage(im) {
    if (!confirm(`Delete "${im.name}"? Links already sent in past emails will stop working.`)) return;
    const del = await sb.from("outreach_images").delete().eq("id", im.id);
    if (del.error) return toast(del.error.message, true);
    await sb.storage.from(IMAGE_BUCKET).remove([im.path]);
    toast("Image deleted.");
    refresh();
  }

  // ================================================================ SETTINGS
  const SETTING_KEYS = ["sender_name", "sender_title", "direct_line", "gmail_account", "portfolio_url", "gmail_script_url", "gmail_script_secret"];
  function renderSettings() {
    for (const k of SETTING_KEYS) $("#s-" + k).value = state.settings[k] || "";
    $("#sig-preview").textContent = signature();
  }
  SETTING_KEYS.forEach((k) => $("#s-" + k).addEventListener("input", () => {
    state.settings[k] = $("#s-" + k).value;
    $("#sig-preview").textContent = signature();
  }));
  $("#test-script").addEventListener("click", async () => {
    const url = $("#s-gmail_script_url").value.trim();
    if (!url) return toast("Paste your Apps Script web app URL first.", true);
    try {
      const r = await fetch(url + (url.includes("?") ? "&" : "?") + "secret=" + encodeURIComponent($("#s-gmail_script_secret").value.trim()));
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "unknown error");
      toast(`Connected ✓ – Gmail can send ${j.remaining} more emails today.`);
    } catch (err) { toast("Couldn't reach the script: " + (err.message || err), true); }
  });
  $("#settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const rows = SETTING_KEYS.map((k) => ({ key: k, value: $("#s-" + k).value.trim() }));
    const { error } = await sb.from("outreach_settings").upsert(rows);
    if (error) return toast(error.message, true);
    toast("Settings saved.");
    refresh();
  });

  initAuth();
})();
