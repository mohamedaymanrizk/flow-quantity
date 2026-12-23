import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);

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
var prevDayKey = (key) => dayKey(dayStart(key) - 36e5);
var hhmm = (ms) => {
  const p = parts(ms);
  return `${pad(p.H)}:${pad(p.M)}`;
};
var fmt = (ms) => {
  const p = parts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.H)}:${pad(p.M)}:${pad(p.S)}`;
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

// public/lib/thermcfg.js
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

// public/lib/reports.js
var NP = 11;
var CO = "HASSAN HUSSEIN For Contracting & Supply";
var esc = (x) => String(x ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
var nfmt = (n, d = 0) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
var hmMs = (ms) => {
  const m = Math.max(0, Math.round((Number(ms) || 0) / 6e4));
  return pad(Math.floor(m / 60)) + ":" + pad(m % 60);
};
function volumesFor(day, evByPump, readsByPump, statusNow, now2) {
  const ds = dayStart(day), end = Math.min(now2, nextDayStart(day)), per = {}, lists = [];
  let vol = 0, ms = 0;
  for (let i = 1; i <= NP; i++) {
    const e = (evByPump[i] || []).slice().sort((a, b) => a.at - b.at);
    if (!e.some((x) => x.at <= ds)) e.unshift({ at: ds - 1, type: day === dayKey(now2) && statusNow[i] === "running" && !e.length ? "start" : "stop" });
    const iv = runIntervalsFor(ds, end, e), d = volumeDetail(iv, readsByPump[i] || []), run = iv.reduce((a, x) => a + (x[1] - x[0]), 0);
    per[i] = { vol: d.vol, ms: run };
    vol += d.vol;
    ms += run;
    lists.push(iv);
  }
  return { per, vol, ms, stationMs: unionMs(lists) };
}
var REP_CSS = "<style>body{font-family:Tahoma,Arial,sans-serif;color:#10203f;margin:0;padding:12px;font-size:13px;background:#d9dee8}h1{font-size:20px;margin:0}h2{font-size:15px;margin:18px 0 6px}.hd{background:#1a3a6e;color:#fff;padding:12px 16px;border-radius:8px;margin-bottom:12px}.hd small{display:block;opacity:.85;margin-top:4px}table{width:100%;border-collapse:collapse;margin-bottom:8px}th,td{border:1px solid #9aa7bd;padding:4px 5px;text-align:center}th{background:#e8eef8}tbody tr:nth-child(even) td{background:#f6f8fc}.tot td{font-weight:700;background:#e8eef8!important}.k{display:flex;gap:10px;flex-wrap:wrap}.k div{flex:1;min-width:120px;border:1px solid #b9c3d3;border-radius:8px;padding:8px;text-align:center}.k b{display:block;font-size:18px}.ft{color:#667;font-size:11px;margin-top:10px}tr{break-inside:avoid;page-break-inside:avoid}thead{display:table-header-group}.gh td{background:#dfe8f6!important;font-weight:700;font-size:12px;border-top:2px solid #1a3a6e;text-align:right}.dn{color:#1b7f4b;font-weight:700}.pg{box-sizing:border-box;position:relative;background:#fff;overflow:hidden;margin:0 auto 14px;padding:24px 30px 44px;box-shadow:0 1px 6px #0003}.pg.P{width:792px;height:1122px}.pg.L{width:1122px;height:792px}.pgb{display:flow-root}.pf{position:absolute;left:30px;right:30px;bottom:14px;font-size:11px;color:#667;display:flex;justify-content:space-between;border-top:1px solid #cfd6e4;padding-top:5px}.ph{display:flex;justify-content:space-between;align-items:center;background:#1a3a6e;color:#fff;border-radius:8px;padding:10px 16px;margin-bottom:10px}.ph .co{font-size:13px;opacity:.9}.ph .tt{font-size:20px;font-weight:700;margin-top:2px}.ph .pm{text-align:left}.ph .pm b{font-size:24px;display:block}.ph .pm span{font-size:13px;opacity:.9}table.sh{table-layout:fixed;font-size:10.5px;margin-bottom:6px}table.ltr{direction:ltr}table.sh th{overflow-wrap:anywhere}table.sh th{font-size:10px;line-height:1.25;padding:3px 2px;vertical-align:middle}table.sh td{height:24px;padding:2px 2px;font-size:12px}table.sh th.g{background:#cfdcf2;font-size:12px;font-weight:700}table.sh th small{display:block;color:#556;font-weight:400}table.sf{width:70%;margin-top:6px}table.sf th{width:22%}table.sf td{height:26px;padding:3px 6px;font-size:11.5px;white-space:pre-line}td.al{background:#ffff00;color:#c00000;font-weight:700}.mnt{background:#e67e22;color:#fff;font-weight:700;padding:2px 12px;border-radius:5px;font-size:14px}.mntb{margin:4px 0 6px;padding:6px 10px;border:2px solid #e67e22;color:#a04000;font-weight:700;text-align:center;border-radius:5px}.bad{color:#c0392b;font-weight:700}.mt{color:#8a96ab}.nt{font-size:11px;margin:4px 0}.nb{margin:0 auto 12px;max-width:1122px}.nb button,.nb a.b1{font:inherit;padding:9px 18px;background:#1a3a6e;color:#fff;border:0;border-radius:8px;margin-inline-end:8px;text-decoration:none;display:inline-block;margin-bottom:6px}.nb button.s{background:#e8eef8;color:#1a3a6e}.nb button:disabled{opacity:.6}#res{display:inline}#res small{display:block;color:#556;margin:2px 0}@page{size:A4 portrait;margin:0}@page L{size:A4 landscape;margin:0}.pg.L{page:L}@media print{body{background:#fff;padding:0}.nb{display:none}#rep{zoom:1!important}.pg{margin:0;box-shadow:none;break-after:page;page-break-after:always}}</style>";
var RT_JS = String.raw`(function(){
var rep=document.getElementById("rep"),SRC=rep.cloneNode(true),enc=function(s){return new TextEncoder().encode(s)};
function mk(o){var p=document.createElement("section");p.className="pg "+o;var b=document.createElement("div");b.className="pgb";p.appendChild(b);var f=document.createElement("div");f.className="pf";p.appendChild(f);return p}
function paginate(){
  if(rep.querySelector(".pg"))return;
  var o=document.body.getAttribute("data-o")||"P",blocks=[].slice.call(rep.children);rep.innerHTML="";
  var LIM=(o==="L"?792:1122)-24-48,cur=null;
  function np(){cur=mk(o);rep.appendChild(cur);return cur}
  function bd(){return cur.firstChild}
  function fits(){return bd().offsetHeight<=LIM}
  np();
  blocks.forEach(function(el){
    if(el.tagName==="TABLE"&&el.tBodies.length){
      var rows=[].slice.call(el.tBodies[0].rows);
      function shell(){var t=el.cloneNode(false);if(el.tHead)t.appendChild(el.tHead.cloneNode(true));t.appendChild(document.createElement("tbody"));return t}
      var t=shell();bd().appendChild(t);var placed=0;
      for(var i=0;i<rows.length;i++){
        var r=rows[i].cloneNode(true);t.tBodies[0].appendChild(r);
        if(!fits()){
          t.tBodies[0].removeChild(r);
          var moved=[];
          while(t.tBodies[0].lastChild&&t.tBodies[0].lastChild.classList.contains("gh")){moved.unshift(t.tBodies[0].lastChild);t.tBodies[0].removeChild(t.tBodies[0].lastChild)}
          if(!t.tBodies[0].rows.length){
            var prev=t.previousSibling;bd().removeChild(t);
            if(!bd().children.length&&!placed&&!moved.length&&i===0){bd().appendChild(t);t.tBodies[0].appendChild(r);placed++;continue}
            np();
            if(prev&&prev.nodeType===1&&/^H/.test(prev.tagName)&&cur.previousSibling.firstChild.lastChild===prev){bd().appendChild(prev)}
          } else np();
          t=shell();bd().appendChild(t);
          moved.forEach(function(m){t.tBodies[0].appendChild(m)});
          t.tBodies[0].appendChild(r);
        }
        placed++;
      }
    } else {
      bd().appendChild(el);
      if(!fits()&&bd().children.length>1){bd().removeChild(el);np();bd().appendChild(el)}
    }
  });
}
function number(){var ps=rep.querySelectorAll(".pg");[].forEach.call(ps,function(p,i){var f=p.querySelector(".pf");if(f)f.innerHTML="<span>HASSAN HUSSEIN For Contracting &amp; Supply — محطة 5</span><span>صفحة "+(i+1)+" من "+ps.length+"</span>"})}
function fit(){var p=rep.querySelector(".pg"),w=p&&p.classList.contains("L")?1122:792;rep.style.zoom=Math.min(1,(window.innerWidth-16)/w)}
function squeeze(){[].forEach.call(rep.querySelectorAll(".pg"),function(p){var b=p.querySelector(".pgb"),lim=(p.classList.contains("L")?792:1122)-24-48;b.style.zoom="";if(b.offsetHeight>lim)b.style.zoom=(lim/b.offsetHeight).toFixed(3)})}
paginate();squeeze();number();fit();window.addEventListener("resize",fit);
function csvT(c){return c.replace(/\s+/g," ").trim()}
window.makeCsv=function(){var out=[];SRC.querySelectorAll(".ct,h2,table").forEach(function(e){
  if(e.tagName!=="TABLE"){out.push([csvT(e.textContent)])}else{[].forEach.call(e.querySelectorAll("tr"),function(tr){var r=[];[].forEach.call(tr.children,function(c){r.push(csvT(c.textContent));for(var k=1;k<(c.colSpan||1);k++)r.push("")});out.push(r)});out.push([])}});
  var t=out.map(function(r){return r.map(function(c){return '"'+c.replace(/"/g,'""')+'"'}).join(",")}).join("\r\n");
  var b=new Blob(["\ufeff"+t],{type:"text/csv;charset=utf-8"}),a=document.createElement("a");a.href=URL.createObjectURL(b);a.download=(document.body.getAttribute("data-fn")||"report")+".csv";document.body.appendChild(a);a.click();setTimeout(function(){a.remove()},4000)};
function xt(n){var s="";(function w(e){[].forEach.call(e.childNodes,function(c){if(c.nodeType===3)s+=c.nodeValue;else if(c.nodeType===1){var t=c.tagName;if(t==="BR")s+="\n";else if(t==="SCRIPT"||t==="STYLE")return;else{var b=(t==="SMALL"||t==="DIV"||t==="P"||t==="H2");if(b&&s&&s.slice(-1)!=="\n")s+="\n";w(c);if(b&&t!=="SMALL")s+="\n"}}})})(n);return s.split("\n").map(function(l){return l.replace(/[ \t\u00a0]+/g," ").trim()}).filter(function(l){return l}).join("\n")}
var CT=(function(){var t=[];for(var n=0;n<256;n++){var c=n;for(var k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc(b){var c=0xFFFFFFFF;for(var i=0;i<b.length;i++)c=CT[(c^b[i])&255]^(c>>>8);return(c^0xFFFFFFFF)>>>0}
function u16(v){return[v&255,(v>>8)&255]}function u32(v){return[v&255,(v>>8)&255,(v>>16)&255,(v>>>24)&255]}
function zip(files){var out=[],cd=[],off=0;
  files.forEach(function(f){var nm=enc(f.n),cr=crc(f.d),h=[].concat(u32(0x04034b50),u16(20),u16(0x0800),u16(0),u16(0),u16(0x21),u32(cr),u32(f.d.length),u32(f.d.length),u16(nm.length),u16(0));
    out.push(new Uint8Array(h),nm,f.d);
    cd.push(new Uint8Array([].concat(u32(0x02014b50),u16(20),u16(20),u16(0x0800),u16(0),u16(0),u16(0x21),u32(cr),u32(f.d.length),u32(f.d.length),u16(nm.length),u16(0),u16(0),u16(0),u16(0),u32(0),u32(off))),nm);
    off+=h.length+nm.length+f.d.length});
  var cdl=0;cd.forEach(function(x){cdl+=x.length});
  var end=new Uint8Array([].concat(u32(0x06054b50),u16(0),u16(0),u16(files.length),u16(files.length),u32(cdl),u32(off),u16(0)));
  var all=out.concat(cd,[end]),tot=0;all.forEach(function(x){tot+=x.length});var r=new Uint8Array(tot),p=0;all.forEach(function(x){r.set(x,p);p+=x.length});return r}
function xe(s){return String(s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]}).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"")}
function cn(i){var s="";i++;while(i>0){var m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26)}return s}
var S_DEF=0,S_TITLE=1,S_SUB=2,S_H2=3,S_TH=4,S_THG=5,S_TD=6,S_AL=7,S_GH=8,S_TOT=9,S_TXT=10;
function tcols(t){var m=0;[].forEach.call(t.rows,function(r){var n=0;[].forEach.call(r.cells,function(c){n+=c.colSpan||1});if(n>m)m=n});return m}
function buildSheet(parts,ltr,land){
  var cells={},merges=[],hts={},wd=[],r=0,ncol=1;
  parts.forEach(function(p){[].forEach.call(p.querySelectorAll("table"),function(t){var n=tcols(t);if(n>ncol)ncol=n})});
  function put(R,C,v,s){(cells[R]=cells[R]||{})[C]={v:v,s:s}}
  function lines(v){return v?String(v).split("\n").length:1}
  function line(txt,s,h){if(!txt)return;put(r,0,txt,s);for(var c=1;c<ncol;c++)put(r,c,"",s);if(ncol>1)merges.push([r,0,r,ncol-1]);hts[r]=h||Math.max(18,lines(txt)*16+4);r++}
  function wid(C,len,cap){var w=Math.min(cap,len*1.25+3);if(!wd[C]||w>wd[C])wd[C]=w}
  function table(t){
    var tc=tcols(t),rev=ltr?!t.classList.contains("ltr"):t.classList.contains("ltr"),scale=tc<ncol?Math.floor(ncol/tc):1,occ={},R0=r,isSh=t.classList.contains("sh");
    [].forEach.call(t.rows,function(tr,ri){
      var c=0,maxl=1,isTh=tr.parentNode.tagName==="THEAD"||(tr.cells.length&&tr.cells[0].tagName==="TH"),gh=tr.classList.contains("gh"),tot=tr.classList.contains("tot");
      [].forEach.call(tr.cells,function(cell){
        while(occ[(r)+"_"+c])c++;
        var cs=cell.colSpan||1,rs=cell.rowSpan||1,txt=xt(cell),s=S_TD;
        if(cell.tagName==="TH")s=cell.classList.contains("g")?S_THG:S_TH;else if(cell.classList.contains("al"))s=S_AL;else if(gh)s=S_GH;else if(tot)s=S_TOT;
        var a=c*scale,b=(c+cs)*scale-1;if(scale>1&&c+cs>=tc)b=ncol-1;
        if(rev){if(scale>1){var a0=a;a=ncol-1-b;b=ncol-1-a0}else{var a1=a;a=tc-1-b;b=tc-1-a1}}
        for(var y=0;y<rs;y++)for(var x=0;x<cs;x++){occ[(r+y)+"_"+(c+x)]=1}
        for(var y2=0;y2<rs;y2++)for(var x2=a;x2<=b;x2++)put(r+y2,x2,(y2===0&&x2===a)?txt:"",s);
        if(b>a||rs>1)merges.push([r,a,r+rs-1,b]);
        if(cs===1&&rs===1&&scale===1&&txt){var ml=0;txt.split("\n").forEach(function(l){if(l.length>ml)ml=l.length});wid(a,cell.tagName==="TH"?Math.min(ml,13):ml,cell.tagName==="TH"?15:42)}
        var l=cell.tagName==="TH"&&cs===1?txt.split("\n").reduce(function(n,t2){return n+Math.max(1,Math.ceil(t2.length/13))},0):lines(txt);if(rs===1&&cs<=(scale>1?1:3)&&l>maxl&&!(gh))maxl=l;
        c+=cs});
      hts[r]=isTh?Math.max(24,maxl*13+8):Math.max(19,maxl*14+5);r++});
    return R0}
  parts.forEach(function(p,pi){
    var kids=p.classList&&p.classList.contains("pg")?p.querySelector(".pgb").children:p.children;
    [].forEach.call(kids,function(el){
      if(el.style&&el.style.display==="none")return;
      var cl=el.classList;
      if(cl.contains("ph")){var co=el.querySelector(".co"),tt=el.querySelector(".tt"),pm=el.querySelector(".pm");if(co)line(xt(co),S_SUB);if(tt)line(xt(tt),S_TITLE,26);if(pm)[].forEach.call(pm.children,function(x){line(xt(x),S_SUB)});r++}
      else if(cl.contains("hd")){var h1=el.querySelector("h1"),sm=el.querySelector("small");if(h1)line(xt(h1),S_TITLE,26);if(sm)line(xt(sm),S_SUB);r++}
      else if(cl.contains("k")){var ds=[].slice.call(el.children),n=ds.length||1,w=Math.max(1,Math.floor(ncol/n));ds.forEach(function(d,i){var b=d.querySelector("b"),val=b?xt(b):"",lab=xt(d).replace(val,"").trim(),a=i*w,z=i===n-1?ncol-1:a+w-1;if(a>ncol-1)return;for(var c=a;c<=z;c++){put(r,c,lab,S_THG);put(r+1,c,val,S_TOT)}if(z>a){merges.push([r,a,r,z]);merges.push([r+1,a,r+1,z])}});hts[r]=20;hts[r+1]=22;r+=3}
      else if(el.tagName==="H2"){line(xt(el),S_H2,22)}
      else if(el.tagName==="TABLE"){table(el);r++}
      else{var tx=xt(el);if(tx)line(tx,S_TXT)}
    });
    if(pi<parts.length-1)r++});
  var o='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"'+(ltr?"":' rightToLeft="1"')+' showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>';
  for(var c=0;c<ncol;c++)o+='<col min="'+(c+1)+'" max="'+(c+1)+'" width="'+(wd[c]?Math.max(7,wd[c]).toFixed(1):"11")+'" customWidth="1"/>';
  o+="</cols><sheetData>";
  Object.keys(cells).map(Number).sort(function(a,b){return a-b}).forEach(function(R){
    o+='<row r="'+(R+1)+'"'+(hts[R]?' ht="'+hts[R]+'" customHeight="1"':"")+">";
    Object.keys(cells[R]).map(Number).sort(function(a,b){return a-b}).forEach(function(C){var x=cells[R][C],ref=cn(C)+(R+1);
      if(x.v!==""&&/^-?\d+(\.\d+)?$/.test(x.v)&&x.v.length<15)o+='<c r="'+ref+'" s="'+x.s+'"><v>'+x.v+"</v></c>";
      else if(x.v!=="")o+='<c r="'+ref+'" s="'+x.s+'" t="inlineStr"><is><t xml:space="preserve">'+xe(x.v)+"</t></is></c>";
      else o+='<c r="'+ref+'" s="'+x.s+'"/>'});
    o+="</row>"});
  o+="</sheetData>";
  if(merges.length){o+='<mergeCells count="'+merges.length+'">';merges.forEach(function(m){o+='<mergeCell ref="'+cn(m[1])+(m[0]+1)+":"+cn(m[3])+(m[2]+1)+'"/>'});o+="</mergeCells>"}
  o+='<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="'+(land?"landscape":"portrait")+'" fitToWidth="1" fitToHeight="0"/></worksheet>';
  return o}
var STY='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="5"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFC00000"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FF1B3A6B"/><name val="Arial"/></font></fonts><fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1B3A6B"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDBE6F5"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFCFDCF2"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF8A96AB"/></left><right style="thin"><color rgb="FF8A96AB"/></right><top style="thin"><color rgb="FF8A96AB"/></top><bottom style="thin"><color rgb="FF8A96AB"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11">'
+'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
+'<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
+'<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
+'<xf numFmtId="0" fontId="1" fillId="6" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
+'<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
+'<xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
+'<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
+'<xf numFmtId="0" fontId="3" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
+'<xf numFmtId="0" fontId="1" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
+'<xf numFmtId="0" fontId="1" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
+'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
function sname(n,used){n=String(n||"التقرير").replace(/[\[\]:*?\/\\]/g," ").trim().slice(0,28)||"التقرير";var b=n,i=2;while(used[n.toLowerCase()]){n=b.slice(0,26)+" "+i++}used[n.toLowerCase()]=1;return n}
function buildXlsx(){
  var pgs=[].slice.call(SRC.querySelectorAll(".pg")),sheets=[],used={};
  if(pgs.length){var byN={},ord=[];pgs.forEach(function(p){var n=p.getAttribute("data-sn")||"التقرير";if(!byN[n]){byN[n]=[];ord.push(n)}byN[n].push(p)});
    ord.forEach(function(n){var ps=byN[n],ltr=!!ps[0].querySelector("table.ltr");sheets.push({n:sname(n,used),x:buildSheet(ps,ltr,ps[0].classList.contains("L"))})})}
  else{var ltr2=!!SRC.querySelector("table.ltr");sheets.push({n:sname(document.title.slice(0,28),used),x:buildSheet([SRC],ltr2,document.body.getAttribute("data-o")==="L")})}
  var F=[],ct='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    wb='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>',
    rl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
  sheets.forEach(function(s,i){var k=i+1;ct+='<Override PartName="/xl/worksheets/sheet'+k+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';wb+='<sheet name="'+xe(s.n)+'" sheetId="'+k+'" r:id="rId'+k+'"/>';rl+='<Relationship Id="rId'+k+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet'+k+'.xml"/>';F.push({n:"xl/worksheets/sheet"+k+".xml",d:enc(s.x)})});
  rl+='<Relationship Id="rId'+(sheets.length+1)+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
  F.unshift({n:"[Content_Types].xml",d:enc(ct+"</Types>")},{n:"_rels/.rels",d:enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')},{n:"xl/workbook.xml",d:enc(wb+"</sheets></workbook>")},{n:"xl/_rels/workbook.xml.rels",d:enc(rl)},{n:"xl/styles.xml",d:enc(STY)});
  return zip(F)}
window.makeXlsx=function(btn){
  var res=document.getElementById("res");res.innerHTML="";
  try{var name=(document.body.getAttribute("data-fn")||"report")+".xlsx",blob=new Blob([buildXlsx()],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),url=URL.createObjectURL(blob);
    var a=document.createElement("a");a.className="b1";a.href=url;a.download=name;a.textContent="⬇ اضغط هنا لحفظ ملف Excel";res.appendChild(a);
    var file=null;try{file=new File([blob],name,{type:blob.type})}catch(e){}
    if(file&&navigator.canShare&&navigator.canShare({files:[file]})){var s=document.createElement("button");s.className="s";s.textContent="مشاركة الملف";s.onclick=function(){navigator.share({files:[file],title:name}).catch(function(){})};res.appendChild(s)}
    var sm=document.createElement("small");sm.textContent="ملف Excel جاهز ("+Math.round(blob.size/1024)+" ك.ب).";res.appendChild(sm)}
  catch(e){res.innerHTML="<small>تعذّر تجهيز ملف Excel ("+(e&&e.message||e)+").</small>"}
};
var css=new XMLSerializer().serializeToString(document.querySelector("style"));
async function pageJpeg(p,W,H,SC){
  var c=p.cloneNode(true);c.style.cssText="margin:0;box-shadow:none";
  var inner='<div xmlns="http://www.w3.org/1999/xhtml" style="width:'+W+'px;height:'+H+'px;direction:rtl;font-family:Tahoma,Arial,sans-serif;color:#10203f;font-size:13px">'+css+new XMLSerializer().serializeToString(c)+"</div>";
  var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+" "+H+'"><rect width="100%" height="100%" fill="#fff"/><foreignObject x="0" y="0" width="'+W+'" height="'+H+'">'+inner+"</foreignObject></svg>";
  var img=new Image();await new Promise(function(ok,no){img.onload=ok;img.onerror=function(){no(new Error("render"))};img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg)});
  var cv=document.createElement("canvas");cv.width=W*SC;cv.height=H*SC;var cx=cv.getContext("2d");cx.fillStyle="#fff";cx.fillRect(0,0,cv.width,cv.height);cx.drawImage(img,0,0,cv.width,cv.height);
  var u=cv.toDataURL("image/jpeg",0.9),b=atob(u.split(",")[1]),a=new Uint8Array(b.length);for(var j=0;j<b.length;j++)a[j]=b.charCodeAt(j);return {d:a,w:cv.width,h:cv.height,L:W>H}
}
function buildPdf(jp){
  var parts=[],off=0,xr=[];function put(x){var b=typeof x==="string"?enc(x):x;parts.push(b);off+=b.length}
  function obj(n,x){xr[n]=off;put(n+" 0 obj\n"+x+"\nendobj\n")}
  put("%PDF-1.4\n");var kids=[];for(var q=0;q<jp.length;q++)kids.push((3+q*3)+" 0 R");
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");obj(2,"<< /Type /Pages /Count "+jp.length+" /Kids ["+kids.join(" ")+"] >>");
  for(var r=0;r<jp.length;r++){var pn=3+r*3,cn=pn+1,im=pn+2,w=jp[r].L?841.89:595.28,h=jp[r].L?595.28:841.89,ct="q "+w+" 0 0 "+h+" 0 0 cm /Im0 Do Q";
    obj(pn,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+w+" "+h+"] /Resources << /XObject << /Im0 "+im+" 0 R >> >> /Contents "+cn+" 0 R >>");
    obj(cn,"<< /Length "+ct.length+" >>\nstream\n"+ct+"\nendstream");
    xr[im]=off;put(im+" 0 obj\n<< /Type /XObject /Subtype /Image /Width "+jp[r].w+" /Height "+jp[r].h+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+jp[r].d.length+" >>\nstream\n");put(jp[r].d);put("\nendstream\nendobj\n")}
  var xs=off,n=3+jp.length*3;put("xref\n0 "+n+"\n0000000000 65535 f \n");
  for(var i=1;i<n;i++)put(("0000000000"+xr[i]).slice(-10)+" 00000 n \n");
  put("trailer\n<< /Size "+n+" /Root 1 0 R >>\nstartxref\n"+xs+"\n%%EOF");
  var tot=0;parts.forEach(function(p){tot+=p.length});var out=new Uint8Array(tot),o=0;parts.forEach(function(p){out.set(p,o);o+=p.length});return out
}
window.makePdf=async function(btn){
  var lbl=btn.textContent,res=document.getElementById("res");btn.disabled=true;res.innerHTML="";
  try{
    var ps=[].slice.call(rep.querySelectorAll(".pg")),jp=[];
    for(var i=0;i<ps.length;i++){btn.textContent="جاري التجهيز "+(i+1)+" من "+ps.length+"…";var L=ps[i].classList.contains("L");jp.push(await pageJpeg(ps[i],L?1122:792,L?792:1122,2))}
    var name=(document.body.getAttribute("data-fn")||"report")+".pdf",blob=new Blob([buildPdf(jp)],{type:"application/pdf"}),url=URL.createObjectURL(blob);
    var a=document.createElement("a");a.className="b1";a.href=url;a.download=name;a.textContent="⬇ اضغط هنا لحفظ الملف";res.appendChild(a);
    var file=null;try{file=new File([blob],name,{type:"application/pdf"})}catch(e){}
    if(file&&navigator.canShare&&navigator.canShare({files:[file]})){var s=document.createElement("button");s.className="s";s.textContent="مشاركة الملف";s.onclick=function(){navigator.share({files:[file],title:name}).catch(function(){})};res.appendChild(s)}
    var sm=document.createElement("small");sm.textContent="الملف جاهز ("+ps.length+" صفحة، "+Math.round(blob.size/1024)+" ك.ب). لو التنزيل وقف، استخدم «مشاركة الملف» أو «طباعة».";res.appendChild(sm);
  }catch(e){res.innerHTML="<small>تعذّر تجهيز الملف ("+(e&&e.message||e)+"). استخدم زر «طباعة» واختار حفظ PDF.</small>"}
  btn.disabled=false;btn.textContent=lbl
};
})();`;
function wrapHtml(title, body, o = {}) {
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + "</title>" + REP_CSS + '</head><body data-o="' + (o.o || "P") + '" data-fn="' + esc(o.fn || "Station5_Report") + '"><div class="nb"><button onclick="makePdf(this)">\u062A\u0646\u0632\u064A\u0644 PDF</button><button class="s" onclick="makeXlsx(this)">\u062A\u0646\u0632\u064A\u0644 Excel</button><button class="s" onclick="window.print()">\u0637\u0628\u0627\u0639\u0629</button><span id="res"></span></div><div id="rep">' + body + "</div><script>" + RT_JS + "</script></body></html>";
}
var pageL = (inner, sn) => '<section class="pg L"' + (sn ? ' data-sn="' + esc(sn) + '"' : "") + '><div class="pgb">' + inner + '</div><div class="pf"></div></section>';
var PH = (title, right) => `<div class="ph"><div><div class="co">${esc(CO)}</div><div class="tt">${esc(title)}</div></div><div class="pm">${right}</div></div>`;
var lst = (a) => a.filter(Boolean);
var opsOf = (s) => s ? Array.isArray(s.operators) ? s.operators.map((x) => String(x || "").trim()).filter(Boolean) : String(s.operators || "").split(/[،,\n]/).map((x) => x.trim()).filter(Boolean) : [];
var engOf = (s) => s ? String(s.engineer || "").trim() : "";
var uniq = (a) => a.filter((x, i) => a.indexOf(x) === i);
function shiftsTable(sh) {
  const M = sh && sh.M, E = sh && sh.E, P = sh && sh.prevE;
  const eng = (a) => uniq(lst(a.map(engOf))).map(esc).join("<br>") || '<span class="mt">\u2014</span>';
  const ops = (a) => uniq([].concat(...a.map(opsOf))).map(esc).join("<br>") || '<span class="mt">\u2014</span>';
  return `<table class="sf"><thead><tr><th>\u0627\u0644\u0648\u0631\u062F\u064A\u0629 \u0627\u0644\u0635\u0628\u0627\u062D\u064A\u0629</th><th>\u0627\u0644\u0648\u0631\u062F\u064A\u0629 \u0627\u0644\u0645\u0633\u0627\u0626\u064A\u0629</th></tr></thead><tbody><tr><td><b>\u0627\u0644\u0645\u0647\u0646\u062F\u0633:</b><br>${eng([M])}</td><td><b>\u0627\u0644\u0645\u0647\u0646\u062F\u0633:</b><br>${eng([E, P])}</td></tr><tr><td><b>\u0627\u0644\u0645\u0634\u063A\u0644\u0648\u0646:</b><br>${ops([M])}</td><td><b>\u0627\u0644\u0645\u0634\u063A\u0644\u0648\u0646:</b><br>${ops([E, P])}</td></tr></tbody></table>`;
}
var groupOf = (d) => /TB/i.test(d) ? 0 : /Motor/i.test(d) ? 1 : 2;
var GROUP_NAMES = ["Pump TB", "Motor", "Gearbox", "\u0627\u0644\u062A\u064A\u0627\u0631"];
function thermColumns() {
  const cols = [];
  [["x110", "X105"], ["x105", "X110"]].forEach(([k, nm]) => TV[k].forEach((c) => cols.push({ src: k, ch: c.ch, desc: c.desc, pt: c.pt, unit: c.kind === "vib" ? "mm/s" : "\xB0C", lim: c.lim, g: groupOf(c.desc), scr: nm })));
  cols.sort((a, b) => a.g - b.g);
  cols.push({ src: "cur", unit: "A", desc: "Motor current", g: 3, cur: true });
  return cols;
}
function thermRows(list) {
  const L = list.slice().sort((a, b) => a.measuredAt - b.measuredAt), rows = [];
  for (let w = 0; w < 12; w++) {
    const inW = L.filter((x) => {
      const h = Number(hhmm(x.measuredAt).slice(0, 2));
      return h >= w * 2 && h < w * 2 + 2;
    });
    if (inW.length) inW.forEach((x) => rows.push({ t: hhmm(x.measuredAt), x }));
    else rows.push({ t: pad(w * 2) + ":00", x: null });
  }
  return rows;
}
var ROWS_PER_PAGE = 14;
function maintMapFor(windows, day) {
  const a = dayStart(day), b = nextDayStart(day), m = {};
  (windows || []).forEach((w) => {
    const s = Number(w.entryAt || w.startAt || 0), e = w.endAt == null ? Infinity : Number(w.endAt);
    if (w.pump && s < b && e > a) m[w.pump] = true;
  });
  return m;
}
function thermDayHtml({ day, byPump, shifts, now: now2, maint }) {
  const cols = thermColumns(), ncol = cols.length;
  let n = 0, na = 0;
  Object.values(byPump).forEach((l) => l.forEach((x) => {
    n++;
    na += (x.alarms || []).length;
  }));
  const grp = [];
  cols.forEach((c) => {
    const l = grp[grp.length - 1];
    if (l && l.g === c.g) l.n++;
    else grp.push({ g: c.g, n: 1 });
  });
  const thead = `<thead><tr><th rowspan="2" style="width:58px">\u0627\u0644\u0648\u0642\u062A</th>${grp.map((g) => `<th class="g" colspan="${g.n}">${GROUP_NAMES[g.g]}</th>`).join("")}</tr><tr>${cols.map((c) => `<th>${c.cur ? "Current" : esc(c.desc)}${c.pt ? " (" + esc(c.pt) + ")" : ""}<small>${esc(c.unit)}</small></th>`).join("")}</tr></thead>`;
  const cellTd = (x, c) => {
    if (!x) return '<td><span class="mt">\u2014</span></td>';
    let v;
    if (c.cur) v = x.current;
    else v = (x[c.src] || {})[c.ch];
    if (v === void 0 || v === null || v === "") return '<td><span class="mt">\u2014</span></td>';
    const bad = c.cur ? Number(v) < TV_CUR[0] || Number(v) > TV_CUR[1] : Number(v) >= c.lim;
    return bad ? `<td class="al">${esc(v)}</td>` : `<td>${esc(v)}</td>`;
  };
  const sh = shiftsTable(shifts), pages = [];
  for (let i = 1; i <= NP; i++) {
    const L = byPump[i] || [], rows = thermRows(L);
    const chunks = [];
    for (let k = 0; k < rows.length; k += ROWS_PER_PAGE) chunks.push(rows.slice(k, k + ROWS_PER_PAGE));
    const notes = [];
    L.forEach((x) => (x.alarms || []).forEach((a) => {
      if (a.note) notes.push(`${hhmm(x.measuredAt)} \u2014 ${esc(a.point)}: ${esc(a.value)} \u2014 ${esc(a.note)}`);
    }));
    chunks.forEach((ch, ci) => {
      const body = ch.map((r) => `<tr><td><b>${r.t}</b></td>${cols.map((c) => cellTd(r.x, c)).join("")}</tr>`).join("");
      pages.push(pageL(PH("\u062A\u0642\u0631\u064A\u0631 \u062F\u0631\u062C\u0627\u062A \u0627\u0644\u062D\u0631\u0627\u0631\u0629 \u0648\u0627\u0644\u0627\u0647\u062A\u0632\u0627\u0632\u0627\u062A \u2013 \u0645\u062D\u0637\u0629 5", `<b>\u0645\u0636\u062E\u0629 ${i}</b>${(maint || {})[i] ? '<span class="mnt">\u062A\u062D\u062A \u0627\u0644\u0635\u064A\u0627\u0646\u0629</span>' : ""}<span>\u0627\u0644\u062A\u0627\u0631\u064A\u062E: ${esc(day)}${chunks.length > 1 ? " \xB7 \u062C\u0632\u0621 " + (ci + 1) + "/" + chunks.length : ""}</span>`) + `<div class="ct" style="display:none">\u0645\u0636\u062E\u0629 ${i} \xB7 ${esc(day)}</div>` + ((maint || {})[i] ? '<div class="mntb">\u26A0 \u0627\u0644\u0645\u0636\u062E\u0629 \u062A\u062D\u062A \u0627\u0644\u0635\u064A\u0627\u0646\u0629</div>' : "") + `<table class="sh ltr">${thead}<tbody>${body}</tbody></table>` + (ci === chunks.length - 1 && notes.length ? `<div class="nt"><b>\u0645\u0644\u0627\u062D\u0638\u0627\u062A:</b> ${notes.join(" &nbsp;|&nbsp; ")}</div>` : "") + sh, "\u0645\u0636\u062E\u0629 " + i));
    });
  }
  const meta = `<div style="display:none" class="ct">${esc(CO)} \u2014 \u062A\u0642\u0631\u064A\u0631 \u062F\u0631\u062C\u0627\u062A \u0627\u0644\u062D\u0631\u0627\u0631\u0629 \u0648\u0627\u0644\u0627\u0647\u062A\u0632\u0627\u0632\u0627\u062A \u2014 \u0645\u062D\u0637\u0629 5 \u2014 ${esc(day)} \u2014 \u0639\u062F\u062F \u0627\u0644\u062A\u0633\u062C\u064A\u0644\u0627\u062A ${n} \u2014 \u0642\u0631\u0627\u0621\u0627\u062A \u0641\u064A \u062D\u0627\u0644\u0629 \u0625\u0646\u0630\u0627\u0631 ${na}</div>`;
  return { html: wrapHtml("\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u062D\u0631\u0627\u0631\u0629 \u0648\u0627\u0644\u0627\u0647\u062A\u0632\u0627\u0632\u0627\u062A " + day, meta + pages.join(""), { o: "L", fn: `Station5_Temperature_Vibration_${day}` }), n, na };
}
function flowDayHtml({ day, V, cell, shifts, now: now2 }) {
  let rows = "", tv = 0;
  for (let i = 1; i <= NP; i++) {
    let c = "";
    for (let k2 = 0; k2 < 6; k2++) {
      const r = cell[`${i}_${k2}`];
      c += "<td>" + (r ? nfmt(r.value, 2) + '<br><small class="mt">\u0645\u062D\u0628\u0633 ' + (r.valve != null ? nfmt(r.valve, 0) + "%" : "\u2014") + " \xB7 " + fmt(r.measuredAt).slice(11, 16) + "</small>" : '<span class="mt">\u2014</span>') + "</td>";
    }
    rows += `<tr><td><b>\u0645\u0636\u062E\u0629 ${i}</b></td>${c}<td>${hmMs(V.per[i].ms)}</td><td>${nfmt(V.per[i].vol)}</td></tr>`;
    tv += V.per[i].vol;
  }
  const k = `<div class="k"><div>\u0627\u0644\u0643\u0645\u064A\u0629 \u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A\u0629<b>${nfmt(V.vol)} \u0645\xB3</b></div><div>\u0633\u0627\u0639\u0627\u062A \u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u0645\u062D\u0637\u0629<b>${hmMs(V.stationMs)}</b></div><div>\u0645\u062C\u0645\u0648\u0639 \u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0645\u0636\u062E\u0627\u062A<b>${hmMs(V.ms)}</b></div></div>`;
  const tbl = `<table class="sh" style="margin-top:8px"><thead><tr><th>\u0627\u0644\u0645\u0636\u062E\u0629</th>${[0, 4, 8, 12, 16, 20].map((h) => `<th>${pad(h)}:00<small>Flow \u0645\xB3/\u062B \xB7 \u0627\u0644\u0645\u062D\u0628\u0633 %</small></th>`).join("")}<th>\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644<small>\u0633\u0627\u0639\u0629:\u062F\u0642\u064A\u0642\u0629</small></th><th>\u0627\u0644\u0643\u0645\u064A\u0629<small>\u0645\xB3</small></th></tr></thead><tbody>${rows}<tr class="tot"><td colspan="7">\u0627\u0644\u0625\u062C\u0645\u0627\u0644\u064A</td><td>${hmMs(V.ms)}</td><td>${nfmt(tv)}</td></tr></tbody></table>`;
  const body = pageL(PH("\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0641\u0644\u0648 \u0648\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644 \u2013 \u0645\u062D\u0637\u0629 5", `<b>${esc(day)}</b><span>\u0635\u062F\u0631 ${esc(fmt(now2).slice(0, 16))}</span>`) + `<div class="ct" style="display:none">${esc(CO)} \u2014 \u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0641\u0644\u0648 \u0648\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644 \u2014 \u0645\u062D\u0637\u0629 5 \u2014 ${esc(day)}</div>` + k + tbl + shiftsTable(shifts), "\u0627\u0644\u0641\u0644\u0648 \u0648\u0627\u0644\u062A\u0634\u063A\u064A\u0644");
  return wrapHtml("\u062A\u0642\u0631\u064A\u0631 \u0627\u0644\u0641\u0644\u0648 \u0648\u0633\u0627\u0639\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644 " + day, body, { o: "L", fn: `Station5_Flow_OperatingHours_${day}` });
}

// server/core.mjs
var FOLDERS = { therm: "Station 5 - Temperature & Vibration Reports", flow: "Station 5 - Flow & Operating Hours Reports" };
var fileName = (kind, day) => kind === "therm" ? `Station5_Temperature_Vibration_${day}.pdf` : `Station5_Flow_OperatingHours_${day}.pdf`;
var MAX_LOOKBACK_DAYS = 14;
async function loadDay(store2, SID2, day, now2) {
  const base = `stations/${SID2}`, ds = dayStart(day), end = nextDayStart(day);
  const [th, rd, ev, ps, mw] = await Promise.all([store2.getDocs(`${base}/days/${day}/thermal`), store2.getDocs(`${base}/days/${day}/readings`), store2.getDocs(`${base}/events`, [["at", ">=", ds - 14 * 864e5], ["at", "<", end]]), store2.getDocs(`${base}/pumps`), store2.getDocs(`${base}/maintWindows`).catch(() => [])]);
  const thermBy = {};
  th.forEach((d) => {
    const x = d.data;
    (thermBy[x.pump] = thermBy[x.pump] || []).push(x);
  });
  const readsBy = {}, cell = {};
  rd.forEach((d) => {
    const r = d.data;
    (readsBy[r.pump] = readsBy[r.pump] || []).push({ t: r.measuredAt, v: r.value });
    cell[`${r.pump}_${r.slot}`] = r;
  });
  const evBy = {};
  ev.forEach((d) => {
    const e = d.data;
    (evBy[e.pump] = evBy[e.pump] || []).push({ at: e.at, type: e.type });
  });
  const st = {};
  ps.forEach((d) => {
    st[d.id] = d.data.status;
  });
  const one = async (id) => {
    const d = await store2.getDoc(`${base}/shifts/${id}`);
    return d ? d : null;
  };
  const [M, E, prevE] = await Promise.all([one(`${SID2}_${day}_M`), one(`${SID2}_${day}_E`), one(`${SID2}_${prevDayKey(day)}_E`)]);
  const asOf = Math.min(now2, end);
  return { day, maint: maintMapFor(mw.map((x) => x.data), day), thermBy, cell, V: volumesFor(day, evBy, readsBy, st, asOf), shifts: { M, E, prevE }, asOf, hasData: th.length > 0 || rd.length > 0 || ev.length > 0 };
}
function buildHtml(kind, d) {
  return kind === "therm" ? thermDayHtml({ day: d.day, byPump: d.thermBy, shifts: d.shifts, now: d.asOf, maint: d.maint }).html : flowDayHtml({ day: d.day, V: d.V, cell: d.cell, shifts: d.shifts, now: d.asOf });
}
async function planArchive(store2, SID2, now2) {
  const today = dayKey(now2), out = [];
  let d = prevDayKey(today);
  const cfg = await store2.getDoc(`stations/${SID2}/config/archive`), startDay = cfg && cfg.startDay;
  for (let i = 0; i < MAX_LOOKBACK_DAYS; i++, d = prevDayKey(d)) {
    if (startDay && d < startDay) break;
    const st = await store2.getDoc(`stations/${SID2}/archive/${d}`) || {};
    const need = ["therm", "flow"].filter((k) => !(st[k] && st[k].done));
    if (need.length) out.push({ day: d, need });
  }
  return out.reverse();
}
async function runArchive({ store: store2, SID: SID2, now: now2, render, upload, log: log2 = () => {
} }) {
  const plan = await planArchive(store2, SID2, now2), result = [];
  for (const { day, need } of plan) {
    const d = await loadDay(store2, SID2, day, now2), ref = `stations/${SID2}/archive/${day}`;
    for (const kind of need) {
      const rec = { done: false };
      try {
        if (!d.hasData) {
          await store2.setDoc(ref, { [kind]: { done: true, empty: true, at: now2 } }, true);
          result.push({ day, kind, empty: true });
          continue;
        }
        const pdf = await render(buildHtml(kind, d), "landscape");
        if (!pdf || pdf.length < 1e3) throw new Error("\u0645\u0644\u0641 PDF \u0641\u0627\u0636\u064A");
        const r = await upload({ folder: FOLDERS[kind], name: fileName(kind, day), pdf });
        if (!r || !r.ok || !r.id || r.size != null && r.size < 1e3) throw new Error("\u0641\u0634\u0644 \u0627\u0644\u062A\u0623\u0643\u062F \u0645\u0646 \u0627\u0644\u0631\u0641\u0639: " + JSON.stringify(r || {}).slice(0, 120));
        await store2.setDoc(ref, { [kind]: { done: true, fileId: r.id, existed: !!r.existed, size: r.size || pdf.length, at: now2 } }, true);
        result.push({ day, kind, ok: true, existed: !!r.existed });
        log2(`\u2714 ${fileName(kind, day)}${r.existed ? " (\u0645\u0648\u062C\u0648\u062F \u0645\u0646 \u0642\u0628\u0644)" : ""}`);
      } catch (e) {
        const prev = (await store2.getDoc(ref) || {})[kind] || {};
        await store2.setDoc(ref, { [kind]: { done: false, attempts: (prev.attempts || 0) + 1, lastError: String(e.message || e).slice(0, 200), at: now2 } }, true);
        result.push({ day, kind, ok: false, error: String(e.message || e) });
        log2(`\u2718 ${fileName(kind, day)}: ${e.message || e}`);
      }
    }
  }
  return result;
}
function dueNotices(now2) {
  const p = parts(now2), day = dayKey(now2), out = [];
  if (p.M >= 25) return out;
  out.push({ id: `lv_${day}_${pad(p.H)}`, title: "\u0627\u0644\u0645\u0646\u0627\u0633\u064A\u0628 \u0648\u0627\u0644\u062C\u0647\u0648\u062F", body: "\u0645\u0648\u0639\u062F \u062A\u062D\u062F\u064A\u062B \u0627\u0644\u0645\u0646\u0627\u0633\u064A\u0628 \u0648\u0627\u0644\u062C\u0647\u0648\u062F (\u0643\u0644 \u0633\u0627\u0639\u0629)." });
  if (p.H % 2 === 0) out.push({ id: `th_${day}_${pad(p.H)}`, title: "\u0627\u0644\u062D\u0631\u0627\u0631\u0629 \u0648\u0627\u0644\u0627\u0647\u062A\u0632\u0627\u0632\u0627\u062A", body: "\u0645\u0648\u0639\u062F \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062D\u0631\u0627\u0631\u0629 \u0648\u0627\u0644\u0627\u0647\u062A\u0632\u0627\u0632\u0627\u062A \u0648\u0627\u0644\u062A\u064A\u0627\u0631 (\u0643\u0644 \u0633\u0627\u0639\u062A\u064A\u0646)." });
  if (p.H % 4 === 0) out.push({ id: `fl_${day}_${pad(p.H)}`, title: "\u0642\u0631\u0627\u0621\u0627\u062A \u0627\u0644\u0645\u0636\u062E\u0627\u062A", body: "\u0645\u0648\u0639\u062F \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062A\u0635\u0631\u0641 \u0648\u0641\u062A\u062D \u0627\u0644\u0645\u062D\u0628\u0633 (\u0643\u0644 4 \u0633\u0627\u0639\u0627\u062A). \u0633\u062C\u0651\u0644 \u0642\u0631\u0627\u0621\u0629 \u0643\u0644 \u0645\u0636\u062E\u0629 \u0634\u063A\u0627\u0644\u0629." });
  return out;
}
async function runPush({ store: store2, SID: SID2, now: now2, messaging, log: log2 = () => {
} }) {
  const sent = [];
  for (const n of dueNotices(now2)) {
    const mark = `stations/${SID2}/notifState/${n.id}`;
    if (!await store2.createDoc(mark, { at: now2, title: n.title })) continue;
    const toks = await store2.getDocs(`stations/${SID2}/pushTokens`), okTok = [];
    for (const t of toks) {
      const u = await store2.getDoc(`users/${t.data.uid}`);
      if (u && u.status === "approved" && (u.role === "admin" || u.role === "operator")) okTok.push(t);
    }
    if (!okTok.length) {
      log2(`\u0644\u0627 \u062A\u0648\u062C\u062F \u0623\u062C\u0647\u0632\u0629 \u0645\u0633\u062C\u0651\u0644\u0629 (${n.id})`);
      continue;
    }
    const r = await messaging.send(okTok.map((t) => t.data.token), { title: n.title, body: n.body, tag: n.id });
    for (const bad of r.invalid || []) {
      const t = okTok.find((x) => x.data.token === bad);
      if (t) await store2.delDoc(`stations/${SID2}/pushTokens/${t.id}`);
    }
    sent.push({ id: n.id, devices: okTok.length, invalid: (r.invalid || []).length });
    log2(`\u{1F4E3} ${n.id} \u2192 ${okTok.length} \u062C\u0647\u0627\u0632`);
  }
  return sent;
}

// server/main.mjs
import fs from "node:fs";
var SID = process.env.STATION_ID || "HH";
var mode = process.argv[2] || "all";
var sa = process.env.FIREBASE_SERVICE_ACCOUNT;
if (!sa) {
  console.error("FIREBASE_SERVICE_ACCOUNT \u0645\u0634 \u0645\u0636\u0627\u0641 \u0641\u064A GitHub Secrets.");
  process.exit(2);
}
var admin = (await import("firebase-admin")).default;
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
var fs_ = admin.firestore();
var now = Date.now();
var wrap = (d) => ({ id: d.id, data: d.data() });
var store = {
  async getDocs(path, where) {
    let q = fs_.collection(path);
    for (const w of where || []) q = q.where(w[0], w[1], w[2]);
    const s = await q.get();
    return s.docs.map(wrap);
  },
  async getDoc(path) {
    const d = await fs_.doc(path).get();
    return d.exists ? d.data() : null;
  },
  async setDoc(path, data, merge) {
    await fs_.doc(path).set(data, { merge: !!merge });
  },
  async createDoc(path, data) {
    try {
      await fs_.doc(path).create(data);
      return true;
    } catch (e) {
      if (e.code === 6) return false;
      throw e;
    }
  },
  async delDoc(path) {
    await fs_.doc(path).delete();
  }
};
var log = (m) => console.log(m);
var failed = false;
if (mode === "plan") {
  const plan = await planArchive(store, SID, now);
  console.log("\u0623\u064A\u0627\u0645 \u0645\u062D\u062A\u0627\u062C\u0629 \u0623\u0631\u0634\u0641\u0629:", JSON.stringify(plan));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `archive=${plan.length ? "true" : "false"}
`);
}
if (mode === "push" || mode === "all") {
  const messaging = { async send(tokens, n) {
    const r = await admin.messaging().sendEachForMulticast({ tokens, data: { title: n.title, body: n.body, tag: n.tag }, webpush: { headers: { Urgency: "high", TTL: "3600" } } });
    const invalid = [];
    r.responses.forEach((x, i) => {
      if (!x.success && /registration-token-not-registered|invalid-argument|invalid-registration/.test(x.error && x.error.code || "")) invalid.push(tokens[i]);
    });
    return { invalid };
  } };
  await runPush({ store, SID, now, messaging, log });
}
if (mode === "archive" || mode === "all") {
  const url = process.env.DRIVE_UPLOAD_URL, key = process.env.DRIVE_UPLOAD_KEY;
  if (!url || !key) {
    console.error("DRIVE_UPLOAD_URL / DRIVE_UPLOAD_KEY \u0645\u0634 \u0645\u0636\u0627\u0641\u064A\u0646 \u0641\u064A GitHub Secrets.");
    process.exit(2);
  }
  const { chromium } = await import("playwright");
  const br = await chromium.launch();
  const render = async (html) => {
    const p = await br.newPage({ viewport: { width: 1200, height: 900 } });
    await p.setContent(html, { waitUntil: "load" });
    await p.emulateMedia({ media: "print" });
    await p.waitForTimeout(300);
    const pdf = await p.pdf({ preferCSSPageSize: true, printBackground: true });
    await p.close();
    return pdf;
  };
  const upload = async ({ folder, name, pdf }) => {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "text/plain;charset=utf-8" }, body: JSON.stringify({ key, folder, name, data: Buffer.from(pdf).toString("base64") }), redirect: "follow" });
    const t = await res.text();
    try {
      return JSON.parse(t);
    } catch (e) {
      return { ok: false, error: t.slice(0, 120) };
    }
  };
  const r = await runArchive({ store, SID, now, render, upload, log });
  await br.close();
  if (r.some((x) => x.ok === false)) failed = true;
}
process.exit(failed ? 1 : 0);
