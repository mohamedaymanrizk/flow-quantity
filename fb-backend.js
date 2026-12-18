// public/fb-backend.js
import { firebaseConfig, STATION_ID } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, writeBatch } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// public/lib/config.js
var TZ = "Africa/Cairo";
var MAX_READING_AGE_MS = 8 * 36e5;

// public/lib/tz.js
var pf = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
var pad = (n) => (n < 10 ? "0" : "") + n;
function parts(ms) {
  const o = {};
  for (const p of pf.formatToParts(new Date(ms))) o[p.type] = Number(p.value);
  return { y: o.year, m: o.month, d: o.day, H: o.hour, M: o.minute, S: o.second };
}
function toMs(y, m, d, H, M) {
  const want = Date.UTC(y, m - 1, d, H, M);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = parts(t);
    t -= Date.UTC(p.y, p.m - 1, p.d, p.H, p.M) - want;
  }
  return t;
}
var dayKey = (ms) => {
  const p = parts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
};
var dayStart = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return toMs(y, m, d, 0, 0);
};
var nextDayStart = (key) => dayStart(dayKey(dayStart(key) + 36 * 36e5));
var hhmm = (ms) => {
  const p = parts(ms);
  return `${pad(p.H)}:${pad(p.M)}`;
};

// public/lib/calc.js
function runIntervalsFor(dayStart2, end, evs) {
  let running = false;
  for (let i = 0; i < evs.length; i++) {
    if (evs[i].at <= dayStart2) running = evs[i].type === "start";
    else break;
  }
  const out = [];
  let cur = running ? dayStart2 : null;
  for (const e of evs) {
    if (e.at <= dayStart2) continue;
    if (e.at >= end) break;
    if (e.type === "start" && cur === null) cur = e.at;
    else if (e.type === "stop" && cur !== null) {
      out.push([cur, e.at]);
      cur = null;
    }
  }
  if (cur !== null && end > cur) out.push([cur, end]);
  return out;
}
function volumeDetail(intervals, readings, maxAge = MAX_READING_AGE_MS) {
  const d = { vol: 0, actVol: 0, estVol: 0, actMs: 0, estMs: 0, gapMs: 0 };
  const est = (v, ms) => {
    d.estVol += v * ms / 1e3;
    d.estMs += ms;
  };
  const sorted = [...readings].sort((x, y) => x.t - y.t);
  for (const [a, b] of intervals) {
    const inner = sorted.filter((r) => r.t >= a && r.t <= b);
    if (inner.length) {
      const f = inner[0], l = inner[inner.length - 1];
      if (f.t > a) {
        if (f.t - a <= maxAge) est(f.v, f.t - a);
        else d.gapMs += f.t - a;
      }
      for (let m = 1; m < inner.length; m++) {
        const dt = inner[m].t - inner[m - 1].t;
        if (dt <= maxAge) {
          d.actVol += (inner[m - 1].v + inner[m].v) / 2 * dt / 1e3;
          d.actMs += dt;
        } else d.gapMs += dt;
      }
      if (b > l.t) {
        if (b - l.t <= maxAge) est(l.v, b - l.t);
        else d.gapMs += b - l.t;
      }
    } else {
      let best = null, bd = Infinity;
      for (const r of sorted) {
        const dist = r.t < a ? a - r.t : r.t > b ? r.t - b : 0;
        if (dist < bd) {
          bd = dist;
          best = r;
        }
      }
      if (best && bd <= maxAge) est(best.v, b - a);
      else d.gapMs += b - a;
    }
  }
  d.vol = d.actVol + d.estVol;
  return d;
}

// public/lib/schedule.js
var FLOW_HOURS = 4;
function periodOf(ms, len) {
  const p = parts(ms), day = dayKey(ms), idx = Math.floor(p.H / len);
  const startH = idx * len, start = toMs(p.y, p.m, p.d, startH, 0);
  const end = startH + len >= 24 ? toMs(p.y, p.m, p.d + 1, 0, 0) : toMs(p.y, p.m, p.d, startH + len, 0);
  return { day, idx, start, end, label: `${pad(startH)}:00 - ${pad((startH + len) % 24)}:00`, perDay: 24 / len };
}
var flowSlot = (ms) => periodOf(ms, FLOW_HOURS);

// public/lib/summary.js
function buildSummary(pumps, lastLevels, nowMs) {
  const c = { running: 0, stopped: 0, maintenance: 0 };
  for (const p of pumps) {
    if (p.status === "running") c.running++;
    else if (p.status === "maintenance") c.maintenance++;
    else c.stopped++;
  }
  return {
    suction: lastLevels?.suction ?? null,
    discharge: lastLevels?.discharge ?? null,
    levelsAt: lastLevels?.measuredAt ?? null,
    ...c,
    updatedAt: nowMs
  };
}

// public/fb-backend.js
var SID = STATION_ID;
var NP = 11;
var app = initializeApp(firebaseConfig);
var auth = getAuth(app);
var db = getFirestore(app);
var sref = (...p) => doc(db, "stations", SID, ...p);
var scol = (...p) => collection(db, "stations", SID, ...p);
var fail = (error, code) => ({ ok: false, error, code });
var ERR = { "permission-denied": "\u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u0645\u0631\u0641\u0648\u0636\u0629 \u0645\u0646 \u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0623\u0645\u0627\u0646.", unavailable: "\u0644\u0627 \u064A\u0648\u062C\u062F \u0627\u062A\u0635\u0627\u0644 \u0628\u0627\u0644\u0625\u0646\u062A\u0631\u0646\u062A. \u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u0644\u0645 \u062A\u064F\u062D\u0641\u0638\u060C \u062D\u0627\u0648\u0644 \u0644\u0645\u0627 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u064A\u0631\u062C\u0639.", "failed-precondition": "\u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D\u0629 \u0627\u0644\u0622\u0646." };
var why = (e) => ERR[(e.code || "").replace("firestore/", "")] || e.message || String(e);
var ready;
var authReady = new Promise((r) => {
  ready = r;
});
onAuthStateChanged(auth, () => ready());
async function signIn() {
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    return { ok: true };
  } catch (e) {
    return fail({ "auth/popup-closed-by-user": "\u0642\u0641\u0644\u062A \u0646\u0627\u0641\u0630\u0629 \u0627\u0644\u062F\u062E\u0648\u0644.", "auth/popup-blocked": "\u0627\u0644\u0645\u062A\u0635\u0641\u062D \u0645\u0646\u0639 \u0646\u0627\u0641\u0630\u0629 \u0627\u0644\u062F\u062E\u0648\u0644. \u0627\u0633\u0645\u062D \u0628\u0627\u0644\u0646\u0648\u0627\u0641\u0630 \u0627\u0644\u0645\u0646\u0628\u062B\u0642\u0629.", "auth/unauthorized-domain": "\u0627\u0644\u062F\u0648\u0645\u064A\u0646 \u063A\u064A\u0631 \u0645\u0636\u0627\u0641 \u0641\u064A Firebase." }[e.code] || why(e));
  }
}
var sha256 = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
var ME = null;
async function loadMe() {
  await authReady;
  const u = auth.currentUser;
  if (!u) return null;
  const s = await getDoc(doc(db, "users", u.uid));
  ME = s.exists() ? s.data() : null;
  return ME;
}
var isAdmin = () => ME && ME.role === "admin" && ME.status === "approved";
function shiftInfo(ms = Date.now()) {
  const p = parts(ms), morning = p.H >= 8 && p.H < 20, date = dayKey(p.H < 8 ? ms - 12 * 36e5 : ms);
  return { id: `${SID}_${date}_${morning ? "M" : "E"}`, date, type: morning ? "morning" : "evening", label: morning ? "\u0635\u0628\u0627\u062D\u064A\u0629" : "\u0645\u0633\u0627\u0626\u064A\u0629" };
}
async function currentShift() {
  const si = shiftInfo(), s = await getDoc(sref("shifts", si.id));
  if (!s.exists()) return null;
  const d = s.data();
  return { id: si.id, label: si.label, type: si.type, crew: { operators: d.operators, engineer: d.engineer, enteredAt: d.at } };
}
async function dashboard() {
  const now = Date.now(), day = dayKey(now), ds = dayStart(day), end = nextDayStart(day), slot = flowSlot(now);
  const winStart = ds - 48 * 36e5;
  const [ps, es, rs] = await Promise.all([getDocs(scol("pumps")), getDocs(query(scol("events"), where("at", ">=", winStart))), getDocs(scol("days", day, "readings"))]);
  if (ps.empty && isAdmin()) {
    await initStation();
    return dashboard();
  }
  const pump = {};
  ps.forEach((d) => {
    pump[d.id] = d.data();
  });
  const evs = {};
  es.forEach((d) => {
    const e = d.data();
    (evs[e.pump] = evs[e.pump] || []).push({ at: e.at, type: e.type });
  });
  const reads = {}, doneSlot = {};
  rs.forEach((d) => {
    const r = d.data();
    (reads[r.pump] = reads[r.pump] || []).push({ t: r.measuredAt, v: r.value });
    if (r.slot === slot.idx) doneSlot[r.pump] = r;
  });
  let vol = 0, done = 0;
  const pumps = [];
  for (let i = 1; i <= NP; i++) {
    const p = pump[i] || { status: "stopped", startAt: 0, stopAt: 0, lastEventAt: 0 };
    const e = (evs[i] || []).sort((a, b) => a.at - b.at);
    if (!e.length || p.lastEventAt < winStart) e.unshift({ at: winStart, type: p.status === "running" ? "start" : "stop" });
    vol += volumeDetail(runIntervalsFor(ds, Math.min(now, end), e), reads[i] || []).vol;
    const running = p.status === "running", rd = doneSlot[i];
    if (rd) done++;
    pumps.push({ id: i, running, maintenance: p.status === "maintenance", startAt: p.startAt || 0, stopAt: p.stopAt || 0, status: rd ? "done" : p.status === "maintenance" ? "stopped" : running ? "need" : "stopped", lastValue: rd ? rd.value : reads[i] && reads[i].length ? reads[i][reads[i].length - 1].v : null });
  }
  const nx = flowSlot(slot.end);
  return { ok: true, now, slot: { index: slot.idx, key: day, open: true, from: hhmm(slot.start), to: hhmm(slot.end), next: hhmm(slot.end) }, pumps, done, volume: Math.round(vol), _p: pump };
}
async function initStation() {
  const b = writeBatch(db), pm = {};
  for (let i = 1; i <= NP; i++) {
    pm[i] = { status: "stopped", startAt: 0, stopAt: 0, lastEventAt: 0, lastFlow: 0, hoursBaseMs: 0 };
    b.set(sref("pumps", String(i)), pm[i]);
  }
  b.set(sref("summary", "live"), buildSummary(Object.values(pm), null, Date.now()));
  await b.commit();
}
async function summaryAfter(nextPumps) {
  const s = await getDoc(sref("summary", "live")), o = s.exists() ? s.data() : {};
  return buildSummary(Object.values(nextPumps), { suction: o.suction ?? null, discharge: o.discharge ?? null, measuredAt: o.levelsAt ?? null }, Date.now());
}
async function pumpEvent(q, type) {
  const id = Number(q.pump), now = Date.now(), at = q.at != null ? Number(q.at) : now;
  if (!(id >= 1 && id <= NP)) return fail("\u0631\u0642\u0645 \u0627\u0644\u0645\u0636\u062E\u0629 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D.");
  if (at > now + 6e4) return fail("\u0627\u0644\u0648\u0642\u062A \u0644\u0627 \u064A\u0645\u0643\u0646 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0641\u064A \u0627\u0644\u0645\u0633\u062A\u0642\u0628\u0644.");
  const sh = await currentShift();
  if (!isAdmin() && !sh) return fail("\u0633\u062C\u0651\u0644 \u0637\u0627\u0642\u0645 \u0627\u0644\u0648\u0631\u062F\u064A\u0629 \u0627\u0644\u0623\u0648\u0644.", "SHIFT");
  const ps = await getDocs(scol("pumps")), pumps = {};
  ps.forEach((d) => {
    pumps[d.id] = d.data();
  });
  const p = pumps[id];
  if (!p) return fail("\u0627\u0644\u0645\u0636\u062E\u0627\u062A \u0644\u0633\u0647 \u0645\u0627 \u0627\u062A\u062C\u0647\u0632\u062A\u0634. \u0627\u0644\u0645\u0633\u0624\u0648\u0644 \u0644\u0627\u0632\u0645 \u064A\u062C\u0647\u0632\u0647\u0627.");
  if (p.status === "maintenance") return fail("\u0627\u0644\u0645\u0636\u062E\u0629 \u062A\u062D\u062A \u0627\u0644\u0635\u064A\u0627\u0646\u0629.");
  if (type === "start" && p.status === "running") return fail("\u0627\u0644\u0645\u0636\u062E\u0629 \u0634\u063A\u0627\u0644\u0629 \u0628\u0627\u0644\u0641\u0639\u0644.");
  if (type === "stop" && p.status !== "running") return fail("\u0627\u0644\u0645\u0636\u062E\u0629 \u0648\u0627\u0642\u0641\u0629 \u0628\u0627\u0644\u0641\u0639\u0644.");
  if (at <= (p.lastEventAt || 0)) return fail("\u0627\u0644\u0648\u0642\u062A \u0644\u0627\u0632\u0645 \u064A\u0643\u0648\u0646 \u0628\u0639\u062F \u0622\u062E\u0631 \u0639\u0645\u0644\u064A\u0629 \u0639\u0644\u0649 \u0627\u0644\u0645\u0636\u062E\u0629.");
  if (at < dayStart(dayKey(now - 24 * 36e5))) return fail("\u0627\u0644\u0648\u0642\u062A \u0623\u0642\u062F\u0645 \u0645\u0646 \u0627\u0644\u0645\u0633\u0645\u0648\u062D (\u0645\u0646 \u0623\u0645\u0633).");
  const patch = type === "start" ? { status: "running", startAt: at, lastEventAt: at } : { status: "stopped", stopAt: at, lastEventAt: at };
  const b = writeBatch(db);
  b.set(sref("events", `${id}_${at}`), { pump: id, type, at, manual: q.at != null, by: auth.currentUser.uid, opId: String(q.opId || `${id}_${at}`), createdAt: now });
  b.update(sref("pumps", String(id)), patch);
  b.set(sref("summary", "live"), await summaryAfter({ ...pumps, [id]: { ...p, ...patch } }));
  await b.commit();
  return dashboard();
}
async function saveReading(q) {
  const id = Number(q.pump), now = Date.now(), slot = flowSlot(now), value = Number(q.value), valve = Number(q.valve);
  if (!(value >= 0 && value <= 15)) return fail("\u0627\u0644\u0642\u064A\u0645\u0629 \u062E\u0627\u0631\u062C \u0627\u0644\u062D\u062F \u0627\u0644\u0645\u0633\u0645\u0648\u062D.");
  if (!(valve >= 0 && valve <= 100)) return fail("\u0646\u0633\u0628\u0629 \u0641\u062A\u062D \u0627\u0644\u0645\u062D\u0628\u0633 \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 \u0628\u064A\u0646 0 \u0648 100.");
  const sh = await currentShift();
  if (!isAdmin() && !sh) return fail("\u0633\u062C\u0651\u0644 \u0637\u0627\u0642\u0645 \u0627\u0644\u0648\u0631\u062F\u064A\u0629 \u0627\u0644\u0623\u0648\u0644.", "SHIFT");
  const p = (await getDoc(sref("pumps", String(id)))).data();
  if (!p || p.status !== "running") return fail("\u0627\u0644\u0645\u0636\u062E\u0629 \u0648\u0627\u0642\u0641\u0629\u060C \u0645\u0641\u064A\u0634 \u062A\u062F\u0641\u0642.");
  const rid = sref("days", slot.day, "readings", `${id}_${slot.idx}`);
  if ((await getDoc(rid)).exists()) return fail(`\u062A\u0645 \u062A\u0633\u062C\u064A\u0644 \u0647\u0630\u0647 \u0627\u0644\u0641\u062A\u0631\u0629. \u0627\u0644\u0645\u0648\u0639\u062F \u0627\u0644\u0642\u0627\u062F\u0645 \u0627\u0644\u0633\u0627\u0639\u0629 ${hhmm(slot.end)}.`);
  await setDoc(rid, { pump: id, slot: slot.idx, value, valve, measuredAt: now, by: auth.currentUser.uid, byName: ME.name, shiftId: shiftInfo().id, source: q.source === "ocr" ? "ocr" : "manual", opId: String(q.opId || ""), createdAt: now });
  await updateDoc(sref("pumps", String(id)), { lastFlow: value }).catch(() => {
  });
  return dashboard();
}
var meRes = async () => {
  const u = auth.currentUser;
  if (!u) return fail("\u0633\u062C\u0651\u0644 \u0627\u0644\u062F\u062E\u0648\u0644.", "SESSION");
  const wantAdmin = localStorage.getItem("fb-wantAdmin:" + u.uid);
  if (!ME || ME.status === "pending" && wantAdmin) return { ok: true, status: "none", email: u.email, name: u.displayName || "", session: "fb" };
  const r = { ok: true, status: ME.status, role: ME.role, name: ME.name, email: ME.email, session: "fb", pumps: NP, minFlow: 0, maxFlow: 15 };
  if (ME.status === "approved") {
    r.shift = await currentShift();
    try {
      r.dash = await dashboard();
    } catch (e) {
    }
  }
  return r;
};
async function register(q) {
  const u = auth.currentUser;
  if (!u) return fail("\u0633\u062C\u0651\u0644 \u0627\u0644\u062F\u062E\u0648\u0644.", "SESSION");
  const name = String(q.name || u.displayName || u.email).trim().slice(0, 40) || u.email, ref = doc(db, "users", u.uid);
  if (!ME) {
    await setDoc(ref, { email: u.email.toLowerCase(), name, role: "operator", status: "pending", stations: [], createdAt: Date.now() });
  }
  if (q.role === "admin") {
    localStorage.setItem("fb-wantAdmin:" + u.uid, "1");
    try {
      await updateDoc(ref, { role: "admin", status: "approved", stations: [SID], adminProof: await sha256(String(q.password || "")) });
    } catch (e) {
      await loadMe();
      return fail("\u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629\u060C \u0623\u0648 \u0625\u064A\u0645\u064A\u0644\u0643 \u0645\u0634 \u0641\u064A \u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u0633\u0624\u0648\u0644\u064A\u0646 \u0627\u0644\u0645\u0635\u0631\u0651\u062D \u0644\u0647\u0627.");
    }
    localStorage.removeItem("fb-wantAdmin:" + u.uid);
  } else {
    localStorage.removeItem("fb-wantAdmin:" + u.uid);
  }
  await loadMe();
  return meRes();
}
async function usersList() {
  const qs = await getDocs(collection(db, "users")), out = { ok: true, pending: [], operators: [], admins: [] };
  qs.forEach((d) => {
    const u = d.data(), o = { name: u.name, email: u.email };
    if (u.role === "admin" && u.status === "approved") out.admins.push(o);
    else if (u.status === "pending" && u.role === "operator") out.pending.push(o);
    else if (u.role === "operator" && u.status === "approved") out.operators.push(o);
  });
  return out;
}
async function userAction(q) {
  const qs = await getDocs(query(collection(db, "users"), where("email", "==", String(q.email).toLowerCase())));
  let t = null;
  qs.forEach((d) => {
    t = d;
  });
  if (!t) return fail("\u0627\u0644\u0645\u0633\u062A\u062E\u062F\u0645 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F.");
  const approve = q.op === "approve";
  await updateDoc(t.ref, { status: approve ? "approved" : t.data().status === "approved" ? "deleted" : "rejected", stations: approve ? [SID] : [] });
  return usersList();
}
async function adminMails(q) {
  const col = collection(db, "adminEmails");
  if (q.op === "add") await setDoc(doc(col, String(q.email).trim().toLowerCase()), { by: auth.currentUser.uid });
  if (q.op === "remove") await deleteDoc(doc(col, String(q.email).trim().toLowerCase()));
  const qs = await getDocs(col), emails = [];
  qs.forEach((d) => emails.push(d.id));
  return { ok: true, emails };
}
var SOON = (what) => fail(`${what}: \u0644\u0633\u0647 \u0628\u0646\u0648\u0635\u0651\u0644\u0647 \u0628\u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062C\u062F\u064A\u062F\u0629.`);
async function api(q) {
  try {
    const a = q.action;
    if (a === "logout") {
      await signOut(auth);
      ME = null;
      return { ok: true };
    }
    if (a === "me" || a === "login") {
      await loadMe();
      return meRes();
    }
    if (a === "register") {
      await loadMe();
      return register(q);
    }
    await loadMe();
    if (!auth.currentUser) return fail("\u0633\u062C\u0651\u0644 \u0627\u0644\u062F\u062E\u0648\u0644.", "SESSION");
    if (!ME || ME.status !== "approved") return fail("\u0627\u0644\u062D\u0633\u0627\u0628 \u063A\u064A\u0631 \u0645\u0641\u0639\u0651\u0644.", "SESSION");
    switch (a) {
      case "dashboard": {
        const d = await dashboard();
        delete d._p;
        return d;
      }
      case "pumpStart": {
        const d = await pumpEvent(q, "start");
        if (d._p) delete d._p;
        return d;
      }
      case "pumpStop": {
        const d = await pumpEvent(q, "stop");
        if (d._p) delete d._p;
        return d;
      }
      case "saveReading": {
        const d = await saveReading(q);
        if (d._p) delete d._p;
        return d;
      }
      case "currentShift":
        return { ok: true, shift: await currentShift(), now: Date.now() };
      case "saveShift": {
        const si = shiftInfo(), ops = (q.operators || []).map((x) => String(x).trim()).filter(Boolean), eng = String(q.engineer || "").trim();
        if (ops.length < 2 || ops.length > 3 || !eng) return fail("\u0644\u0627\u0632\u0645 \u0645\u0634\u063A\u0644\u064A\u0646 \u0627\u062A\u0646\u064A\u0646 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 (3 \u0628\u062D\u062F \u0623\u0642\u0635\u0649) \u0648\u0627\u0644\u0645\u0647\u0646\u062F\u0633.");
        await setDoc(sref("shifts", si.id), { date: si.date, type: si.type, operators: ops, engineer: eng, by: auth.currentUser.uid, at: Date.now() });
        return { ok: true, shift: await currentShift() };
      }
      case "levelsState":
      case "saveLevels":
        return SOON("\u0627\u0644\u0645\u0646\u0627\u0633\u064A\u0628 \u0648\u0627\u0644\u062C\u0647\u0648\u062F");
      case "thermState":
      case "thermSave":
      case "thermOcr":
      case "thermEdit":
      case "alarmsList":
        return SOON("\u0627\u0644\u062D\u0631\u0627\u0631\u0629 \u0648\u0627\u0644\u0627\u0647\u062A\u0632\u0627\u0632\u0627\u062A");
      case "ocr":
        return SOON("\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0639\u062F\u0627\u062F \u0628\u0627\u0644\u0643\u0627\u0645\u064A\u0631\u0627");
      case "dayReport":
      case "monthReport":
      case "driveLinks":
      case "shiftsList":
        return SOON("\u0627\u0644\u062A\u0642\u0627\u0631\u064A\u0631");
    }
    if (!isAdmin()) return fail("\u0647\u0630\u0647 \u0627\u0644\u0639\u0645\u0644\u064A\u0629 \u0644\u0644\u0645\u0633\u0624\u0648\u0644\u064A\u0646 \u0641\u0642\u0637.");
    switch (a) {
      case "listUsers":
        return usersList();
      case "userAction":
        return userAction(q);
      case "adminMails":
        return adminMails(q);
      case "listLog":
        return { ok: true, items: [] };
      case "adminReauth":
      case "changePassword":
        return SOON("\u062A\u063A\u064A\u064A\u0631 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631");
      case "readingGet":
      case "editReading":
        return SOON("\u062A\u0639\u062F\u064A\u0644 \u0627\u0644\u0642\u0631\u0627\u0621\u0627\u062A");
    }
    return fail("\u0639\u0645\u0644\u064A\u0629 \u063A\u064A\u0631 \u0645\u0639\u0631\u0648\u0641\u0629: " + a);
  } catch (e) {
    return fail(why(e), (e.code || "").includes("unavailable") ? "NET" : void 0);
  }
}
window.FB = { api, signIn };
window.dispatchEvent(new Event("fb-ready"));
export {
  api,
  signIn
};
