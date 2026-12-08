const PEOPLE = ["Takis", "Maria", "Konstantinos", "Iasonas"];
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, "0");

let token = null;
let gifts = [];   // [{name, value}]
let plan = null;  // {days:[iso...], byPerson:{name:[{gift,value}]}}

const msg = t => { $("msg").textContent = t; };

function isoDay(start, i) {
  const [y, m, d] = start.split("-").map(Number);
  const dt = new Date(y, m - 1, d + i);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}
const fmtIso = iso => iso.split("-").reverse().join("/");
const needed = () => Math.min(30, Math.max(1, parseInt($("days").value, 10) || 1)) * PEOPLE.length;

async function db(path, method = "GET", body) {
  const r = await fetch(`${CONFIG.DB_URL}/${path}.json?auth=${token}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!r.ok) throw new Error(r.status === 401
    ? "Permission denied: login expired or the admin UID in the rules is wrong."
    : `Server error ${r.status}`);
  return r.json();
}

// ---------- login ----------
$("loginBtn").addEventListener("click", async () => {
  try {
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${CONFIG.API_KEY}`, {
      method: "POST",
      body: JSON.stringify({ email: $("email").value, password: $("password").value, returnSecureToken: true })
    });
    const j = await r.json();
    if (!r.ok) throw new Error("Login failed. Check email, password and API key.");
    token = j.idToken;
    $("password").value = "";
    $("loginBox").classList.add("hidden");
    $("panel").classList.remove("hidden");
    msg("Logged in. The login lasts about 1 hour.");
    await load();
  } catch (e) { msg(e.message); }
});

async function load() {
  try {
    const cfg = (await db("config")) || { start: "2026-12-24", days: 7 };
    $("start").value = cfg.start;
    $("days").value = cfg.days;
    gifts = (await db("gifts")) || [];
    gifts = Object.values(gifts);
    renderGifts();
  } catch (e) { msg(e.message); }
}

// ---------- gifts ----------
function renderGifts() {
  const n = needed();
  $("needed").textContent = `${n} gifts needed (${n / PEOPLE.length} per person).`;
  $("giftCount").textContent = `${gifts.length} of ${n} gifts entered.`;
  const ul = $("giftList");
  ul.innerHTML = "";
  gifts.forEach((g, i) => {
    const li = document.createElement("li");
    li.textContent = `${g.name} - ${g.value} € `;
    const b = document.createElement("button");
    b.className = "secondary";
    b.textContent = "Remove";
    b.addEventListener("click", async () => { gifts.splice(i, 1); await saveGifts(); });
    li.appendChild(b);
    ul.appendChild(li);
  });
}

async function saveGifts() {
  plan = null;
  $("publishBtn").disabled = true;
  $("plan").innerHTML = "";
  try { await db("gifts", "PUT", gifts); msg(""); } catch (e) { msg(e.message); }
  renderGifts();
}

$("days").addEventListener("input", renderGifts);

$("addBtn").addEventListener("click", async () => {
  const bad = [];
  $("bulk").value.split("\n").map(l => l.trim()).filter(Boolean).forEach(line => {
    const [name, v] = line.split(";").map(s => s.trim());
    const value = parseFloat((v || "").replace(",", "."));
    if (!name || !isFinite(value) || value < 0) bad.push(line); else gifts.push({ name, value });
  });
  $("bulk").value = bad.join("\n");
  msg(bad.length ? `${bad.length} line(s) not understood, left in the box.` : "");
  await saveGifts();
});

// ---------- distribution ----------
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sum = g => g.reduce((s, x) => s + x.value, 0);

// Random groups of equal size, improved by swaps so totals are as equal as possible.
function distribute(list, groupsCount) {
  const size = list.length / groupsCount;
  const mean = sum(list) / groupsCount;
  let best = null;
  for (let trial = 0; trial < 300; trial++) {
    const all = shuffle(list.slice());
    const groups = Array.from({ length: groupsCount }, (_, k) => all.slice(k * size, (k + 1) * size));
    const sums = groups.map(sum);
    const cost = () => sums.reduce((s, x) => s + (x - mean) ** 2, 0);
    let c = cost();
    for (let it = 0; it < 1500; it++) {
      const a = Math.floor(Math.random() * groupsCount), b = Math.floor(Math.random() * groupsCount);
      if (a === b) continue;
      const i = Math.floor(Math.random() * size), j = Math.floor(Math.random() * size);
      const d = groups[b][j].value - groups[a][i].value;
      sums[a] += d; sums[b] -= d;
      const nc = cost();
      if (nc < c) { [groups[a][i], groups[b][j]] = [groups[b][j], groups[a][i]]; c = nc; }
      else { sums[a] -= d; sums[b] += d; }
    }
    const spread = Math.max(...sums) - Math.min(...sums);
    if (!best || spread < best.spread) best = { groups, spread };
    if (spread < 1e-9) break;
  }
  return best.groups;
}

$("previewBtn").addEventListener("click", () => {
  const days = Math.min(30, Math.max(1, parseInt($("days").value, 10) || 1));
  if (!$("start").value) return msg("Pick the first day.");
  if (gifts.length !== days * PEOPLE.length) return msg(`You need exactly ${days * PEOPLE.length} gifts, you have ${gifts.length}.`);
  const groups = shuffle(distribute(gifts, PEOPLE.length));
  const byPerson = {};
  PEOPLE.forEach((p, k) => { byPerson[p] = shuffle(groups[k].slice()); });
  plan = { start: $("start").value, days, byPerson };
  renderPlan();
  $("publishBtn").disabled = false;
  msg("Preview ready. Click Preview again for a different random draw, or Publish.");
});

function renderPlan() {
  const box = $("plan");
  box.innerHTML = "";
  const totals = PEOPLE.map(p => sum(plan.byPerson[p]));
  const p = document.createElement("p");
  p.textContent = `Totals: ${PEOPLE.map((n, i) => `${n} ${totals[i].toFixed(2)} €`).join(" | ")} (difference ${(Math.max(...totals) - Math.min(...totals)).toFixed(2)} €)`;
  box.appendChild(p);
  const t = document.createElement("table");
  const head = t.insertRow();
  ["Day", ...PEOPLE].forEach(h => { const th = document.createElement("th"); th.textContent = h; head.appendChild(th); });
  for (let d = 0; d < plan.days; d++) {
    const row = t.insertRow();
    row.insertCell().textContent = fmtIso(isoDay(plan.start, d));
    PEOPLE.forEach(n => { const g = plan.byPerson[n][d]; row.insertCell().textContent = `${g.name} (${g.value} €)`; });
  }
  box.appendChild(t);
}

// ---------- publish / reset ----------
$("publishBtn").addEventListener("click", async () => {
  if (!plan) return;
  try {
    msg("Publishing...");
    const opened = await db("opened");
    if (opened && !confirm("Some gifts are already opened. Publishing will reset them. Continue?")) return msg("Publish cancelled.");
    const assignments = {};
    for (let d = 0; d < plan.days; d++) {
      PEOPLE.forEach(n => { const g = plan.byPerson[n][d]; assignments[`${isoDay(plan.start, d)}_${n}`] = { gift: g.name, value: g.value }; });
    }
    await db("opened", "DELETE");
    await db("assignments", "PUT", assignments);
    await db("config", "PUT", { start: plan.start, days: plan.days, distributed: true });
    $("publishBtn").disabled = true;
    msg("Published. The calendar is live with the new gifts.");
  } catch (e) { msg(e.message); }
});

$("resetBtn").addEventListener("click", async () => {
  if (!confirm("Mark all gifts as unopened again?")) return;
  try { await db("opened", "DELETE"); msg("All gifts are unopened again."); } catch (e) { msg(e.message); }
});

renderGifts();
