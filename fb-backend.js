// public/fb-backend.js
import { firebaseConfig, STATION_ID, OCR_URL } from "./firebase-config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where, writeBatch, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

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
var fmt = (ms) => {
  const p = parts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.H)}:${pad(p.M)}:${pad(p.S)}`;
};
var daysInMonth = (mk) => new Date(Date.UTC(Number(mk.slice(0, 4)), Number(mk.slice(5, 7)), 0)).getUTCDate();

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
function unionMs(listOfIntervalLists) {
  const all = [];
  for (const l of listOfIntervalLists) for (const i of l) all.push([i[0], i[1]]);
  all.sort((x, y) => x[0] - y[0]);
  let total = 0, curS = null, curE = null;
  for (const i of all) {
    if (curS === null) {
      curS = i[0];
      curE = i[1];
    } else if (i[0] <= curE) curE = Math.max(curE, i[1]);
    else {
      total += curE - curS;
      curS = i[0];
      curE = i[1];
    }
  }
  if (curS !== null) total += curE - curS;
  return total;
}
var round2 = (x) => Math.round(x * 100) / 100;

// public/lib/schedule.js
var FLOW_HOURS = 4;
var THERM_HOURS = 2;
var LEVEL_HOURS = 1;
function periodOf(ms, len) {
  const p = parts(ms), day = dayKey(ms), idx = Math.floor(p.H / len);
  const startH = idx * len, start = toMs(p.y, p.m, p.d, startH, 0);
  const end = startH + len >= 24 ? toMs(p.y, p.m, p.d + 1, 0, 0) : toMs(p.y, p.m, p.d, startH + len, 0);
  return { day, idx, start, end, label: `${pad(startH)}:00 - ${pad((startH + len) % 24)}:00`, perDay: 24 / len };
}
var flowSlot = (ms) => periodOf(ms, FLOW_HOURS);
var thermPeriod = (ms) => periodOf(ms, THERM_HOURS);
var levelHour = (ms) => periodOf(ms, LEVEL_HOURS);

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
  if (ME.status === "approved" && ME.role === "admin") {
    try {
      await getDoc(doc(db, "adminEmails", "_probe_"));
    } catch (e) {
      return { ok: true, status: "reauth", role: "admin", name: ME.name, email: ME.email, session: "fb" };
    }
  }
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
  const nst = approve ? "approved" : t.data().status === "approved" ? "deleted" : "rejected", bb = writeBatch(db);
  bb.update(t.ref, { status: nst, stations: approve ? [SID] : [] });
  audit(bb, approve ? "\u0642\u0628\u0648\u0644 \u0645\u0634\u063A\u0644" : nst === "deleted" ? "\u062D\u0630\u0641 \u0645\u0634\u063A\u0644" : "\u0631\u0641\u0636 \u0637\u0644\u0628", `${t.data().name} (${t.data().email})`, "");
  await bb.commit();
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
var LIMS = { suction: [148.5, 152.5], discharge: [174, 176], mv: [10.5, 12.5], lv: [360, 400] };
var MVG = [[1, 2], [3, 4, 5], [6, 7, 8], [9, 10, 11]];
var audit = (b, action, details, reason) => b.set(doc(scol("audit")), { actor: auth.currentUser.uid, name: ME.name, email: ME.email, action, details, reason: reason || "", at: Date.now() });
async function runningList() {
  const ps = await getDocs(scol("pumps")), r = [];
  ps.forEach((d) => {
    if (d.data().status === "running") r.push(Number(d.id));
  });
  return r.sort((a, b) => a - b);
}
async function levelsState() {
  const now = Date.now(), lh = levelHour(now), H = parts(now).H;
  const [running, ld, sh] = await Promise.all([runningList(), getDoc(sref("days", lh.day, "levels", String(H))), currentShift()]);
  return { ok: true, now, hour: H, open: true, closesAt: lh.end, nextAt: lh.end, nextLabel: pad((H + 1) % 24) + ":00", ruler: H === 12 || H === 17, done: ld.exists(), running, shift: sh || shiftInfo(), limits: LIMS, groups: MVG };
}
var numIn = (x, lim, label) => {
  if (x === "" || x === null || x === void 0) throw new Error("\u0627\u0643\u062A\u0628 " + label + ".");
  const n = Number(x);
  if (!isFinite(n)) throw new Error(label + ": \u0631\u0642\u0645 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D.");
  if (n < lim[0] || n > lim[1]) throw new Error(label + " \u0644\u0627\u0632\u0645 \u064A\u0643\u0648\u0646 \u0628\u064A\u0646 " + lim[0] + " \u0648 " + lim[1] + ".");
  return Math.round(n * 100) / 100;
};
async function saveLevels(q) {
  const now = Date.now(), lh = levelHour(now), H = parts(now).H, ruler = H === 12 || H === 17;
  const sh = await currentShift();
  if (!isAdmin() && !sh) return fail("\u0633\u062C\u0651\u0644 \u0637\u0627\u0642\u0645 \u0627\u0644\u0648\u0631\u062F\u064A\u0629 \u0627\u0644\u0623\u0648\u0644.", "SHIFT");
  const lref = sref("days", lh.day, "levels", String(H));
  if ((await getDoc(lref)).exists()) return fail("\u062A\u0645 \u062A\u0633\u062C\u064A\u0644 \u0647\u0630\u0647 \u0627\u0644\u0633\u0627\u0639\u0629 \u0628\u0627\u0644\u0641\u0639\u0644. \u0627\u0644\u0645\u0648\u0639\u062F \u0627\u0644\u0642\u0627\u062F\u0645 \u0627\u0644\u0633\u0627\u0639\u0629 " + pad((H + 1) % 24) + ":00.");
  const ps = await getDocs(scol("pumps")), pumps = {};
  ps.forEach((d) => {
    pumps[d.id] = d.data();
  });
  const real = Object.keys(pumps).filter((k) => pumps[k].status === "running").map(Number).sort((a, b2) => a - b2);
  const sel = [...new Set((Array.isArray(q.pumps) ? q.pumps : []).map(Number))].sort((a, b2) => a - b2);
  if (sel.some((p) => !(p >= 1 && p <= NP))) return fail("\u0631\u0642\u0645 \u0645\u0636\u062E\u0629 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D.");
  const extra = sel.filter((p) => !real.includes(p)), miss = real.filter((p) => !sel.includes(p));
  if (extra.length || miss.length) return fail("\u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u0645\u0636\u062E\u0627\u062A \u0644\u0627 \u064A\u0637\u0627\u0628\u0642 \u062D\u0627\u0644\u0629 \u0627\u0644\u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u0641\u0639\u0644\u064A\u0629." + (extra.length ? " \u0645\u062E\u062A\u0627\u0631\u0629 \u0648\u0647\u064A \u0648\u0627\u0642\u0641\u0629: " + extra.join("\u060C ") + "." : "") + (miss.length ? " \u0634\u063A\u0627\u0644\u0629 \u0648\u063A\u064A\u0631 \u0645\u062E\u062A\u0627\u0631\u0629: " + miss.join("\u060C ") + "." : "") + " \u0639\u062F\u0651\u0644 \u0627\u0644\u0627\u062E\u062A\u064A\u0627\u0631 \u0623\u0648 \u0635\u062D\u0651\u062D \u062D\u0627\u0644\u0629 \u0627\u0644\u0645\u0636\u062E\u0627\u062A.", "PUMPMATCH");
  if (ruler && q.rulerDone !== true) return fail("\u062A\u0635\u0648\u064A\u0631 \u0645\u0633\u0637\u0631\u0629 \u0627\u0644\u0637\u0631\u062F \u0625\u062C\u0628\u0627\u0631\u064A \u0641\u064A \u0647\u0630\u0647 \u0627\u0644\u0641\u062A\u0631\u0629.", "RULER");
  let suction, discharge, lv;
  const mv = {};
  try {
    suction = numIn(q.suction, LIMS.suction, "\u0645\u0646\u0633\u0648\u0628 \u0627\u0644\u0633\u062D\u0628");
    discharge = numIn(q.discharge, LIMS.discharge, "\u0645\u0646\u0633\u0648\u0628 \u0627\u0644\u0637\u0631\u062F");
    lv = numIn(q.lv, LIMS.lv, "\u062C\u0647\u062F \u0627\u0644\u0645\u0646\u062E\u0641\u0636");
    MVG.forEach((g, i) => {
      if (g.some((p) => sel.includes(p))) mv[String(i + 1)] = numIn(q.mv && q.mv[i + 1], LIMS.mv, "\u062C\u0647\u062F \u0627\u0644\u0645\u062A\u0648\u0633\u0637 (\u0645\u0636\u062E\u0627\u062A " + g.join("\u060C ") + ")");
    });
  } catch (e) {
    return fail(e.message);
  }
  const b = writeBatch(db), sid = shiftInfo().id;
  b.set(lref, { hour: H, suction, discharge, mv, lv, pumps: sel, rulerDone: ruler, by: auth.currentUser.uid, byName: ME.name, shiftId: sid, measuredAt: now, opId: String(q.opId || ""), createdAt: now });
  b.set(sref("summary", "live"), buildSummary(Object.values(pumps), { suction, discharge, measuredAt: now }, now));
  await b.commit();
  return { ok: true, record: { at: now, hour: H, suction, discharge, pumps: sel, mv, lv, shift: sh || shiftInfo() } };
}
var TV = {
  x105: [
    { ch: "AI_VAL1", desc: "Motor NDE Vib", kind: "vib", lim: 6 },
    { ch: "AI_VAL2", desc: "Motor DE Vib", kind: "vib", lim: 6 },
    { ch: "AI_VAL3", desc: "Gearbox oil after cooling", pt: "A7", kind: "temp", lim: 70 },
    { ch: "AI_VAL4", desc: "Gearbox oil before cooling", pt: "A6", kind: "temp", lim: 75 },
    { ch: "AI_VAL5", desc: "Gearbox bearing Shaft 1.1", pt: "A8", kind: "temp", lim: 80 },
    { ch: "AI_VAL6", desc: "Shaft 1.2", pt: "A9", kind: "temp", lim: 80 },
    { ch: "AI_VAL7", desc: "Shaft 2.1", pt: "A10", kind: "temp", lim: 80 },
    { ch: "AI_VAL8", desc: "Shaft 2.2", pt: "A11", kind: "temp", lim: 80 }
  ],
  x110: [
    { ch: "AI_VAL1", desc: "Pump TB Vib", kind: "vib", lim: 6 },
    { ch: "AI_VAL3", desc: "Motor winding U", pt: "A1", kind: "temp", lim: 130 },
    { ch: "AI_VAL4", desc: "Motor winding V", pt: "A2", kind: "temp", lim: 130 },
    { ch: "AI_VAL5", desc: "Motor winding W", pt: "A3", kind: "temp", lim: 130 },
    { ch: "AI_VAL6", desc: "Motor bearing DE", pt: "A5", kind: "temp", lim: 110 },
    { ch: "AI_VAL7", desc: "Motor bearing NDE", pt: "A4", kind: "temp", lim: 110 },
    { ch: "AI_VAL8", desc: "Pump bearing/cooling TB", pt: "A12", kind: "temp", lim: 90 }
  ]
};
var TV_CUR = [150, 210];
var tvNum = (x, label) => {
  const s = String(x === void 0 || x === null ? "" : x).replace(/,/g, ".").trim();
  if (s === "") throw new Error("\u0627\u0643\u062A\u0628 " + label + ".");
  const n = Number(s);
  if (!isFinite(n) || !/^-?\d+(\.\d+)?$/.test(s) || Math.abs(n) > 1e5) throw new Error(label + ": \u0631\u0642\u0645 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D.");
  return n;
};
var tvValues = (src, screen) => {
  const o = {};
  TV[screen].forEach((c) => {
    o[c.ch] = tvNum(src && src[c.ch], screen.toUpperCase() + " - " + c.desc + (c.pt ? " " + c.pt : "") + " (" + c.ch + ")");
  });
  return o;
};
function tvAlarms(x105, x110, cur) {
  const a = [];
  [["x105", x105], ["x110", x110]].forEach(([sc, vals]) => TV[sc].forEach((c) => {
    const v = Number(vals[c.ch]);
    if (v >= c.lim) a.push({ screen: sc.toUpperCase(), point: c.pt || c.desc + " (" + c.ch + ")", value: v, limit: c.lim, kind: c.kind });
  }));
  if (cur < TV_CUR[0] || cur > TV_CUR[1]) a.push({ screen: "\u0627\u0644\u062A\u064A\u0627\u0631", point: "\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u062A\u064A\u0627\u0631", value: cur, limit: cur < TV_CUR[0] ? TV_CUR[0] : TV_CUR[1], kind: "current", note: cur < TV_CUR[0] ? "\u0623\u0642\u0644 \u0645\u0646 \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u0637\u0628\u064A\u0639\u064A (150 \u0625\u0644\u0649 210)" : "\u0623\u0639\u0644\u0649 \u0645\u0646 \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u0637\u0628\u064A\u0639\u064A (150 \u0625\u0644\u0649 210)" });
  return a;
}
var tvPublic = () => {
  const o = {};
  Object.keys(TV).forEach((s) => {
    o[s] = TV[s].map((c) => ({ ch: c.ch, desc: c.desc, pt: c.pt || "", kind: c.kind, lim: c.lim }));
  });
  return o;
};
async function thermState() {
  const now = Date.now(), tp = thermPeriod(now);
  const [ps, ts, als, sh] = await Promise.all([getDocs(scol("pumps")), getDocs(scol("days", tp.day, "thermal")), getDocs(query(scol("alarms"), where("date", "==", tp.day))), currentShift()]);
  const doneSet = /* @__PURE__ */ new Set();
  ts.forEach((d) => {
    const x = d.data();
    if (x.period === tp.idx) doneSet.add(x.pump);
  });
  const ac = {};
  als.forEach((d) => {
    const x = d.data();
    ac[x.pump] = (ac[x.pump] || 0) + 1;
  });
  const pumps = [];
  ps.forEach((d) => {
    const id = Number(d.id);
    if (d.data().status === "running") pumps.push({ id, done: doneSet.has(id), alarms: ac[id] || 0 });
  });
  pumps.sort((a, b) => a.id - b.id);
  return { ok: true, now, open: true, label: tp.label, endsAt: tp.end, nextLabel: pad((tp.idx * 2 + 2) % 24) + ":00", period: tp.idx, pumps, shift: sh || shiftInfo(), screens: tvPublic() };
}
async function thermSave(q) {
  const now = Date.now(), tp = thermPeriod(now), p = Number(q.pump);
  const sh = await currentShift();
  if (!isAdmin() && !sh) return fail("\u0633\u062C\u0651\u0644 \u0637\u0627\u0642\u0645 \u0627\u0644\u0648\u0631\u062F\u064A\u0629 \u0627\u0644\u0623\u0648\u0644.", "SHIFT");
  if (!(p >= 1 && p <= NP) || p !== Math.floor(p)) return fail("\u0631\u0642\u0645 \u0645\u0636\u062E\u0629 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D.");
  const pd = (await getDoc(sref("pumps", String(p)))).data();
  if (!pd || pd.status !== "running") return fail("\u0627\u0644\u0645\u0636\u062E\u0629 " + p + " \u0645\u062A\u0648\u0642\u0641\u0629. \u0644\u0627 \u064A\u062A\u0645 \u062A\u0633\u062C\u064A\u0644 \u0628\u064A\u0627\u0646\u0627\u062A \u0644\u0645\u0636\u062E\u0629 \u0645\u062A\u0648\u0642\u0641\u0629.", "STOPPED");
  const tref = sref("days", tp.day, "thermal", `${tp.idx}_${p}`);
  if ((await getDoc(tref)).exists()) return fail("\u062A\u0645 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u0645\u0636\u062E\u0629 " + p + " \u0641\u064A \u0647\u0630\u0647 \u0627\u0644\u0641\u062A\u0631\u0629 \u0628\u0627\u0644\u0641\u0639\u0644. \u0627\u0644\u062A\u0639\u062F\u064A\u0644 \u0628\u0639\u062F \u0627\u0644\u062D\u0641\u0638 \u0645\u0646 \u0627\u0644\u0645\u0633\u0624\u0648\u0644 \u0641\u0642\u0637.", "DUP");
  let x105, x110, cur;
  try {
    x105 = tvValues(q.x105, "x105");
    x110 = tvValues(q.x110, "x110");
    cur = tvNum(q.current, "\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u062A\u064A\u0627\u0631 (A)");
  } catch (e) {
    return fail(e.message);
  }
  const sources = { x105: q.src && q.src.x105 === "ocr" ? "ocr" : "manual", x110: q.src && q.src.x110 === "ocr" ? "ocr" : "manual" }, alarms = tvAlarms(x105, x110, cur), sid = shiftInfo().id;
  const b = writeBatch(db);
  b.set(tref, { period: tp.idx, pump: p, x105, x110, current: cur, sources, alarms, by: auth.currentUser.uid, byName: ME.name, shiftId: sid, measuredAt: now, opId: String(q.opId || ""), createdAt: now });
  alarms.forEach((a) => b.set(doc(scol("alarms")), { date: tp.day, time: fmt(now), period: tp.label, pump: p, ...a, note: a.note || "", shiftId: sid, user: ME.name, ts: now, by: auth.currentUser.uid }));
  await b.commit();
  return { ok: true, record: { id: `${tp.idx}_${p}`, pump: p, period: tp.label, alarms, x105, x110, current: cur } };
}
async function alarmsList() {
  const qs = await getDocs(query(scol("alarms"), orderBy("ts", "desc"), limit(150))), out = [];
  qs.forEach((d) => {
    const a = d.data();
    out.push({ date: a.date, time: a.time, period: a.period, pump: a.pump, point: a.point, screen: a.screen, value: a.value, limit: a.limit, kind: a.kind, user: a.user, note: a.note });
  });
  return { ok: true, alarms: out };
}
async function ocrCall(action, q) {
  if (!OCR_URL) return { ok: true, value: "", values: {}, noKey: true };
  try {
    const tok = await auth.currentUser.getIdToken();
    const r = await fetch(OCR_URL, { method: "POST", body: JSON.stringify({ ...q, action, idToken: tok }), redirect: "follow" });
    return await r.json();
  } catch (e) {
    return fail("\u0644\u0627 \u064A\u0648\u062C\u062F \u0627\u062A\u0635\u0627\u0644 \u0628\u0627\u0644\u0625\u0646\u062A\u0631\u0646\u062A.", "NET");
  }
}
async function readingGet(q) {
  const d = await getDoc(sref("days", String(q.date), "readings", `${Number(q.pump)}_${Number(q.slot)}`)), r = d.exists() ? d.data() : null;
  return { ok: true, exists: true, found: !!r, value: r ? r.value : null, valve: r ? r.valve ?? "" : null, name: r ? r.byName || "" : "" };
}
async function editReading(q) {
  const day = String(q.date), p = Number(q.pump), s = Number(q.slot), v = Number(q.value), reason = String(q.reason || "").trim();
  if (!reason) return fail("\u0627\u0643\u062A\u0628 \u0633\u0628\u0628 \u0627\u0644\u062A\u0639\u062F\u064A\u0644.");
  if (!isFinite(v) || q.value === "" || v < 0 || v > 15) return fail("\u0627\u0644\u0642\u064A\u0645\u0629 \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 \u0628\u064A\u0646 0.0 \u0648 15.0 \u0645\xB3/\u062B.");
  if (!(p >= 1 && p <= NP) || !(s >= 0 && s <= 5) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail("\u0628\u064A\u0627\u0646\u0627\u062A \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629.");
  const hasValve = q.valve !== void 0 && q.valve !== null && q.valve !== "", vl = hasValve ? Math.round(Number(q.valve) * 10) / 10 : null;
  if (hasValve && !(vl >= 0 && vl <= 100)) return fail("\u0646\u0633\u0628\u0629 \u0641\u062A\u062D \u0627\u0644\u0645\u062D\u0628\u0633 \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 \u0628\u064A\u0646 0 \u0648 100.");
  const rref = sref("days", day, "readings", `${p}_${s}`), ex = await getDoc(rref), now = Date.now(), b = writeBatch(db), uid = auth.currentUser.uid;
  if (ex.exists()) {
    const o = ex.data(), patch = { value: round2(v), source: "admin-edit", lastEditReason: reason, lastEditBy: uid, lastEditAt: now };
    if (hasValve) patch.valve = vl;
    b.update(rref, patch);
    audit(b, "\u062A\u0639\u062F\u064A\u0644 \u0642\u0631\u0627\u0621\u0629", `${day} - \u0645\u0636\u062E\u0629 ${p} - ${pad(s * 4)}:00 - ${o.value} \u2190 ${round2(v)}`, reason);
  } else {
    const tm = String(q.time || "").trim();
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(tm)) return fail("\u0627\u0643\u062A\u0628 \u0648\u0642\u062A \u0627\u0644\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0641\u0639\u0644\u064A (\u0633\u0627\u0639\u0629:\u062F\u0642\u064A\u0642\u0629) \u0639\u0634\u0627\u0646 \u0627\u0644\u0642\u0631\u0627\u0621\u0629 \u062A\u062A\u0636\u0627\u0641.");
    const [y, m, d] = day.split("-").map(Number), [hh, mm] = tm.split(":").map(Number), t = toMs(y, m, d, hh, mm);
    const lo = toMs(y, m, d, s * 4, 0), hi = toMs(y, m, d, s * 4 + 4, 0);
    if (t < lo || t >= hi) return fail("\u0648\u0642\u062A \u0627\u0644\u0642\u0631\u0627\u0621\u0629 \u0644\u0627\u0632\u0645 \u064A\u0643\u0648\u0646 \u062F\u0627\u062E\u0644 \u0641\u062A\u0631\u0629 \u0627\u0644\u062E\u0627\u0646\u0629 (" + pad(s * 4) + ":00 \u0644\u062D\u062F \u0642\u0628\u0644 " + pad((s * 4 + 4) % 24) + ":00).");
    if (t > now) return fail("\u0648\u0642\u062A \u0627\u0644\u0642\u0631\u0627\u0621\u0629 \u0644\u0627 \u064A\u0645\u0643\u0646 \u0623\u0646 \u064A\u0643\u0648\u0646 \u0641\u064A \u0627\u0644\u0645\u0633\u062A\u0642\u0628\u0644.");
    b.set(rref, { pump: p, slot: s, value: round2(v), valve: vl, measuredAt: t, by: uid, byName: ME.name, shiftId: "admin", source: "admin-add", opId: String(q.opId || ""), createdAt: now, lastEditReason: reason, lastEditBy: uid, lastEditAt: now });
    audit(b, "\u0625\u0636\u0627\u0641\u0629 \u0642\u0631\u0627\u0621\u0629", `${day} - \u0645\u0636\u062E\u0629 ${p} - ${pad(s * 4)}:00 \u2190 ${round2(v)}`, reason);
  }
  await b.commit();
  return { ok: true };
}
async function listLog() {
  const qs = await getDocs(query(scol("audit"), orderBy("at", "desc"), limit(100))), items = [];
  qs.forEach((d) => {
    const a = d.data();
    items.push({ time: fmt(a.at).slice(0, 16), name: a.name, action: a.action, details: a.details, reason: a.reason });
  });
  return { ok: true, items };
}
async function changePassword(q) {
  const oldPw = String(q.oldPassword || ""), n1 = String(q.newPassword || ""), n2 = String(q.newPassword2 || "");
  if (n1 !== n2) return fail("\u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u0627\u0644\u062C\u062F\u064A\u062F\u0629 \u063A\u064A\u0631 \u0645\u062A\u0637\u0627\u0628\u0642\u0629.");
  if (n1.length < 6) return fail("\u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u0627\u0644\u062C\u062F\u064A\u062F\u0629 \u0644\u0627\u0632\u0645 \u062A\u0643\u0648\u0646 6 \u062E\u0627\u0646\u0627\u062A \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644.");
  if (await sha256(oldPw) !== ME.adminProof) return fail("\u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u0627\u0644\u062D\u0627\u0644\u064A\u0629 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629.", "BADPW");
  const h = await sha256(n1), b = writeBatch(db);
  b.set(doc(db, "config", "adminGate"), { hash: h, stations: ME.stations, ver: Date.now() });
  b.update(doc(db, "users", auth.currentUser.uid), { adminProof: h });
  audit(b, "\u062A\u063A\u064A\u064A\u0631 \u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631", "\u0628\u0627\u0642\u064A \u0627\u0644\u0645\u0633\u0624\u0648\u0644\u064A\u0646 \u0644\u0627\u0632\u0645 \u064A\u0633\u062C\u0644\u0648\u0627 \u0628\u0627\u0644\u0643\u0644\u0645\u0629 \u0627\u0644\u062C\u062F\u064A\u062F\u0629", "");
  await b.commit();
  await loadMe();
  return { ok: true };
}
async function adminReauth(q) {
  try {
    await updateDoc(doc(db, "users", auth.currentUser.uid), { adminProof: await sha256(String(q.password || "")) });
  } catch (e) {
    return fail("\u0643\u0644\u0645\u0629 \u0627\u0644\u0633\u0631 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D\u0629.", "BADPW");
  }
  await loadMe();
  return meRes();
}
var esc = (x) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
var nfmt = (n, d = 0) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
function volumesFor(day, evByPump, readsByPump, statusNow, now) {
  const ds = dayStart(day), end = Math.min(now, nextDayStart(day)), per = {}, lists = [];
  let vol = 0, ms = 0;
  for (let i = 1; i <= NP; i++) {
    const e = (evByPump[i] || []).slice().sort((a, b) => a.at - b.at);
    if (!e.some((x) => x.at <= ds)) e.unshift({ at: ds - 1, type: day === dayKey(now) && statusNow[i] === "running" && !e.length ? "start" : "stop" });
    const iv = runIntervalsFor(ds, end, e), d = volumeDetail(iv, readsByPump[i] || []), run = iv.reduce((a, x) => a + (x[1] - x[0]), 0);
    per[i] = { vol: d.vol, ms: run };
    vol += d.vol;
    ms += run;
    lists.push(iv);
  }
  return { per, vol, ms, stationMs: unionMs(lists) };
}
async function loadEvents(fromMs, toMs_) {
  const es = await getDocs(query(scol("events"), where("at", ">=", fromMs), where("at", "<", toMs_))), by = {};
  es.forEach((d) => {
    const e = d.data();
    (by[e.pump] = by[e.pump] || []).push({ at: e.at, type: e.type });
  });
  return by;
}
async function loadReadings(day) {
  const rs = await getDocs(scol("days", day, "readings")), by = {}, cell = {};
  rs.forEach((d) => {
    const r = d.data();
    (by[r.pump] = by[r.pump] || []).push({ t: r.measuredAt, v: r.value });
    cell[`${r.pump}_${r.slot}`] = r;
  });
  return { by, cell };
}
var REP_CSS = "<style>@page{size:A4;margin:12mm}body{font-family:Tahoma,Arial,sans-serif;color:#10203f;margin:0;padding:16px;font-size:13px}h1{font-size:20px;margin:0}h2{font-size:15px;margin:18px 0 6px}.hd{background:#1a3a6e;color:#fff;padding:12px 16px;border-radius:8px;margin-bottom:12px}.hd small{display:block;opacity:.85;margin-top:4px}table{width:100%;border-collapse:collapse;margin-bottom:8px}th,td{border:1px solid #b9c3d3;padding:5px 6px;text-align:center}th{background:#e8eef8}tr:nth-child(even) td{background:#f6f8fc}.tot td{font-weight:700;background:#e8eef8!important}.k{display:flex;gap:10px;flex-wrap:wrap}.k div{flex:1;min-width:120px;border:1px solid #b9c3d3;border-radius:8px;padding:8px;text-align:center}.k b{display:block;font-size:18px}.nb{margin:10px 0}.nb button{font:inherit;padding:8px 18px}.ft{color:#667;font-size:11px;margin-top:10px}@media print{.nb{display:none}body{padding:0}}</style>";
var openHtml = (title, body) => ({ ok: true, url: URL.createObjectURL(new Blob(['<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + "</title>" + REP_CSS + '</head><body><div class="nb"><button onclick="window.print()">\u0637\u0628\u0627\u0639\u0629 / \u062D\u0641\u0638 PDF</button></div>' + body + "</body></html>"], { type: "text/html;charset=utf-8" })) });
async function dayReport() {
  const now = Date.now(), day = dayKey(now), ds = dayStart(day), ps = await getDocs(scol("pumps")), st = {};
  ps.forEach((d) => {
    st[d.id] = d.data().status;
  });
  const [evs, rd, lv, th, al] = await Promise.all([loadEvents(ds - 14 * 864e5, nextDayStart(day)), loadReadings(day), getDocs(scol("days", day, "levels")), getDocs(scol("days", day, "thermal")), getDocs(query(scol("alarms"), where("date", "==", day)))]);
  const V = volumesFor(day, evs, rd.by, st, now);
  let rows = "", tv = 0;
  for (let i = 1; i <= NP; i++) {
    let c = "";
    for (let k = 0; k < 6; k++) {
      const r = rd.cell[`${i}_${k}`];
      c += "<td>" + (r ? nfmt(r.value, 2) + (r.valve != null ? "<br><small>" + nfmt(r.valve, 0) + "%</small>" : "") : "-") + "</td>";
    }
    rows += `<tr><td>\u0645\u0636\u062E\u0629 ${i}</td>${c}<td>${nfmt(V.per[i].ms / 36e5, 2)}</td><td>${nfmt(V.per[i].vol)}</td></tr>`;
    tv += V.per[i].vol;
  }
  const L = [];
  lv.forEach((d) => L.push(d.data()));
  L.sort((a, b) => a.hour - b.hour);
  const lrows = L.map((x) => `<tr><td>${pad(x.hour)}:00</td><td>${nfmt(x.suction, 2)}</td><td>${nfmt(x.discharge, 2)}</td><td>${nfmt(x.lv, 1)}</td><td>${esc((x.pumps || []).join("\u060C "))}</td><td>${esc(x.byName)}</td></tr>`).join("");
  const A = [];
  al.forEach((d) => A.push(d.data()));
  A.sort((a, b) => a.ts - b.ts);
  const arows = A.map((x) => `<tr><td>${esc(String(x.time).slice(11, 16))}</td><td>${x.pump}</td><td>${esc(x.point)}</td><td>${esc(x.value)}</td><td>${esc(x.limit)}</td></tr>`).join("");
  return openHtml("\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u064A\u0648\u0645 " + day, `<div class="hd"><h1>HASSAN HUSSEIN For Contracting &amp; Supply \u2014 \u0645\u062D\u0637\u0629 5</h1><small>\u062A\u0642\u0631\u064A\u0631 \u064A\u0648\u0645 ${day} \xB7 \u0635\u062F\u0631 ${fmt(now).slice(0, 16)}</small></div>
  <div class="k"><div>\u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A\u0629<b>${nfmt(V.vol)} \u0645\xB3</b></div><div>\u0633\u0627\u0639\u0627\u062A \u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u0645\u062D\u0637\u0629<b>${nfmt(V.stationMs / 36e5, 2)}</b></div><div>\u0645\u062C\u0645\u0648\u0639 \u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0645\u0636\u062E\u0627\u062A<b>${nfmt(V.ms / 36e5, 2)}</b></div><div>\u062A\u0633\u062C\u064A\u0644\u0627\u062A \u0627\u0644\u062D\u0631\u0627\u0631\u0629<b>${th.size}</b></div><div>\u0627\u0644\u0625\u0646\u0630\u0627\u0631\u0627\u062A<b>${A.length}</b></div></div>
  <h2>\u0642\u0631\u0627\u0621\u0627\u062A \u0627\u0644\u062A\u0635\u0631\u0641 (\u0645\xB3/\u062B) \u0648\u0646\u0633\u0628\u0629 \u0627\u0644\u0645\u062D\u0628\u0633</h2><table><tr><th>\u0627\u0644\u0645\u0636\u062E\u0629</th>${[0, 4, 8, 12, 16, 20].map((h) => `<th>${pad(h)}:00</th>`).join("")}<th>\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644</th><th>\u0627\u0644\u0643\u0645\u064A\u0629 \u0645\xB3</th></tr>${rows}<tr class="tot"><td colspan="7">\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A</td><td>${nfmt(V.ms / 36e5, 2)}</td><td>${nfmt(tv)}</td></tr></table>
  <h2>\u0627\u0644\u0645\u0646\u0627\u0633\u064A\u0628 \u0648\u0627\u0644\u062C\u0647\u0648\u062F</h2>${lrows ? `<table><tr><th>\u0627\u0644\u0633\u0627\u0639\u0629</th><th>\u0627\u0644\u0633\u062D\u0628 (\u0645)</th><th>\u0627\u0644\u0637\u0631\u062F (\u0645)</th><th>\u062C\u0647\u062F \u0645\u0646\u062E\u0641\u0636 (\u0641\u0648\u0644\u062A)</th><th>\u0627\u0644\u0645\u0636\u062E\u0627\u062A \u0627\u0644\u0634\u063A\u0627\u0644\u0629</th><th>\u0627\u0644\u0645\u0633\u062C\u0651\u0644</th></tr>${lrows}</table>` : "<p>\u0644\u0627 \u062A\u0648\u062C\u062F \u062A\u0633\u062C\u064A\u0644\u0627\u062A.</p>"}
  <h2>\u0627\u0644\u0625\u0646\u0630\u0627\u0631\u0627\u062A</h2>${arows ? `<table><tr><th>\u0627\u0644\u0648\u0642\u062A</th><th>\u0627\u0644\u0645\u0636\u062E\u0629</th><th>\u0627\u0644\u0646\u0642\u0637\u0629</th><th>\u0627\u0644\u0642\u0631\u0627\u0621\u0629</th><th>\u0627\u0644\u062D\u062F</th></tr>${arows}</table>` : "<p>\u0644\u0627 \u062A\u0648\u062C\u062F \u0625\u0646\u0630\u0627\u0631\u0627\u062A.</p>"}
  <p class="ft">\u062D\u0627\u0644\u0629 \u0627\u0644\u0645\u0636\u062E\u0627\u062A \u0641\u064A \u0628\u062F\u0627\u064A\u0629 \u0627\u0644\u064A\u0648\u0645 \u0645\u062D\u0633\u0648\u0628\u0629 \u0645\u0646 \u0622\u062E\u0631 \u0639\u0645\u0644\u064A\u0629 \u062A\u0634\u063A\u064A\u0644/\u0641\u0635\u0644 \u062E\u0644\u0627\u0644 14 \u064A\u0648\u0645 \u0642\u0628\u0644\u0647.</p>`);
}
async function monthReport() {
  const now = Date.now(), cur = dayKey(now), y = Number(cur.slice(0, 4)), m = Number(cur.slice(5, 7)), pm = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`, nd = daysInMonth(pm);
  const first = pm + "-01", last = `${pm}-${pad(nd)}`, ps = await getDocs(scol("pumps")), st = {};
  ps.forEach((d) => {
    st[d.id] = d.data().status;
  });
  const evs = await loadEvents(dayStart(first) - 14 * 864e5, nextDayStart(last));
  const days = [];
  for (let d = 1; d <= nd; d++) days.push(`${pm}-${pad(d)}`);
  const reads = await Promise.all(days.map(loadReadings)), tot = { vol: 0, ms: 0, st: 0 }, pt = {};
  for (let i = 1; i <= NP; i++) pt[i] = { vol: 0, ms: 0 };
  let rows = "";
  days.forEach((day, k) => {
    const V = volumesFor(day, evs, reads[k].by, st, now);
    tot.vol += V.vol;
    tot.ms += V.ms;
    tot.st += V.stationMs;
    for (let i = 1; i <= NP; i++) {
      pt[i].vol += V.per[i].vol;
      pt[i].ms += V.per[i].ms;
    }
    rows += `<tr><td>${day}</td><td>${nfmt(V.vol)}</td><td>${nfmt(V.stationMs / 36e5, 2)}</td><td>${nfmt(V.ms / 36e5, 2)}</td></tr>`;
  });
  let prow = "";
  for (let i = 1; i <= NP; i++) prow += `<tr><td>\u0645\u0636\u062E\u0629 ${i}</td><td>${nfmt(pt[i].ms / 36e5, 2)}</td><td>${nfmt(pt[i].vol)}</td></tr>`;
  return openHtml("\u062A\u0642\u0631\u064A\u0631 \u0634\u0647\u0631 " + pm, `<div class="hd"><h1>HASSAN HUSSEIN For Contracting &amp; Supply \u2014 \u0645\u062D\u0637\u0629 5</h1><small>\u0627\u0644\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0634\u0647\u0631\u064A ${pm} \xB7 \u0635\u062F\u0631 ${fmt(now).slice(0, 16)}</small></div>
  <div class="k"><div>\u0625\u062C\u0645\u0627\u0644\u064A \u0627\u0644\u0643\u0645\u064A\u0629<b>${nfmt(tot.vol)} \u0645\xB3</b></div><div>\u0633\u0627\u0639\u0627\u062A \u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u0645\u062D\u0637\u0629<b>${nfmt(tot.st / 36e5, 1)}</b></div><div>\u0645\u062C\u0645\u0648\u0639 \u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0645\u0636\u062E\u0627\u062A<b>${nfmt(tot.ms / 36e5, 1)}</b></div></div>
  <h2>\u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u064A\u0648\u0645\u064A\u0629</h2><table><tr><th>\u0627\u0644\u064A\u0648\u0645</th><th>\u0627\u0644\u0643\u0645\u064A\u0629 \u0645\xB3</th><th>\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0645\u062D\u0637\u0629</th><th>\u0645\u062C\u0645\u0648\u0639 \u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0645\u0636\u062E\u0627\u062A</th></tr>${rows}<tr class="tot"><td>\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A</td><td>${nfmt(tot.vol)}</td><td>${nfmt(tot.st / 36e5, 2)}</td><td>${nfmt(tot.ms / 36e5, 2)}</td></tr></table>
  <h2>\u0625\u062C\u0645\u0627\u0644\u064A \u0643\u0644 \u0645\u0636\u062E\u0629</h2><table><tr><th>\u0627\u0644\u0645\u0636\u062E\u0629</th><th>\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644</th><th>\u0627\u0644\u0643\u0645\u064A\u0629 \u0645\xB3</th></tr>${prow}</table>
  <p class="ft">\u0627\u0644\u062A\u0642\u0631\u064A\u0631 \u0628\u064A\u0639\u0631\u0636 \u0622\u062E\u0631 \u0634\u0647\u0631 \u0645\u0643\u062A\u0645\u0644. \u0627\u0644\u0634\u0647\u0648\u0631 \u0627\u0644\u0644\u064A \u0642\u0628\u0644 \u0627\u0644\u062A\u062D\u0648\u064A\u0644 \u0644\u0640 Firebase \u0645\u0648\u062C\u0648\u062F\u0629 \u0641\u064A \u0627\u0644\u0623\u0631\u0634\u064A\u0641 \u0627\u0644\u0642\u062F\u064A\u0645 \u0639\u0644\u0649 \u062C\u0648\u062C\u0644 \u062F\u0631\u0627\u064A\u0641.</p>`);
}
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
    if (a === "adminReauth") return adminReauth(q);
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
        return levelsState();
      case "saveLevels":
        return saveLevels(q);
      case "thermState":
        return thermState();
      case "thermSave":
        return thermSave(q);
      case "alarmsList":
        return alarmsList();
      case "ocr":
        return ocrCall("ocr", { image: q.image });
      case "thermOcr":
        return ocrCall("thermOcr", { screen: q.screen, page: q.page, image: q.image });
      case "thermEdit":
        return fail("\u062A\u0639\u062F\u064A\u0644 \u0627\u0644\u062D\u0631\u0627\u0631\u0629 \u0645\u0646 \u0627\u0644\u062A\u0637\u0628\u064A\u0642 \u0644\u0633\u0647 \u0645\u0634 \u0645\u062A\u0627\u062D.");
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
        return listLog();
      case "changePassword":
        return changePassword(q);
      case "readingGet":
        return readingGet(q);
      case "editReading":
        return editReading(q);
      case "dayReport":
        return dayReport();
      case "monthReport":
        return monthReport();
      case "driveLinks":
        return fail("\u0627\u0644\u0623\u0631\u0634\u064A\u0641 \u0627\u0644\u0642\u062F\u064A\u0645 \u0644\u0633\u0647 \u0639\u0644\u0649 \u062C\u0648\u062C\u0644 \u062F\u0631\u0627\u064A\u0641 \u0632\u064A \u0645\u0627 \u0647\u0648. \u0627\u0644\u062A\u0642\u0627\u0631\u064A\u0631 \u0627\u0644\u062C\u062F\u064A\u062F\u0629 \u0628\u062A\u062A\u0648\u0644\u0651\u062F \u0645\u0646 \u0627\u0644\u062A\u0637\u0628\u064A\u0642 (\u0625\u0646\u0634\u0627\u0621 \u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u064A\u0648\u0645/\u0627\u0644\u0634\u0647\u0631).");
      case "shiftsList":
        return fail("\u063A\u064A\u0631 \u0645\u062A\u0627\u062D.");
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
