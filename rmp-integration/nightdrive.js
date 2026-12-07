/* Nightdrive connection: shows that RMP artists post on Nightdrive (RMP's ticketing and studio booking
   app) appear in "Upcoming shows" with a Get tickets button. Settings are "nightdrive" in config.js.
   Runs after app.js and reuses its helpers (el, externalLink, factList, countdown).
   If Nightdrive can't be reached, the shows from content.js stay as they are. */
(function () {
  const nd = (window.RMP_CONFIG || {}).nightdrive;
  if (!nd || !nd.site) return;
  const site = nd.site.replace(/\/?$/, "/");
  const key = s => String(s || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const roster = new Set((typeof artists !== "undefined" ? artists : []).map(a => key(a.name)));
  const extra = new Set((nd.alsoShow || []).map(key));
  const ndLink = (hash, text, cls) => externalLink(text, site + hash, cls);

  /* Links into Nightdrive from the menu and the booking section. */
  const links = document.querySelector("header .links");
  if (links && !links.querySelector(".nd-tickets")) {
    const a = ndLink("#/", "Tickets"); a.className = "nd-tickets"; links.insertBefore(a, links.querySelector('a[href="#merch"]'));
  }
  const bookHead = document.querySelector("#book .head");
  if (bookHead && !document.getElementById("ndStudio")) {
    const box = el("div", "", "nd-studio"); box.id = "ndStudio";
    box.append(el("p", "Need studio time? Book a room by the hour and pay the deposit online on Nightdrive.", "sub"), ndLink("#/studios", "Book studio time", "btn ghost"));
    bookHead.after(box);
  }
  const showsHead = document.querySelector("#shows .head");
  if (showsHead && !showsHead.querySelector(".nd-note")) {
    const note = el("p", "", "sub nd-note"); note.append("Tickets and the full calendar are on ", ndLink("#/", "Nightdrive"), ".");
    showsHead.append(note);
  }

  /* Upcoming shows from Nightdrive's public show list (Firestore REST, no sign-in needed). */
  const value = v => v == null ? null : "stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue)
    : "doubleValue" in v ? v.doubleValue : "timestampValue" in v ? v.timestampValue : "booleanValue" in v ? v.booleanValue : null;
  const url = "https://firestore.googleapis.com/v1/projects/" + nd.projectId + "/databases/(default)/documents:runQuery" + (nd.apiKey ? "?key=" + encodeURIComponent(nd.apiKey) : "");
  const body = { structuredQuery: {
    from: [{ collectionId: "shows" }],
    where: { fieldFilter: { field: { fieldPath: "startsAt" }, op: "GREATER_THAN_OR_EQUAL", value: { timestampValue: new Date(Date.now() - 4 * 3600e3).toISOString() } } },
    orderBy: [{ field: { fieldPath: "startsAt" }, direction: "ASCENDING" }], limit: 200 } };

  const fmtDay = d => d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const fmtTime = d => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const money = c => c ? "$" + (c / 100).toFixed(2).replace(/\.00$/, "") : "Free";

  function card(s) {
    const start = new Date(s.startsAt);
    const li = el("li", "", "event nd-event"); li.dataset.start = start.getTime();
    const ticket = el("a", "", "flyer nd-flyer"); ticket.href = site + "#/show/" + s.id; ticket.target = "_blank"; ticket.rel = "noopener";
    ticket.setAttribute("aria-label", "Get tickets for " + s.title + " on Nightdrive");
    const face = el("div", "", "nd-face");
    face.append(el("small", start.toLocaleDateString("en-US", { weekday: "short" })), el("b", String(start.getDate())), el("small", start.toLocaleDateString("en-US", { month: "short" })));
    ticket.append(face, el("span", "Tickets on Nightdrive"));
    const info = el("div", "", "details"), tags = el("div", "", "tags"), actions = el("div", "", "actions");
    const left = s.capacity ? Math.max(0, s.capacity - (s.sold || 0)) : null;
    tags.append(el("span", s.price ? money(s.price) + " ticket" : "Free with RSVP"));
    if (left === 0) tags.append(el("span", "Sold out"));
    else if (left != null && left <= Math.max(10, s.capacity * 0.1)) tags.append(el("span", left + " left"));
    if (left !== 0) actions.append(ndLink("#/show/" + s.id, s.price ? "Get tickets" : "RSVP free", "btn"));
    const where = [s.venue, s.address].filter(Boolean).join(", ");
    actions.append(externalLink("Get directions", "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(where), left === 0 ? "btn" : "btn ghost"));
    info.append(el("p", s.artistName, "nd-artist"), el("h3", s.title));
    if (s.desc) info.append(el("p", s.desc, "sub"));
    info.append(countdown({ starts: start.toISOString(), ends: new Date(start.getTime() + 4 * 3600e3).toISOString() }));
    info.append(factList([["When", fmtDay(start), fmtTime(start)], ["Where", s.venue, s.address]]), tags, actions);
    li.append(ticket, info);
    return li;
  }

  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(r => r.ok ? r.json() : Promise.reject(new Error("Nightdrive returned " + r.status)))
    .then(rows => {
      const list = rows.filter(r => r.document).map(r => {
        const f = r.document.fields || {}, out = { id: r.document.name.split("/").pop() };
        for (const k in f) out[k] = value(f[k]);
        return out;
      }).filter(s => s.status !== "cancelled" && !s.hidden && !(Number(s.publishAt) > Date.now()) && (nd.showAll || roster.has(key(s.artistName)) || extra.has(key(s.artistName))));
      if (!list.length) return;
      const ul = $("showList");
      ul.querySelector("li.empty")?.remove();
      // skip anything already listed in content.js (same title on the same day)
      const listed = new Set((typeof upcoming !== "undefined" ? upcoming : []).map(s => key(s.title) + new Date(s.starts).toDateString()));
      list.filter(s => !listed.has(key(s.title) + new Date(s.startsAt).toDateString())).forEach(s => ul.append(card(s)));
      const next = list[0], flash = $("flash");
      if (flash && (flash.hidden || (typeof upcoming !== "undefined" && upcoming[0] && Date.parse(upcoming[0].starts) > Date.parse(next.startsAt)))) {
        const d = new Date(next.startsAt);
        flash.textContent = "Next show: " + d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " · " + next.title + " →";
        flash.hidden = false;
      }
    })
    .catch(err => console.info("Nightdrive shows unavailable:", err.message));
})();
