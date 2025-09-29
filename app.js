// ======= CONFIG =======
const SUPABASE_URL = "https://auydtwgvkcqyynoweqpc.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF1eWR0d2d2a2NxeXlub3dlcXBjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTkxNTk4NDQsImV4cCI6MjA3NDczNTg0NH0.vSfv8QiNJnR_Se2pr0TRdursd7ZLmglBtJBLJQ0T__I";

const supabase = window.createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// utils
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const isUrl = (t) => /^https?:\/\/\S+/i.test(t.trim());
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./,''); } catch { return ""; } };
const slug = () => Math.random().toString(36).slice(2,10);
const fmt = (d) => new Date(d).toLocaleString();
const toast = (msg, ms=2200) => {
  let t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(()=> t.remove(), ms);
};
const dayKey = (d) => {
  const x = new Date(d); x.setHours(0,0,0,0); return x.toISOString().slice(0,10);
};

// auth state
let session = null;
supabase.auth.getSession().then(({ data }) => { session = data.session; render(); });
supabase.auth.onAuthStateChange((_e, s) => { session = s; render(); });

// routing
window.addEventListener("hashchange", render);
function route() {
  const h = location.hash || "#/";
  const parts = h.slice(2).split("/");
  return { path: "/"+(parts[0]||""), param: parts[1] };
}

// DATA access
async function insertNote({type, title, body, url}) {
  const { data: user } = await supabase.auth.getUser();
  const s = slug();
  const { data, error } = await supabase.from("notes").insert({
    owner_id: user.user.id,
    type, title, body, url: url || null,
    slug: s, is_public: true, tags: []
  }).select().single();
  if (error) throw error;
  return data;
}

async function listNotes({ q="", type="all", includeArchived=false } = {}) {
  const { data: user } = await supabase.auth.getUser();
  let req = supabase.from("notes").select("*").eq("owner_id", user.user.id).order("created_at", { ascending: false });
  if (!includeArchived) req = req.eq("is_archived", false);
  if (type !== "all") req = req.eq("type", type);
  if (q) req = req.or(`title.ilike.%${q}%,body.ilike.%${q}%,url.ilike.%${q}%`);
  const { data, error } = await req;
  if (error) throw error;
  return data;
}

async function stats() {
  const rows = await listNotes({});
  const total = rows.length;
  const links = rows.filter(r => r.type === "link").length;
  const today = new Date(); today.setHours(0,0,0,0);
  const counts = [];
  for (let i=6; i>=0; i--) {
    const d = new Date(today); d.setDate(today.getDate()-i);
    const key = dayKey(d);
    counts.push(rows.filter(r => dayKey(r.created_at) === key).length);
  }
  const topDomains = Object.entries(rows
    .filter(r=>r.type==='link' && r.url)
    .reduce((acc, r)=>{ const h=hostOf(r.url); acc[h]=(acc[h]||0)+1; return acc; }, {}))
    .sort((a,b)=>b[1]-a[1]).slice(0,5);
  return { total, links, counts, topDomains };
}

async function getBySlug(slug) {
  const { data, error } = await supabase.from("notes").select("*").eq("slug", slug).eq("is_public", true).single();
  if (error) return null;
  return data;
}

async function bumpView(slug) {
  await supabase.rpc("increment_note_views", { p_slug: slug }).catch(()=>{});
}

async function updateNote(id, patch) {
  const { error } = await supabase.from("notes").update(patch).eq("id", id);
  if (error) throw error;
}

// UI pieces
function svgSparkline(values) {
  const W=140, H=36, P=4;
  const max = Math.max(1, ...values);
  const step = (W - P*2) / (values.length-1);
  const pts = values.map((v,i)=>{
    const x = P + i*step;
    const y = H - P - (v/max)*(H-P*2);
    return `${x},${y}`;
  }).join(" ");
  return `
  <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-label="last 7 days">
    <polyline points="${pts}" fill="none" stroke="#5da0ff" stroke-width="2" />
  </svg>`;
}

function layout(children) {
  return `
  <div class="container">
    ${children}
  </div>`;
}

function loginView() {
  return layout(`
    <div class="card">
      <h2>Sign in</h2>
      <p class="meta">Use email + password. (We disabled email confirmation in Supabase for simplicity.)</p>
      <div class="row">
        <input id="email" placeholder="you@example.com" />
        <input id="pw" type="password" placeholder="password" />
      </div>
      <div style="margin-top:10px">
        <button class="primary" id="doLogin">Sign in</button>
        <button id="doSignup">Create account</button>
      </div>
    </div>
  `);
}

function quickAdd() {
  return `
  <div class="card">
    <h3>Quick Add</h3>
    <textarea id="quick" class="full" placeholder="Paste a link or type a note…"></textarea>
    <div class="row" style="margin-top:10px">
      <button class="primary" id="saveQuick">Save (Ctrl/Cmd+Enter)</button>
      <input id="search" placeholder="Search" />
      <select id="typeFilter">
        <option value="all">All</option>
        <option value="link">Links</option>
        <option value="note">Notes</option>
      </select>
    </div>
  </div>`;
}

function dashboard({total,links,counts,topDomains}) {
  const domRows = topDomains.map(([d,c])=>`<div class="badge">${d} • ${c}</div>`).join(" ");
  return `
  <div class="row">
    <div class="kpi"><div class="label">Total items</div><div class="value">${total}</div></div>
    <div class="kpi"><div class="label">Total links</div><div class="value">${links}</div></div>
    <div class="kpi"><div class="label">Last 7 days</div><div class="value">${counts.reduce((a,b)=>a+b,0)}</div></div>
    <div class="kpi" style="display:flex;align-items:center;justify-content:center">${svgSparkline(counts)}</div>
  </div>
  <div style="margin:8px 0">${domRows || '<span class="meta">No domains yet</span>'}</div>
  `;
}

function listView(rows) {
  return `
  <div class="list">
    ${rows.map(r=>`
      <div class="item">
        <div>
          <div><strong>${r.title || '(untitled)'}</strong> ${r.type==='link'&&r.url?`<span class="meta">• ${hostOf(r.url)}</span>`:''}</div>
          <div class="meta">${r.type.toUpperCase()} • ${fmt(r.created_at)}</div>
        </div>
        <div class="actions">
          <button onclick="copyLink('${r.slug}')">Copy link</button>
          ${r.type==='link'&&r.url?`<a class="secondary" href="${r.url}" target="_blank" rel="noreferrer">Open</a>`:''}
          <button class="secondary" onclick="togglePin('${r.id}', ${!!r.pinned})">${r.pinned?'Unpin':'Pin'}</button>
          <button class="secondary" onclick="archiveNote('${r.id}')">Archive</button>
          <button class="danger" onclick="removeNote('${r.id}')">Delete</button>
        </div>
      </div>
    `).join("")}
  </div>`;
}

async function home() {
  const s = await stats();
  const rows = await listNotes({});
  return layout(`
    ${quickAdd()}
    <div class="card">${dashboard(s)}</div>
    <div class="card">
      <h3>Your items</h3>
      ${listView(rows)}
    </div>
  `);
}

async function settings() {
  return layout(`
    <div class="card">
      <h2>Settings</h2>
      <button id="exportCsv">Export CSV</button>
      <button id="exportJson" class="secondary">Export JSON</button>
    </div>
    <div class="card">
      <h3>Bookmarklet</h3>
      <p class="meta">Drag this to your bookmarks bar:</p>
      <a class="badge" href="javascript:(()=>{window.open('${location.origin}${location.pathname}#/save?u='+encodeURIComponent(location.href)+'&t='+encodeURIComponent(document.title),'_blank');})();">Save to PasteBridge</a>
    </div>
  `);
}

async function viewer(slugVal) {
  const row = await getBySlug(slugVal);
  if (!row) return layout(`<div class="card"><h2>Not found</h2></div>`);
  bumpView(slugVal);
  const shortUrl = `${location.origin}${location.pathname}#/n/${slugVal}`;
  setTimeout(()=> {
    const el = $("#qrcode");
    if (el) QRCode.toCanvas(el, shortUrl, { width: 160 }, ()=>{});
  }, 0);
  return layout(`
    <div class="card">
      <div class="meta">Short link</div>
      <div style="display:flex;gap:8px;align-items:center;">
        <input class="full" value="${shortUrl}" readonly />
        <button onclick="navigator.clipboard.writeText('${shortUrl}');toast('Copied!')">Copy</button>
      </div>
    </div>
    <div class="card">
      <h2>${row.title || '(untitled)'}</h2>
      ${row.type==='link' && row.url ? `
        <p class="meta">${hostOf(row.url)}</p>
        <div class="row">
          <a class="primary" href="${row.url}" target="_blank" rel="noreferrer">Open link</a>
          <canvas id="qrcode"></canvas>
        </div>
      ` : `
        <pre style="white-space:pre-wrap">${(row.body||'').replace(/[<>&]/g, s=>({ '<':'&lt;','>':'&gt;','&':'&amp;' }[s]))}</pre>
        <div class="row"><canvas id="qrcode"></canvas></div>
      `}
      <div class="meta" style="margin-top:8px">Views: ${row.view_count ?? 0}</div>
    </div>
  `);
}

// actions bound on render
function bindCommon() {
  const signOutBtn = $("#signOutBtn");
  if (signOutBtn) {
    signOutBtn.onclick = async () => { await supabase.auth.signOut(); location.hash="#/login"; };
    signOutBtn.classList.toggle("hidden", !session);
  }
}

async function onRendered() {
  bindCommon();

  const quick = $("#quick");
  const search = $("#search");
  const typeFilter = $("#typeFilter");
  const saveQuick = $("#saveQuick");

  if (quick && saveQuick) {
    const save = async () => {
      const t = quick.value.trim();
      if (!t) return;
      try {
        let row;
        if (isUrl(t)) {
          row = await insertNote({ type: "link", title: hostOf(t), body: "", url: t });
        } else {
          row = await insertNote({ type: "note", title: t.slice(0,80), body: t, url: "" });
        }
        const link = `${location.origin}${location.pathname}#/n/${row.slug}`;
        await navigator.clipboard.writeText(link);
        toast("Saved & copied short link!");
        quick.value = "";
        render(); // refresh
      } catch (e) {
        console.error(e); toast("Error saving item");
      }
    };
    saveQuick.onclick = save;
    document.addEventListener("keydown", (e)=>{
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") save();
    });
  }

  if (search || typeFilter) {
    const doFilter = async () => {
      const q = search?.value || "";
      const t = typeFilter?.value || "all";
      const rows = await listNotes({ q, type: t });
      $(".card + .card + .card .list")?.parentElement?.replaceWith(
        (()=>{
          const wrapper = document.createElement("div");
          wrapper.className="card";
          wrapper.innerHTML = `<h3>Your items</h3>${listView(rows)}`;
          return wrapper;
        })()
      );
    };
    search?.addEventListener("input", doFilter);
    typeFilter?.addEventListener("change", doFilter);
  }

  $("#doLogin")?.addEventListener("click", async ()=>{
    const email = $("#email").value.trim();
    const pw = $("#pw").value.trim();
    const { error } = await supabase.auth.signInWithPassword({ email, password: pw });
    if (error) return toast("Login failed");
    location.hash="#/";
  });

  $("#doSignup")?.addEventListener("click", async ()=>{
    const email = $("#email").value.trim();
    const pw = $("#pw").value.trim();
    const { error } = await supabase.auth.signUp({ email, password: pw });
    if (error) return toast("Signup failed");
    toast("Account created. Sign in.");
  });

  $("#exportCsv")?.addEventListener("click", async ()=>{
    const rows = await listNotes({ includeArchived:true });
    const cols = ["id","type","title","body","url","slug","tags","pinned","is_public","is_archived","view_count","last_viewed_at","created_at","updated_at"];
    const csv = [cols.join(",")].concat(
      rows.map(r=>cols.map(k=>{
        const v = r[k]; if (v==null) return "";
        const s = Array.isArray(v)? v.join("|") : String(v).replace(/"/g,'""');
        return `"${s}"`;
      }).join(","))
    ).join("\n");
    const blob = new Blob([csv], {type:"text/csv"});
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "pastebridge.csv" });
    a.click();
  });

  $("#exportJson")?.addEventListener("click", async ()=>{
    const rows = await listNotes({ includeArchived:true });
    const blob = new Blob([JSON.stringify(rows,null,2)], {type:"application/json"});
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "pastebridge.json" });
    a.click();
  });
}

// global action helpers for inline handlers
window.copyLink = async (slug) => {
  const link = `${location.origin}${location.pathname}#/n/${slug}`;
  await navigator.clipboard.writeText(link);
  toast("Copied short link!");
};
window.togglePin = async (id, pinned) => { await updateNote(id, { pinned: !pinned }); toast(!pinned?'Pinned':'Unpinned'); render(); };
window.archiveNote = async (id) => { await updateNote(id, { is_archived: true }); toast('Archived'); render(); };
window.removeNote = async (id) => { await updateNote(id, { is_archived: true }); toast('Deleted'); render(); };

// main render
async function render() {
  const { path, param } = route();

  // nav visibility
  $("#nav")?.classList.toggle("hidden", path === "/login");

  if (!session && path !== "/n" && path !== "/save") {
    if (path !== "/login") location.hash="#/login";
    $("#app").innerHTML = loginView();
    await onRendered();
    return;
  }

  if (path === "/") {
    $("#app").innerHTML = await home();
  } else if (path === "/settings") {
    $("#app").innerHTML = await settings();
  } else if (path === "/n") {
    $("#app").innerHTML = await viewer(param);
  } else if (path === "/save") {
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    const u = q.get("u"); const t = q.get("t");
    if (u) {
      try {
        const row = await insertNote({ type:"link", title: t || hostOf(u), body:"", url: u });
        const link = `${location.origin}${location.pathname}#/n/${row.slug}`;
        await navigator.clipboard.writeText(link);
        toast("Saved & copied short link!");
        location.hash = "#/";
      } catch (e) { console.error(e); toast("Save failed"); }
    } else {
      location.hash="#/";
    }
  } else if (path === "/login") {
    $("#app").innerHTML = loginView();
  } else {
    $("#app").innerHTML = layout(`<div class="card"><h2>Not found</h2></div>`);
  }

  await onRendered();
}
