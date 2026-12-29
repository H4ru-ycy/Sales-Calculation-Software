(function(){
"use strict";

/* ---------- storage (アプリ内→localStorage→メモリ) ---------- */
var mem = {};
var backend = (function(){
  try{ if(typeof window.storage !== "undefined" && window.storage) return "app"; }catch(e){}
  try{ localStorage.setItem("__t","1"); localStorage.removeItem("__t"); return "local"; }catch(e){}
  return "mem";
})();
var hasStore = backend === "app";
async function sget(k){
  try{
    if(backend === "app"){ var r = await window.storage.get(k); return r ? JSON.parse(r.value) : null; }
    if(backend === "local"){ var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; }
  }catch(e){}
  return mem[k] !== undefined ? mem[k] : null;
}
async function sset(k,v){
  try{
    if(backend === "app"){ await window.storage.set(k, JSON.stringify(v)); return true; }
    if(backend === "local"){ localStorage.setItem(k, JSON.stringify(v)); return true; }
  }catch(e){ mem[k]=v; return false; }
  mem[k]=v; return true;
}
async function sdel(k){
  try{
    if(backend === "app"){ await window.storage.delete(k); }
    else if(backend === "local"){ localStorage.removeItem(k); }
  }catch(e){}
  delete mem[k];
}
/* 同期保存（ページを閉じる直前の保険用） */
function ssetSync(k,v){
  try{ if(backend === "local"){ localStorage.setItem(k, JSON.stringify(v)); return; } }catch(e){}
  mem[k]=v;
}

var IDX = "sales:index";
var LAST = "sales:lastOpen";
var KEY = function(id){ return "sales:session:" + id; };

/* ---------- state ---------- */
var index = [];
var sess = null;
var selId = null;
var lastTotal = 0;

/* ---------- utils ---------- */
var $ = function(id){ return document.getElementById(id); };
var yen = function(n){ return "¥" + Number(n||0).toLocaleString("ja-JP"); };
function esc(s){ return String(s).replace(/[&<>"]/g, function(c){
  return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]; }); }
function todayISO(){
  var d = new Date(), p = function(x){ return String(x).padStart(2,"0"); };
  return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate());
}
function fmtDate(iso){
  if(!iso) return "";
  var p = iso.split("-");
  return p.length===3 ? (p[1]*1)+"/"+(p[2]*1) : iso;
}
function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,7); }
var toastT;
function toast(msg){
  var t = $("toast"); t.textContent = msg; t.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(function(){ t.classList.remove("on"); }, 1800);
}
function total(s){
  return (s.items||[]).reduce(function(a,i){ return a + i.price * i.qty; }, 0);
}
function count(s){
  return (s.items||[]).reduce(function(a,i){ return a + i.qty; }, 0);
}

/* ---------- home ---------- */
async function loadIndex(){
  index = (await sget(IDX)) || [];
  renderHome();
  (await allSessions()).forEach(function(s){ if(s.hn && !s.locked) (s.items||[]).forEach(function(it){ if(it.hw) hnLive[it.hw] = true; }); });
  var lastId = await sget(LAST);
  if(lastId){
    var s = await sget(KEY(lastId));
    if(s && !s.locked){ openEditor(s); return; }
    sdel(LAST);
  }
}
function renderHome(){
  var list = $("fileList");
  $("fileCount").textContent = index.length ? index.length + "件" : "";
  if(!index.length){
    list.innerHTML = '<li class="empty">まだファイルがありません。<br>上のフォームから作成してください。</li>';
    return;
  }
  var sorted = index.slice().sort(function(a,b){
    return (b.date||"").localeCompare(a.date||"") || b.createdAt - a.createdAt;
  });
  list.innerHTML = sorted.map(function(f){
    return '<li><button class="filecard" data-open="'+f.id+'">'+
      '<div class="fmeta">'+
        '<div class="fname">'+
          '<span class="badge '+(f.locked?"done":"open")+'">'+(f.locked?"記録済":"作成中")+'</span>'+
          esc(f.name)+
        '</div>'+
        '<div class="fsub num">'+esc(f.date||"日付なし")+'</div>'+
      '</div>'+
      '<div class="ftotal num">'+yen(f.total)+'</div>'+
    '</button></li>';
  }).join("");
}

/* ---------- editor ---------- */
function openEditor(s){
  sess = s; selId = null; lastTotal = -1;
  sset(LAST, s.id);
  $("home").classList.add("hidden");
  $("inventory").classList.add("hidden");
  $("utility").classList.add("hidden");
  $("tabbar").classList.remove("hidden");
  Array.prototype.forEach.call(document.querySelectorAll(".tab"), function(t){
    t.classList.toggle("on", t.dataset.view === "home");
  });
  document.body.classList.add("in-editor");
  curView = "editor";
  measureTabbar();
  $("editor").classList.remove("hidden");
  $("footer").classList.remove("hidden");
  $("sessTitle").textContent = s.name;
  $("sessDate").textContent = s.date || "";
  $("lockBanner").classList.toggle("hidden", !s.locked);
  $("addPanel").classList.toggle("hidden", !!s.locked);
  $("footer").classList.toggle("locked", !!s.locked);
  $("finishBtn").disabled = !!s.locked;
  $("finishBtn").textContent = s.locked ? "記録済み" : "終了する";
  $("totLabel").textContent = s.locked ? "会計数" : "売上";
  $("curLabel").textContent = s.locked ? "売上合計" : "今の会計";
  if(!s.checkoutBase) s.checkoutBase = {};
  updateCheckoutBtn();
  renderRec();
  setItemKind("");
  renderItems(); renderTotal();
  extPush();
  window.scrollTo(0,0);
}
function backHome(){
  sess = null; selId = null; curView = "home";
  clearInterval(recTimer); recTimer = null;
  sdel(LAST);
  $("editor").classList.add("hidden");
  $("footer").classList.add("hidden");
  showView("home");
  renderHome();
}
/* ---------- タブ / ビュー切替 ---------- */
var curView = "home";
function measureTabbar(){
  requestAnimationFrame(function(){
    var h = $("tabbar").offsetHeight;
    if(h) document.documentElement.style.setProperty("--tab-h", h + "px");
  });
}
window.addEventListener("resize", measureTabbar);
function showView(name){
  // ファイルを開いたまま他のタブへ移って「計算」に戻ったら、そのファイルの計算画面へ
  if(name === "home" && sess){ if(curView !== "editor") openEditor(sess); return; }
  document.body.classList.remove("in-editor");
  curView = name;
  $("editor").classList.add("hidden");
  $("footer").classList.add("hidden");
  ["home","inventory","utility"].forEach(function(v){
    $(v).classList.toggle("hidden", v !== name);
  });
  $("tabbar").classList.remove("hidden");
  Array.prototype.forEach.call(document.querySelectorAll(".tab"), function(t){
    t.classList.toggle("on", t.dataset.view === name);
  });
  if(name === "inventory") renderInventory();
  if(name === "utility") refreshExtUI();
  window.scrollTo(0,0);
}
document.addEventListener("click", function(e){
  var tab = e.target.closest(".tab[data-view]");
  if(tab){ showView(tab.dataset.view); }
});
/* 会計済み（売上に入っている）の商品か。売上の記録を守るため、該当する商品は削除させない */
function hasSold(id){
  if(sess.checkoutBase && sess.checkoutBase[id] > 0) return true;
  return (sess.checkouts||[]).some(function(c){ return (c.items||[]).some(function(x){ return x.id === id; }); });
}
function renderItems(){
  var el = $("itemList");
  hnBar();
  if(!sess.items.length){
    el.innerHTML = '<div class="empty">'+(sess.locked
      ? "商品が登録されないまま記録されました。"
      : sess.hn ? "このイベントに出す作品がまだありません。<br>頒布ノートの「在庫」→「イベントに出す」で選ぶと、ここに出ます。"
      : "商品がまだありません。<br>上のフォームから追加してください。")+'</div>';
    return;
  }
  el.innerHTML = sess.items.map(function(it){
    var sel = it.id === selId && !sess.locked;
    // 取り込んだ商品（invId付き）は在庫管理ストアの在庫を正として表示
    var linked = it.invId ? inventory.find(function(x){ return x.id === it.invId; }) : null;
    var hasStock, left, out, stockTxt;
    if(it.hw){
      // 頒布ノートの作品：記録より多く売れても、手元にあれば会計を続けられる
      hasStock = !it.off; left = hnLeft(sess, it); out = false;
      stockTxt = it.off ? '<span class="stock none">いまは出していません</span>'
        : '<span class="stock'+(left<=0?" out":(left<=3?" low":""))+'">在庫 <b class="num">'+left+'</b></span>';
    } else if(linked && typeof linked.stock === "number"){
      hasStock = true; left = linked.stock; out = left <= 0;
      stockTxt = '<span class="stock'+(out?" out":(left<=3?" low":""))+'">在庫 <b class="num">'+left+'</b></span>';
    } else if(!linked && typeof it.stock === "number"){
      hasStock = true; left = it.stock - it.qty; out = left <= 0;
      stockTxt = '<span class="stock'+(out?" out":(left<=3?" low":""))+'">在庫 <b class="num">'+left+'</b> / '+it.stock+'</span>';
    } else {
      hasStock = false; left = null; out = false;
      stockTxt = '<span class="stock none">在庫管理なし</span>';
    }
    // 商品カードの個数・金額は「今の会計（1会計分）」を表示。確定後はリセットされる
    var base = (sess.checkoutBase && sess.checkoutBase[it.id]) || 0;
    var curQty = sess.locked ? it.qty : (it.qty - base);
    return '<div class="item'+(sel?" sel":"")+'" data-id="'+it.id+'">'+
      '<button class="item-head" data-sel="'+it.id+'">'+
        '<div class="item-name"><div class="n">'+esc(it.name)+'</div>'+
          '<div class="p num">'+yen(it.price)+' / 点　'+stockTxt+'</div></div>'+
        '<div class="item-qty">×<b class="num">'+curQty+'</b></div>'+
        '<div class="item-sub num">'+yen(it.price*curQty)+'</div>'+
      '</button>'+
      '<div class="pad">'+
        '<div class="padtag">今の会計'+(hasStock?'　／　在庫 残り '+left+' 点':'')+'</div>'+
        '<div class="padrow">'+
          '<button class="step minus" data-minus="'+it.id+'"'+(curQty<=0?" disabled":"")+'>−</button>'+
          '<div class="padcount num">'+curQty+'</div>'+
          '<button class="step plus" data-plus="'+it.id+'"'+(out||it.off?" disabled":"")+'>＋</button>'+
        '</div>'+
        (out?'<div class="soldout">在庫がなくなりました</div>':'')+
        (it.hw && !it.off && left < 0 ? '<div class="soldout">記録の在庫より多くなっています。取り置き分を出していないか、確かめてください</div>' : '')+
        '<div class="itemtools">'+(it.hw
          ? '<span style="color:var(--muted);font-size:12px">頒布ノートの作品です</span>'
          : hasSold(it.id)
          ? '<span style="color:var(--muted);font-size:12px">会計済みのため削除できません</span>'
          : '<button data-del="'+it.id+'">この商品を削除</button>')+'</div>'+
      '</div>'+
    '</div>';
  }).join("");
}
function renderTotal(){
  if(sess.locked){
    // 記録済み：会計数と売上合計を表示
    var salesAll = total(sess), nc = (sess.checkouts||[]).length;
    $("salesVal").innerHTML = nc + '<small style="margin-left:3px">会計</small>';
    $("curVal").innerHTML = '<small>¥</small>' + salesAll.toLocaleString("ja-JP");
    $("curSub").textContent = count(sess) + "点 / " + sess.items.length + "商品";
    lastTotal = salesAll;
    return;
  }
  // 売上＝確定した会計の合計、今の会計＝計算中の1会計分
  var sales = (sess.checkouts||[]).reduce(function(a,c){ return a+(c.amount||0); }, 0);
  var cur = currentCheckout();
  var curCount = cur.items.reduce(function(a,i){ return a+i.qty; }, 0);
  $("salesVal").innerHTML = '<small>¥</small>' + sales.toLocaleString("ja-JP");
  var v = $("curVal");
  v.innerHTML = '<small>¥</small>' + cur.total.toLocaleString("ja-JP");
  if(cur.total !== lastTotal && lastTotal !== -1){
    v.classList.remove("bump"); void v.offsetWidth; v.classList.add("bump");
  }
  lastTotal = cur.total;
  $("curSub").textContent = curCount + "点 / " + cur.items.length + "商品";
}
async function persist(){
  if(!sess) return;
  await sset(KEY(sess.id), sess);
  var row = index.find(function(f){ return f.id === sess.id; });
  if(row){ row.total = total(sess); row.locked = sess.locked; row.name = sess.name; row.date = sess.date; }
  await sset(IDX, index);
}

/* ---------- actions ---------- */
$("newDate").value = todayISO();

$("createBtn").addEventListener("click", async function(){
  var name = $("newName").value.trim();
  var date = $("newDate").value;
  if(!name) name = date ? fmtDate(date) + " の売上" : "無題のファイル";
  var s = { id: uid(), name: name, date: date, items: [], locked: false,
            createdAt: Date.now(), closedAt: null };
  index.push({ id: s.id, name: s.name, date: s.date, total: 0, locked: false, createdAt: s.createdAt });
  await sset(KEY(s.id), s);
  await sset(IDX, index);
  $("newName").value = "";
  openEditor(s);
});

$("fileList").addEventListener("click", async function(e){
  if(suppressClick){ suppressClick = false; return; }
  var b = e.target.closest("[data-open]");
  if(!b) return;
  var s = await sget(KEY(b.dataset.open));
  if(!s){ toast("ファイルを読み込めませんでした"); return; }
  openEditor(s);
});

/* 長押しで削除 */
var pressTimer = null, pressed = null, suppressClick = false, startY = 0;
function pressStart(e){
  var card = e.target.closest("[data-open]");
  if(!card) return;
  startY = e.touches ? e.touches[0].clientY : e.clientY;
  pressed = card; suppressClick = false;
  card.classList.add("pressing");
  pressTimer = setTimeout(function(){
    pressTimer = null; suppressClick = true;
    card.classList.remove("pressing");
    if(navigator.vibrate) try{ navigator.vibrate(18); }catch(err){}
    askDeleteFile(card.dataset.open);
    setTimeout(function(){ suppressClick = false; }, 700);
  }, 550);
}
function pressEnd(){
  clearTimeout(pressTimer); pressTimer = null;
  if(pressed){ pressed.classList.remove("pressing"); pressed = null; }
}
function pressMove(e){
  var y = e.touches ? e.touches[0].clientY : e.clientY;
  if(Math.abs(y - startY) > 10) pressEnd();
}
var fl = $("fileList");
fl.addEventListener("touchstart", pressStart, {passive:true});
fl.addEventListener("touchmove", pressMove, {passive:true});
fl.addEventListener("touchend", pressEnd);
fl.addEventListener("touchcancel", pressEnd);
fl.addEventListener("mousedown", pressStart);
fl.addEventListener("mousemove", pressMove);
fl.addEventListener("mouseup", pressEnd);
fl.addEventListener("mouseleave", pressEnd);
fl.addEventListener("contextmenu", function(e){ e.preventDefault(); });

async function askDeleteFile(id){
  var f = index.find(function(x){ return x.id === id; });
  if(!f) return;
  var ds = await sget(KEY(id)), wait = ds && ds.hn ? hnWaiting(ds) : 0;
  confirmDialog({
    title: "このファイルを削除しますか？",
    body: (wait ? "<b>頒布ノートに送っていない会計が"+wait+"件あります。削除すると、その会計は失われます。</b>" : ds && ds.hn ? "送信済みの会計は、頒布ノートに残ります。" : "") + "削除すると元に戻せません。",
    recap: '<div><span>'+esc(f.name)+'</span><span class="num">'+esc(f.date||"—")+'</span></div>'+
           '<div class="big"><span>合計</span><span class="num">'+yen(f.total)+'</span></div>',
    ok: "削除する", danger: true,
    onOk: async function(){
      index = index.filter(function(x){ return x.id !== id; });
      await sdel(KEY(id));
      await sset(IDX, index);
      renderHome();
      toast("削除しました");
    }
  });
}

$("backBtn").addEventListener("click", backHome);

$("addItemBtn").addEventListener("click", async function(){
  var name = $("itemName").value.trim();
  var priceRaw = $("itemPrice").value;
  var stockRaw = $("itemStock").value.trim();
  var price = Math.max(0, Math.round(Number(priceRaw) || 0));
  var stock = stockRaw === "" ? null : Math.max(0, Math.round(Number(stockRaw) || 0));
  if(!name) name = "商品 " + (sess.items.length + 1);
  var it = { id: uid(), name: name, price: price, qty: 0, stock: stock, kind: newItemKind };
  sess.items.push(it);
  selId = it.id;
  $("itemName").value = ""; $("itemPrice").value = ""; $("itemStock").value = "";
  setItemKind("");
  renderItems(); renderTotal(); await persist();
  extPush();
  document.querySelector('[data-id="'+it.id+'"]').scrollIntoView({behavior:"smooth", block:"center"});
});

/* ===== 在庫管理から商品リストへ取り込み ===== */
var pickSel = {};
$("importInvBtn").addEventListener("click", openInvPicker);
function openInvPicker(){
  if(!sess || sess.locked) return;
  inventory = loadInv();
  pickSel = {};
  var imported = {};
  (sess.items||[]).forEach(function(it){ if(it.invId) imported[it.invId] = true; });
  if(!inventory.length){
    sheet("在庫管理から追加",
      '<div class="empty" style="margin-top:4px">まだ頒布物が登録されていません。<br>先に「在庫管理」タブで登録してください。</div>');
    return;
  }
  sheet("在庫管理から追加",
    '<input id="pickSearch" class="pick-search" type="search" placeholder="タイトル・イベント名で絞り込み" autocomplete="off">'+
    '<div id="pickList" class="pick-list"></div>'+
    '<button class="btn btn-primary" id="pickAddBtn" style="margin-top:14px">選択した商品を追加</button>');
  renderPickList(imported, "");
  $("pickSearch").addEventListener("input", function(){ renderPickList(imported, this.value); });
  $("pickList").addEventListener("click", function(e){
    var row = e.target.closest(".pickrow[data-id]"); if(!row) return;
    if(row.classList.contains("done")) return;
    var id = row.dataset.id;
    if(pickSel[id]) delete pickSel[id]; else pickSel[id] = true;
    row.classList.toggle("on", !!pickSel[id]);
    var ck = row.querySelector(".pk-check"); if(ck) ck.textContent = pickSel[id] ? "✓" : "";
    updatePickCount();
  });
  $("pickAddBtn").addEventListener("click", doImport);
}
function renderPickList(imported, q){
  q = (q||"").trim().toLowerCase();
  var host = $("pickList");
  var rows = inventory.filter(function(it){
    if(it.hid && hnLive[it.hid]) return false;      // 頒布ノートと同期中の作品は、同期しているファイルで会計する
    return !q || ((it.title||"")+" "+(it.event||"")).toLowerCase().indexOf(q) >= 0;
  }).slice().sort(function(a,b){ return (b.date||"").localeCompare(a.date||"") || (b.createdAt||0)-(a.createdAt||0); });
  if(!rows.length){ host.innerHTML = '<div class="empty" style="margin:0">条件に合う頒布物がありません。</div>'; return; }
  host.innerHTML = rows.map(function(it){
    var done = !!imported[it.id];
    var stockTxt = it.stock===null ? "在庫管理なし" : ("在庫 "+it.stock);
    return '<div class="pickrow'+(done?" done":(pickSel[it.id]?" on":""))+'" data-id="'+it.id+'">'+
      '<div class="pk-check">'+(done?"✓":(pickSel[it.id]?"✓":""))+'</div>'+
      '<div class="pk-main">'+
        '<div class="pk-title">'+esc(it.title)+invKindBadge(it.kind)+'</div>'+
        '<div class="pk-sub">'+(it.event?esc(it.event)+' ／ ':'')+yen(it.price)+' ／ '+esc(stockTxt)+(done?' <b>（追加済み）</b>':'')+'</div>'+
      '</div></div>';
  }).join("");
}
function updatePickCount(){
  var n = Object.keys(pickSel).length, b = $("pickAddBtn");
  if(b) b.textContent = n ? ("選択した "+n+" 件を追加") : "選択した商品を追加";
}
async function doImport(){
  var ids = Object.keys(pickSel);
  if(!ids.length){ toast("追加する頒布物を選んでください"); return; }
  var added = 0, lastId = null;
  ids.forEach(function(iid){
    var inv = inventory.find(function(x){ return x.id === iid; });
    if(!inv) return;
    var it = { id: uid(), name: inv.title, price: inv.price, qty: 0,
               stock: null, kind: inv.kind || "", invId: inv.id };
    sess.items.push(it); lastId = it.id; added++;
  });
  if(lastId) selId = lastId;
  $("menuRoot").innerHTML = "";
  renderItems(); renderTotal(); await persist(); extPush();
  toast(added + "件を商品リストに追加しました");
  var card = lastId && document.querySelector('[data-id="'+lastId+'"]');
  if(card) card.scrollIntoView({behavior:"smooth", block:"center"});
}

/* 種類セグメント */
var newItemKind = "";
function setItemKind(k){
  newItemKind = k;
  var seg = $("itemKindSeg");
  if(!seg) return;
  Array.prototype.forEach.call(seg.querySelectorAll("[data-kind]"), function(b){
    b.classList.toggle("on", b.dataset.kind === k);
  });
}
$("itemKindSeg").addEventListener("click", function(e){
  var b = e.target.closest("[data-kind]"); if(!b) return;
  setItemKind(b.dataset.kind);
});

$("itemStock").addEventListener("keydown", function(e){
  if(e.key === "Enter") $("addItemBtn").click();
});

$("itemPrice").addEventListener("keydown", function(e){
  if(e.key === "Enter") $("addItemBtn").click();
});

$("itemList").addEventListener("click", async function(e){
  if(sess.locked) return;
  var t = e.target;
  var sel = t.closest("[data-sel]"), plus = t.closest("[data-plus]"),
      minus = t.closest("[data-minus]"), del = t.closest("[data-del]");

  if(plus || minus){
    var id = (plus||minus).dataset.plus || (plus||minus).dataset.minus;
    var it = sess.items.find(function(x){ return x.id === id; });
    if(!it) return;
    var linked = it.invId ? inventory.find(function(x){ return x.id === it.invId; }) : null;
    if(plus){
      if(linked && typeof linked.stock === "number"){
        if(linked.stock <= 0){ toast("在庫がありません"); return; }
        linked.stock -= 1; saveInv();           // 在庫管理タブの在庫を実際に1減らす
      } else if(!linked && typeof it.stock === "number" && it.qty >= it.stock){
        toast("在庫がありません"); return;
      }
      it.qty += 1;
    } else { // minus：今の会計分の中だけ戻せる（確定済みの会計は減らさない）
      var base = (sess.checkoutBase && sess.checkoutBase[it.id]) || 0;
      if(it.qty - base <= 0) return;
      if(linked && typeof linked.stock === "number"){ linked.stock += 1; saveInv(); } // 在庫を戻す
      it.qty -= 1;
    }
    hnMirror(sess);
    renderItems(); renderTotal(); await persist();
    extPush();
    return;
  }
  if(del){
    var it2 = sess.items.find(function(x){ return x.id === del.dataset.del; });
    if(!it2) return;
    if(hasSold(it2.id)){ toast("会計済みの商品は削除できません"); return; }
    confirmDialog({
      title: "この商品を削除しますか？",
      body: "「"+esc(it2.name)+"」と数えた "+it2.qty+"点 が消えます。",
      ok: "削除する", danger: true,
      onOk: async function(){
        // 取り込んだ商品を削除するときは、数えた分の在庫を在庫管理に戻す
        if(it2 && it2.invId && it2.qty > 0){
          var lk = inventory.find(function(x){ return x.id === it2.invId; });
          if(lk && typeof lk.stock === "number"){ lk.stock += it2.qty; saveInv(); }
        }
        sess.items = sess.items.filter(function(x){ return x.id !== del.dataset.del; });
        if(selId === del.dataset.del) selId = null;
        renderItems(); renderTotal(); await persist(); extPush(); toast("削除しました");
      }
    });
    return;
  }
  if(sel){
    selId = (selId === sel.dataset.sel) ? null : sel.dataset.sel;
    renderItems();
    if(selId){
      var card = document.querySelector('[data-id="'+selId+'"]');
      if(card) card.scrollIntoView({behavior:"smooth", block:"center"});
    }
  }
});

/* ---------- finish ---------- */
$("finishBtn").addEventListener("click", function(){
  if(sess.locked) return;
  var open = currentCheckout();            // 未確定の会計（確定はOK時のみ）
  var t = total(sess), c = count(sess);
  var nCheckouts = (sess.checkouts||[]).length + (open.items.length ? 1 : 0);
  confirmDialog({
    title: "この内容で終了しますか？",
    body: (open.items.length ? "計算中の会計（¥"+open.total.toLocaleString("ja-JP")+"）も記録します。" : "")
          + "終了すると保存され、あとから編集できません。",
    recap: '<div><span>'+esc(sess.name)+'</span><span class="num">'+esc(sess.date||"—")+'</span></div>'+
           (nCheckouts ? '<div><span>会計数</span><span class="num">'+nCheckouts+'回</span></div>' : '')+
           '<div><span>点数</span><span class="num">'+c+'点</span></div>'+
           '<div class="big"><span>売上合計</span><span class="num">'+yen(t)+'</span></div>',
    ok: "終了して保存する",
    onOk: async function(){
      // 計算中の会計があれば最後の1会計として確定
      if(open.items.length) recordCheckout(open);
      // 取り込んだ商品の在庫数（残り＋このファイルで売れた数）を、終了時点の値で残す（CSV用）
      sess.items.forEach(function(it){ var n = csvStock(it, false); if(it.invId && n !== "") it.stockAtClose = n; });
      sess.locked = true; sess.closedAt = Date.now(); selId = null;
      if(sess.startedAt && !sess.stoppedAt) sess.stoppedAt = sess.closedAt;   // 時刻の記録を停止
      await persist();
      openEditor(sess);
      toast("記録しました");
    }
  });
});

/* ---------- dialog ---------- */
function confirmDialog(o){
  var root = $("dialogRoot");
  root.innerHTML =
    '<div class="scrim"><div class="dialog" role="dialog" aria-modal="true">'+
      '<h4>'+o.title+'</h4>'+
      '<p>'+o.body+'</p>'+
      (o.recap ? '<div class="recap">'+o.recap+'</div>' : '')+
      '<div class="acts">'+
        '<button class="btn '+(o.danger?"btn-danger":"btn-primary")+'" id="dlgOk">'+o.ok+'</button>'+
        '<button class="btn btn-ghost" id="dlgNo">キャンセル</button>'+
      '</div>'+
    '</div></div>';
  var close = function(){ root.innerHTML = ""; };
  $("dlgNo").addEventListener("click", close);
  $("dlgOk").addEventListener("click", function(){ close(); o.onOk(); });
  root.querySelector(".scrim").addEventListener("click", function(e){
    if(e.target === this) close();
  });
  $("dlgOk").focus();
}

/* ---------- menu ---------- */
var APP_VER = "Ver.3.3";
var SPONSOR_URL = "https://springweave.h4ru-kyi2943.workers.dev/";
/* ロゴ（明るい表示用／暗い表示用）。画像ファイル不要で表示できるよう埋め込み */
var SPONSOR_LOGO = "data:image/png;base64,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";
var SPONSOR_LOGO_WHITE = "data:image/png;base64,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";
var X_ID = "H4ru_ycy";
var MAIL = "h4ru.kyi2943@gmail.com";
var THEME_KEY = "sales:theme";

/* ---------- theme ---------- */
var THEMES = [
  ["light", "ライト（通常）", "sw-light", "明るい標準の表示"],
  ["dark",  "ダーク",        "sw-dark",  "暗めで目にやさしい"],
  ["navy",  "ネイビー",      "sw-navy",  "落ち着いた濃紺"],
  ["mocha", "モカ",          "sw-mocha", "あたたかみのある茶系"],
  ["auto",  "端末に合わせる","sw-auto",  "スマホの設定に自動で追従"]
];
var themeMode = "light";
var mql = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function applyTheme(){
  var t = themeMode;
  if(t === "auto") t = (mql && mql.matches) ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);
}
function setTheme(mode){
  themeMode = mode; applyTheme();
  try{ localStorage.setItem(THEME_KEY, JSON.stringify(mode)); }catch(e){}
}
function themeLabel(){
  for(var i=0;i<THEMES.length;i++){ if(THEMES[i][0]===themeMode) return THEMES[i][1]; }
  return "ライト（通常）";
}
if(mql && mql.addEventListener){ mql.addEventListener("change", function(){ if(themeMode==="auto") applyTheme(); }); }
try{ var _pt = localStorage.getItem(THEME_KEY); if(_pt){ themeMode = JSON.parse(_pt); applyTheme(); } }catch(e){}

function sheet(title, inner, backTo){
  $("menuRoot").innerHTML =
    '<div class="sheetwrap"><div class="bg" data-close></div><div class="sheet" role="dialog" aria-modal="true">'+
      '<div class="sheet-top">'+
        (backTo ? '<button class="sheet-close" data-back aria-label="戻る">‹</button>' : '')+
        '<h3>'+title+'</h3>'+
        '<button class="sheet-close" data-close aria-label="閉じる">✕</button>'+
      '</div>'+ inner +
    '</div></div>';
}
function closeSheet(){ $("menuRoot").innerHTML = ""; }

function menuHome(){
  sheet("メニュー",
    '<button class="menu-item" data-go="help"><span class="ic">？</span>使い方<span class="chev">›</span></button>'+
    '<button class="menu-item" data-go="theme"><span class="ic">◐</span>表示モード<span class="chev">'+themeLabel()+' ›</span></button>'+
    '<button class="menu-item" data-go="contact"><span class="ic">✉</span>お問い合わせ<span class="chev">›</span></button>'+
    '<div class="sheet-ver">売上計算ツール '+APP_VER+'</div>'+
    '<div class="menu-foot"><button class="verhist-btn" data-go="history">バージョン履歴 ›</button></div>'+
    '<div class="supported"><span>supported by</span>'+
      '<a href="'+SPONSOR_URL+'" target="_blank" rel="noopener noreferrer" aria-label="SPRINGWEAVE のページを開く">'+
        '<img class="lg-l" src="'+SPONSOR_LOGO+'" width="484" height="90" alt="SPRINGWEAVE">'+
        '<img class="lg-d" src="'+SPONSOR_LOGO_WHITE+'" width="484" height="90" alt="SPRINGWEAVE">'+
      '</a></div>');
}
function menuHistory(){
  var log = [
    ["Ver.3.3", "最新", [
      "「頒布ノート」と同期できるように。会計をするたびに、頒布ノートの在庫と売上に自動で反映（Ver.3.2の取り込みは、この同期に置き換え）",
      "複数の端末で会計しても、在庫と全体の売上が同じに。圏外でも会計でき、つながったときに自動で送信",
      "同期しているファイルでは、済んだ会計を「会計の記録」から取り消せるように",
      "一度開いておけば、圏外でもこのツールを開けるように",
      "在庫管理で頒布物を削除するとき、確認の画面が後ろに隠れて押せない不具合を修正",
      "メニューの「使い方」に、説明動画を追加"
    ]],
    ["Ver.3.2", "", [
      "「頒布ノート」の在庫を取り込めるように。作品名・値段・種類・在庫数をまとめて在庫管理に登録（2回目からは同じ作品を更新）",
      "種類に「グッズ」を追加",
      "閉鎖した「頒布物在庫管理」サイトとの連動を終了"
    ]],
    ["Ver.3.1", "", [
      "「頒布物在庫管理」サイトとの連動を追加。作品を在庫管理タブに取り込み、会計完了のたびに在庫を自動で減らす（ユーティリティで設定）",
      "電波がないときの会計も端末に残しておき、つながったときに自動で送信"
    ]],
    ["Ver.3.0", "", [
      "待機スライドショーに、お知らせ表示で作った文字を1枚のスライドとして追加できるように（何枚目に入れるかを選択・画像と一緒に並べ替え可能）",
      "「入力した文字も流す」のON/OFFスイッチを追加。OFFの間は画像だけを流し、文字は一覧に残る",
      "文字のスライドをタップすると、文字・色・大きさを後から編集できるように"
    ]],
    ["Ver.2.9", "", [
      "お知らせ表示：文字の入力中、キーボードの上にプレビューと入力欄を並べて表示し、見え方を確認しながら打てるように",
      "お知らせ表示：プレビューを入力欄の上に移動。色や大きさを変える間もプレビューが見えるように",
      "お知らせ表示のテンプレートに「在庫補充中しばらくお待ちください」を追加、「完売しました」を削除"
    ]],
    ["Ver.2.8", "", [
      "会計済みの商品を削除すると売上の記録が消えてしまう不具合を修正（会計済みの商品は削除できないように）",
      "バックアップ / 引き継ぎに、在庫管理の頒布物と在庫数も含めるように",
      "0円の頒布物（無配など）だけの会計も「会計完了」できるように",
      "在庫管理から取り込んだ商品も、CSVの「在庫数」に数が入るように",
      "商品を削除したとき、外部ディスプレイにもすぐ反映するように"
    ]],
    ["Ver.2.7", "", [
      "メニューの一番下に「supported by SPRINGWEAVE」を追加。ロゴをタップするとSPRINGWEAVEのページを開く"
    ]],
    ["Ver.2.6", "", [
      "計算タブの「商品を追加」に「開始」ボタンを追加。開始〜「終了する」までの間、時刻を記録",
      "会計完了のたびに、時刻・開始からの経過・商品別の販売数を1会計ずつ記録",
      "CSV出力に「会計ごとの記録」と「商品別・1分ごとの販売数」の表を追加（30分ごとの表は廃止）"
    ]],
    ["Ver.2.4", "", [
      "待機スライドショーの画像を売上計算ツールから追加・削除・並べ替えできるように（最大20枚、外部ディスプレイへ自動送信）",
      "毎日つなぎ直しても、登録済みの画像は接続時に自動で送り直す",
      "ファイルを開いて計算している間も下部タブを表示。計算の途中でユーティリティ（お知らせ表示など）へ移って、「計算」タブでそのまま戻れるように"
    ]],
    ["Ver.2.3", "", [
      "ユーティリティに「待機スライドショー」を追加：外部ディスプレイの待機中スライドショーのON/OFFと1枚あたりの秒数（2〜120秒）をこの端末から変更",
      "ユーティリティに「お知らせ表示」を追加：「サークル主離席中」などを手入力し、文字の色・背景の色・大きさを指定して外部ディスプレイ全面に表示",
      "お知らせはプレビューで確認→OKで表示。「解除」で通常の表示に戻る"
    ]],
    ["Ver.2.2", "", [
      "計算画面をレジ方式に刷新：下部の左に「売上（確定した会計の合計）」、右に「今の会計」を表示",
      "商品カードの個数・金額は1会計ごとの表示に（会計完了で×0にリセット）",
      "「会計完了」を常時表示。押すと今の会計が売上に加算され、次の会計へ。外部ディスプレイは従来どおり"
    ]],
    ["Ver.2.1", "", [
      "計算で売れた分だけ、在庫管理タブの在庫も実際に減るように同期（＋で実在庫−1、−で戻る）",
      "取り込んだ商品を削除すると、数えた分の在庫を在庫管理に戻す"
    ]],
    ["Ver.2.0", "", [
      "計算画面に「在庫管理から選んで追加」を追加。登録した頒布物（タイトル・単価・在庫数・種類）をまとめて商品リストに取り込めるように",
      "取り込んだ商品は在庫数を引き継ぎ、＋／−で在庫がリアルタイムに増減。手入力での追加も引き続き可能"
    ]],
    ["Ver.1.9", "", [
      "計算中、商品カードに在庫を「在庫 残り数 / 全体数」で表示し、＋／−でリアルタイムに増減",
      "残りの在庫数を大きく見やすく表示（残り3以下で黄色、0で赤色）"
    ]],
    ["Ver.1.8", "", [
      "外部出力をレジ方式に変更：外部ディスプレイは「今の会計」だけを表示（売上総額は表示しない）",
      "計算画面に「会計完了」ボタンを追加（外部出力ON時）。押すと1会計分を記録し、外部表示は¥0にリセット",
      "手元の暫定合計・商品リスト・販売数は従来どおり累計のまま",
      "終了時に会計数と売上合計を表示"
    ]],
    ["Ver.1.7", "", [
      "在庫管理を「頒布物の登録場所」に刷新（タイトル・単価・在庫数・種類・日付・イベント名）",
      "頒布物をカード表示し、長押しで編集・削除できるように",
      "種類に「委託」を追加（在庫管理・ホーム共通）",
      "在庫はイベントごとに独立して管理"
    ]],
    ["Ver.1.6", "", [
      "外部ディスプレイ（sale-sync）とのリアルタイム同期に対応",
      "8桁PIN／QRコードで接続し、計算中の内容を約0.7秒ごとに送信",
      "商品の種類（新刊／既刊）も外部ディスプレイへ送信",
      "接続情報を保存し、9時間有効・次回起動時も同期を継続"
    ]],
    ["Ver.1.5", "", [
      "画面下部にタブバーを追加（ホーム／在庫管理／ユーティリティ）",
      "在庫管理：登録した全商品を横断一覧・検索・種類で絞り込み",
      "商品に種類（新刊／既刊）を登録できるように",
      "CSV出力に対応（Excel等で開けるファイル書き出し・コピー）",
      "バックアップ / 引き継ぎ（別端末へのデータ移行）を追加",
      "外部出力：ON/OFFトグルとQRコード読み取り（PIN接続）の土台を追加"
    ]],
    ["Ver.1.4", "", [
      "メニューのどの項目を選んでも表示モード画面が開いてしまう不具合を修正"
    ]],
    ["Ver.1.3", "", [
      "記録の保存を強化し、ページを閉じても消えないように（端末内に保存）",
      "次に開いたとき、作業していたファイルを自動で開いて続きから再開",
      "アプリを切り替えた瞬間・タブを閉じる直前にも自動保存",
      "ホーム画面に追加するとアプリのように全画面で起動"
    ]],
    ["Ver.1.2", "", [
      "表示モードを追加（ライト／ダーク／ネイビー／モカ／端末に合わせる）",
      "選んだモードを保存し、次回起動時も維持",
      "画面全体を配色対応にして各モードで見やすく調整"
    ]],
    ["Ver.1.1", "", [
      "商品ごとに在庫数を登録できるように",
      "「＋」で在庫が減り、「－」で戻る（残り数・完売表示つき）",
      "保存したファイルを長押しで削除できるように",
      "使い方の説明を更新"
    ]],
    ["Ver.1.0", "初期リリース", [
      "商品名・値段を登録し、「＋」「－」で計算",
      "暫定合計金額をリアルタイム表示",
      "商品をタップで選択・強調して計算",
      "日程ごとにファイル分け（ファイル名・日付を入力）",
      "「終了」ボタンで保存（確認ダイアログつき・以降編集不可）",
      "ハンバーガーメニュー（使い方・お問い合わせ）を搭載"
    ]]
  ];
  var body = '<div class="changelog">' + log.map(function(v){
    var tag = v[1] ? '<span class="cl-tag'+(v[1]==="最新"?" now":"")+'">'+v[1]+'</span>' : '';
    var items = v[2].map(function(t){ return '<li>'+t+'</li>'; }).join("");
    return '<div class="cl-item"><div class="cl-head"><span class="cl-ver">'+v[0]+'</span>'+tag+'</div>'+
           '<ul class="cl-list">'+items+'</ul></div>';
  }).join("") + '</div>'+
  '<div class="sheet-ver">売上計算ツール '+APP_VER+'</div>';
  sheet("バージョン履歴", body, true);
}
function menuTheme(){
  var opts = THEMES.map(function(t){
    return '<button class="themeopt'+(themeMode===t[0]?" on":"")+'" data-settheme="'+t[0]+'">'+
      '<span class="sw '+t[2]+'"></span>'+
      '<span>'+t[1]+'<span class="themedesc">'+t[3]+'</span></span>'+
      (themeMode===t[0]?'<span class="mark">✓</span>':'')+
    '</button>';
  }).join("");
  sheet("表示モード",
    opts + '<div class="note">選んだモードは保存され、次に開いたときも同じ表示になります。</div>', true);
}
/* 使い方の動画。押すまではYouTubeにつながない（押せないときは、リンクとしてYouTubeが開く） */
var GUIDE_VIDEO = "https://youtu.be/AEaZEiEKsnw";
document.addEventListener("click", function(e){
  var a = e.target.closest("[data-gvideo]"); if(!a) return;
  e.preventDefault();
  if(navigator.onLine === false){ toast("圏外です。電波のあるところで再生してください"); return; }
  var f = document.createElement("iframe");
  f.className = "gvideo"; f.title = "「売上計算ツール」使い方ガイド";
  f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
  f.referrerPolicy = "strict-origin-when-cross-origin";
  f.src = "https://www.youtube-nocookie.com/embed/" + GUIDE_VIDEO.split("/").pop() + "?autoplay=1&playsinline=1&rel=0";
  a.replaceWith(f);
});
function menuHelp(){
  sheet("使い方",
    '<a class="gvideo" data-gvideo href="'+GUIDE_VIDEO+'" target="_blank" rel="noopener"><img src="guide-video.jpg" alt="" width="1000" height="563"><span>動画で見る（3分34秒）</span></a>'+
    '<p class="gvideo-sub">音声と字幕があります。再生すると、YouTubeにつながります。<a href="'+GUIDE_VIDEO+'" target="_blank" rel="noopener">YouTubeで開く</a></p>'+
    '<div class="note"><b>おすすめの手順</b>'+
      'ファイルを作ったら、まず先に在庫（頒布物）をすべて登録してから数え始めるとスムーズです。'+
      'イベント中に慌てて登録せずに済みます。</div>'+
    '<ol class="howto" style="margin-top:10px">'+
      '<li><b>ファイルを作る</b>ファイル名と日付を入れて「このファイルを開く」。日程やイベントごとに分けて記録できます。</li>'+
      '<li><b>在庫（頒布物）を登録する</b>商品名・値段・在庫数・種類（新刊／既刊）を入れて「リストに追加」。商品名・在庫数・種類は未入力でもOK（在庫を入れない場合は在庫管理なし）。</li>'+
      '<li><b>商品を選ぶ</b>商品カードをタップすると、その商品が黄色で強調され計算パッドが開きます。</li>'+
      '<li><b>数える</b>売れたら「＋」で在庫が1つ減ります。間違えたら「－」で取り消し、在庫も戻ります。下のバーに暫定合計がすぐ反映されます。</li>'+
      '<li><b>終了する</b>「終了する」を押すと確認画面が出ます。保存後は編集できません。</li>'+
    '</ol>'+
    '<div class="note"><b>下のタブについて</b>'+
      '・<b style="display:inline">計算</b>：ファイルの作成・一覧と、頒布物を数える画面。<br>'+
      '・<b style="display:inline">在庫管理</b>：登録した全商品を横断で一覧。タイトルやイベント名で検索、種類で絞り込みできます。「頒布ノートと同期」で、作品と在庫が自動で入り、会計も頒布ノートに反映されます。<br>'+
      '・<b style="display:inline">ユーティリティ</b>：CSV出力・バックアップ・外部出力の設定。</div>'+
    '<div class="note" style="margin-top:10px"><b>CSV出力（ユーティリティ）</b>'+
      '・すべての記録をCSVファイルで書き出せます。Excelやスプレッドシートで開けます。<br>'+
      '・計算タブの「開始」を押したファイルは、後半に「会計ごとの記録」（時刻・経過・商品別の数）と「商品別・1分ごとの販売数」の表も入ります。記録は「終了する」で停止します。<br>'+
      '・fileが使えない環境では「コピー」で貼り付け用に出力できます。</div>'+
    '<div class="note" style="margin-top:10px"><b>バックアップ / 引き継ぎ（ユーティリティ）</b>'+
      '・売上の記録と、在庫管理の頒布物・在庫数をまとめて移せます（待機スライドショーの画像や表示設定は含まれません）。<br>'+
      '・記録はこの端末内に保存されます。別の端末へ移すときは、ここで書き出したデータを移動先で読み込みます。<br>'+
      '・fileの保存／コピーのどちらでも移せます。</div>'+
    '<div class="note" style="margin-top:10px"><b>外部出力（ユーティリティ）</b>'+
      '・別端末の「外部ディスプレイ」に、計算中の合計や商品をリアルタイム表示できます。<br>'+
      '・使い方：トグルをON →「QRコードを読み取って接続」またはディスプレイに出た<b style="display:inline">8桁のPIN</b>を入力。<br>'+
      '・接続後は、＋／－や商品追加が自動でディスプレイに反映されます（認証は1日1回・9時間有効）。<br>'+
      '・単独で使うときはOFFのままでOKです。</div>'+
    '<div class="note" style="margin-top:10px"><b>待機スライドショー / お知らせ表示（ユーティリティ）</b>'+
      '・待機スライドショー：会計していない間に外部ディスプレイで画像を順番に表示。ON/OFF・秒数・画像（追加／削除／並べ替え、最大20枚）をここで設定。画像は接続中の外部ディスプレイへ自動で送られます。<br>'+
      '・お知らせ表示：「サークル主離席中」などを入力し、文字の色・背景・大きさを選んでプレビュー → OKで外部ディスプレイ全面に表示。「解除」で元に戻ります。<br>'+
      '・文字をスライドショーで流す：お知らせ表示で文字を作り「スライドショーに追加」→ 何枚目に入れるかを選択。追加後は画像と同じように並べ替え・削除でき、タップで編集できます。「入力した文字も流す」をOFFにすると画像だけが流れます。</div>'+
    '<div class="note" style="margin-top:10px"><b>在庫について</b>'+
      '・カードに「残り〇」と表示されます。残り3以下で黄色、0で赤色になります。<br>'+
      '・在庫が0になると「＋」は押せなくなります。<br>'+
      '・在庫数を入れずに追加すれば、在庫を気にせず数えられます。</div>'+
    '<div class="note" style="margin-top:10px"><b>覚えておくと便利</b>'+
      '・操作するたび自動保存されるので、途中で閉じても続きから開けます。<br>'+
      '・一覧に戻っても記録は消えません。「作成中」のファイルはあとから再開できます。<br>'+
      '・<b style="display:inline">保存したファイルを長押しすると削除</b>できます（確認画面が出ます）。<br>'+
      '・表示モード（ライト／ダーク／ネイビー／モカ）はメニューから切り替えられます。<br>'+
      '・商品ごと消したいときは、選択中パネルの「この商品を削除」から（会計済みの商品は、売上の記録を守るため削除できません）。</div>', true);
}
function menuContact(){
  sheet("お問い合わせ",
    '<p class="contact-lead">不具合の報告やご要望は、下のどちらかからご連絡ください。</p>'+
    '<a class="link-card" href="https://x.com/'+X_ID+'" target="_blank" rel="noopener noreferrer">'+
      '<span class="ic">𝕏</span><span><span class="lc-t">X（旧Twitter）</span>'+
      '<span class="lc-v">@'+X_ID+'</span></span></a>'+
    '<a class="link-card" href="mailto:'+MAIL+'">'+
      '<span class="ic">✉</span><span><span class="lc-t">メール</span>'+
      '<span class="lc-v">'+MAIL+'</span></span></a>'+
    '<div class="sheet-ver">売上計算ツール '+APP_VER+'</div>', true);
}

document.addEventListener("click", function(e){
  if(e.target.closest("[data-menu]")){ menuHome(); return; }
  var root = $("menuRoot");
  if(!root.firstChild) return;
  if(e.target.closest("[data-close]")){ closeSheet(); return; }
  if(e.target.closest("[data-back]")){ menuHome(); return; }
  var th = e.target.closest("[data-settheme]");
  if(th){ setTheme(th.dataset.settheme); menuTheme(); return; }
  var go = e.target.closest("[data-go]");
  if(go){
    var g = go.dataset.go;
    if(g === "help") menuHelp();
    else if(g === "theme") menuTheme();
    else if(g === "history") menuHistory();
    else menuContact();
  }
});
document.addEventListener("keydown", function(e){
  if(e.key === "Escape") closeSheet();
});

/* ページを離れる直前に、今の状態を確実に保存（バックグラウンド化・タブ終了の保険） */
function safetySave(){
  try{
    if(sess){
      ssetSync(KEY(sess.id), sess);
      ssetSync(LAST, sess.id);
      var row = index.find(function(f){ return f.id === sess.id; });
      if(row){ row.total = total(sess); row.locked = sess.locked; }
      ssetSync(IDX, index);
    }
  }catch(e){}
}
document.addEventListener("visibilitychange", function(){
  if(document.visibilityState === "hidden") safetySave();
});
window.addEventListener("pagehide", safetySave);
window.addEventListener("beforeunload", safetySave);

/* ============ 在庫管理 ============ */
async function allSessions(){
  var out = [];
  for(var i=0;i<index.length;i++){
    var s = await sget(KEY(index[i].id));
    if(s) out.push(s);
  }
  return out;
}
var invFilterKind = "", invQuery = "";

/* 在庫ストア（在庫管理タブで一元登録。イベントごとに独立） */
var INV_KEY = "sales:inventory";
function loadInv(){ try{ return JSON.parse(localStorage.getItem(INV_KEY)||"[]"); }catch(e){ return []; } }
function saveInv(){ try{ localStorage.setItem(INV_KEY, JSON.stringify(inventory)); }catch(e){} }
var inventory = loadInv();

function escAttr(s){ return String(s==null?"":s).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
function invKindBadge(k){
  if(k==="新刊") return '<span class="ir-kind k1">新刊</span>';
  if(k==="既刊") return '<span class="ir-kind k2">既刊</span>';
  if(k==="グッズ") return '<span class="ir-kind k4">グッズ</span>';
  if(k==="委託") return '<span class="ir-kind k3">委託</span>';
  return "";
}

/* 登録フォーム */
var invNewKind = "新刊";
function setInvKind(k){
  invNewKind = k;
  var seg = $("invKindSeg"); if(!seg) return;
  Array.prototype.forEach.call(seg.querySelectorAll("[data-k]"), function(b){ b.classList.toggle("on", b.dataset.k===k); });
}
$("invKindSeg").addEventListener("click", function(e){
  var b = e.target.closest("[data-k]"); if(!b) return; setInvKind(b.dataset.k);
});
$("invAddBtn").addEventListener("click", function(){
  var title = $("invTitle").value.trim();
  if(!title){ toast("タイトルを入力してください"); return; }
  var price = Math.max(0, Math.round(Number($("invPrice").value)||0));
  var sr = $("invStock").value.trim();
  var stock = sr==="" ? null : Math.max(0, Math.round(Number(sr)||0));
  inventory.push({ id:uid(), title:title, price:price, stock:stock, kind:invNewKind,
                   date:$("invDate").value, event:$("invEvent").value.trim(), createdAt:Date.now() });
  saveInv();
  $("invTitle").value=""; $("invPrice").value=""; $("invStock").value=""; $("invEvent").value=""; setInvKind("新刊");
  renderInventory(); toast("在庫に追加しました");
});

function renderInventory(){
  var host = $("invList");
  var q = invQuery.trim().toLowerCase();
  var rows = inventory.filter(function(it){
    if(invFilterKind && it.kind !== invFilterKind) return false;
    if(q) return ((it.title||"")+" "+(it.event||"")).toLowerCase().indexOf(q) >= 0;
    return true;
  }).slice().sort(function(a,b){ return (b.date||"").localeCompare(a.date||"") || (b.createdAt||0)-(a.createdAt||0); });
  if(!rows.length){
    host.innerHTML = '<div class="empty">'+(inventory.length ? "条件に合う頒布物がありません。" : "まだ頒布物が登録されていません。上のフォームから登録してください。")+'</div>';
    return;
  }
  host.innerHTML = rows.map(function(it){
    var stockTxt = it.stock===null ? "在庫管理なし" : ("在庫 "+ it.stock);
    var meta = [];
    if(it.date) meta.push('<span class="num">'+esc(it.date)+'</span>');
    if(it.event) meta.push('<span>'+esc(it.event)+'</span>');
    meta.push('<span class="ir-price num">'+yen(it.price)+'</span>');
    meta.push('<span class="num">'+esc(stockTxt)+'</span>');
    return '<div class="invrow" data-id="'+it.id+'">'+
      '<div class="ir-top"><span class="ir-title">'+esc(it.title)+'</span>'+invKindBadge(it.kind)+'</div>'+
      '<div class="ir-sub">'+ meta.join("") +'</div></div>';
  }).join("");
}
$("invSearch").addEventListener("input", function(){ invQuery = this.value; renderInventory(); });
$("invKindFilter").addEventListener("click", function(e){
  var b = e.target.closest("[data-kf]"); if(!b) return;
  invFilterKind = b.dataset.kf;
  Array.prototype.forEach.call(this.querySelectorAll("[data-kf]"), function(x){ x.classList.toggle("on", x.dataset.kf===invFilterKind); });
  renderInventory();
});

/* 頒布物カードを長押しで編集/削除 */
var invPressTimer=null, invSuppress=false, invStartY=0;
function openInvEdit(it){
  if(it.hid && index.some(function(f){ return !f.locked; }) && hnLive[it.hid]){ toast("この頒布物は、頒布ノートで編集してください"); return; }
  sheet("頒布物を編集",
    '<div class="inv-edit">'+
      '<div class="field"><label>タイトル</label><input id="eTitle" type="text" value="'+escAttr(it.title)+'"></div>'+
      '<div class="row2">'+
        '<div class="field"><label>単価（円）</label><input id="ePrice" type="number" inputmode="numeric" value="'+it.price+'"></div>'+
        '<div class="field"><label>在庫数</label><input id="eStock" type="number" inputmode="numeric" placeholder="未入力可" value="'+(it.stock===null?"":it.stock)+'"></div>'+
      '</div>'+
      '<div class="field"><label>種類</label><div class="segbtns" id="eKindSeg">'+
        ['新刊','既刊','グッズ','委託'].map(function(k){ return '<button type="button" class="seg'+(it.kind===k?' on':'')+'" data-k="'+k+'">'+k+'</button>'; }).join("")+
      '</div></div>'+
      '<div class="row2">'+
        '<div class="field"><label>日付</label><input id="eDate" type="date" value="'+escAttr(it.date||"")+'"></div>'+
        '<div class="field"><label>イベント名</label><input id="eEvent" type="text" value="'+escAttr(it.event||"")+'"></div>'+
      '</div>'+
      '<button class="btn btn-primary" id="eSave">保存する</button>'+
      '<div style="height:10px"></div>'+
      '<button class="btn btn-danger" id="eDel">この頒布物を削除</button>'+
    '</div>');
  var ek = it.kind;
  $("eKindSeg").addEventListener("click", function(e){
    var b=e.target.closest("[data-k]"); if(!b) return; ek=b.dataset.k;
    Array.prototype.forEach.call(this.querySelectorAll("[data-k]"), function(x){ x.classList.toggle("on", x.dataset.k===ek); });
  });
  $("eSave").addEventListener("click", function(){
    var t=$("eTitle").value.trim(); if(!t){ toast("タイトルを入力してください"); return; }
    var sr=$("eStock").value.trim();
    it.title=t; it.price=Math.max(0,Math.round(Number($("ePrice").value)||0));
    it.stock = sr==="" ? null : Math.max(0, Math.round(Number(sr)||0));
    it.kind=ek; it.date=$("eDate").value; it.event=$("eEvent").value.trim();
    saveInv(); $("menuRoot").innerHTML=""; renderInventory(); toast("保存しました");
  });
  $("eDel").addEventListener("click", function(){
    confirmDialog({ title:"削除しますか？", body:"「"+esc(it.title)+"」を在庫から削除します。この操作は取り消せません。",
      ok:"削除する", danger:true, onOk:function(){
        inventory = inventory.filter(function(x){ return x.id!==it.id; });
        saveInv(); $("menuRoot").innerHTML=""; renderInventory(); toast("削除しました");
      }});
  });
}
function invPressStart(e){
  var card = e.target.closest(".invrow[data-id]"); if(!card) return;
  invStartY = e.touches ? e.touches[0].clientY : e.clientY;
  invSuppress = false;
  invPressTimer = setTimeout(function(){
    invPressTimer=null; invSuppress=true;
    if(navigator.vibrate){ try{ navigator.vibrate(18); }catch(err){} }
    var it = inventory.find(function(x){ return x.id===card.dataset.id; });
    if(it) openInvEdit(it);
    setTimeout(function(){ invSuppress=false; }, 700);
  }, 500);
}
function invPressEnd(){ clearTimeout(invPressTimer); invPressTimer=null; }
function invPressMove(e){ var y=e.touches?e.touches[0].clientY:e.clientY; if(Math.abs(y-invStartY)>10) invPressEnd(); }
(function(){
  var il=$("invList");
  il.addEventListener("touchstart", invPressStart, {passive:true});
  il.addEventListener("touchmove", invPressMove, {passive:true});
  il.addEventListener("touchend", invPressEnd);
  il.addEventListener("touchcancel", invPressEnd);
  il.addEventListener("mousedown", invPressStart);
  il.addEventListener("mousemove", invPressMove);
  il.addEventListener("mouseup", invPressEnd);
  il.addEventListener("mouseleave", invPressEnd);
  il.addEventListener("contextmenu", function(e){ e.preventDefault(); });
})();

/* ============ CSV出力 ============ */
function csvCell(v){
  v = (v===null||v===undefined) ? "" : String(v);
  if(/[",\n]/.test(v)) v = '"' + v.replace(/"/g,'""') + '"';
  return v;
}
/* CSVの「在庫数」＝売る前の数。取り込んだ商品は在庫管理の残り＋このファイルで売れた数 */
function csvStock(it, locked){
  if(it.hw) return typeof it.stockAtClose === "number" ? it.stockAtClose : "";
  if(typeof it.stock === "number") return it.stock;
  if(typeof it.stockAtClose === "number") return it.stockAtClose;
  if(locked || !it.invId) return "";
  var lk = inventory.find(function(x){ return x.id === it.invId; });
  return lk && typeof lk.stock === "number" ? lk.stock + it.qty : "";
}
async function buildCSV(){
  var sessions = await allSessions();
  var head = ["日付","ファイル名","商品名","種類","単価","在庫数","販売数","小計","状態"];
  var lines = [head.join(",")];
  sessions.forEach(function(s){
    (s.items||[]).forEach(function(it){
      lines.push([
        csvCell(s.date), csvCell(s.name), csvCell(it.name), csvCell(it.kind||""),
        csvCell(it.price), csvCell(csvStock(it, s.locked)),
        csvCell(it.qty), csvCell(it.price*it.qty), csvCell(s.locked?"確定":"作成中")
      ].join(","));
    });
  });
  var slots = buildSlotCSV(sessions);
  if(slots.length) lines = lines.concat([""], slots);
  return lines.join("\r\n");
}

/* 「開始」〜「終了する」の記録：会計ごとの表 ＋ 商品別・1分ごとの販売数（ファイルごと、列=商品） */
var MIN_MS = 60 * 1000;
function hhmm(d){ return String(d.getHours()).padStart(2,"0") + ":" + String(d.getMinutes()).padStart(2,"0"); }
function minStart(ts){ var d = new Date(ts); d.setSeconds(0, 0); return d.getTime(); }
function elapsedLabel(ms){ var m = Math.max(0, Math.floor(ms / MIN_MS)); return Math.floor(m/60) + ":" + String(m%60).padStart(2,"0"); }
function buildSlotCSV(sessions){
  var out = [];
  sessions.forEach(function(s){
    if(!s.startedAt) return;                                   // 「開始」を押していないファイルは対象外
    var items = (s.items||[]).filter(function(it){ return it.qty > 0 || (s.checkouts||[]).some(function(c){
      return (c.items||[]).some(function(x){ return x.id === it.id; }); }); });
    if(!items.length) return;
    var col = {}; items.forEach(function(it, i){ col[it.id] = i; });
    var zero = function(){ return items.map(function(){ return 0; }); };
    var headNames = items.map(function(it){ return (it.name||"（無題）") + (it.kind ? "（"+it.kind+"）" : ""); });
    var recs = (s.checkouts||[]).filter(function(c){ return c.el != null && Array.isArray(c.items); });
    var stopAt = s.stoppedAt || s.closedAt || Date.now();

    // --- 会計ごとの記録 ---
    if(out.length) out.push("");
    out.push(["【会計ごとの記録】" + (s.date||""), s.name, "開始 " + hhmm(new Date(s.startedAt)),
              (s.stoppedAt ? "終了 " + hhmm(new Date(s.stoppedAt)) : "記録中")].map(csvCell).join(","));
    out.push(["会計No","時刻","経過"].concat(headNames, ["点数","金額"]).map(csvCell).join(","));
    recs.forEach(function(c, n){
      var row = zero();
      c.items.forEach(function(x){ if(x.id in col) row[col[x.id]] += x.qty; });
      var t = new Date(c.ts);
      out.push([n+1, hhmm(t) + ":" + String(t.getSeconds()).padStart(2,"0"), fmtElapsed(c.el)].concat(row, [c.count, c.amount]).map(csvCell).join(","));
    });
    if(!recs.length) out.push(csvCell("（記録された会計はまだありません）"));
    var pre = (s.checkouts||[]).filter(function(c){ return c.el == null; });
    if(pre.length) out.push(csvCell("※「開始」前の会計 " + pre.length + "回・" +
      pre.reduce(function(x,c){ return x+(c.count||0); }, 0) + "点はこの表と下の表に含みません"));

    // --- 1分ごとの販売数（会計完了の時刻で集計） ---
    var map = {};
    recs.forEach(function(c){
      var k = minStart(c.ts);
      if(!map[k]) map[k] = zero();
      c.items.forEach(function(x){ if(x.id in col) map[k][col[x.id]] += x.qty; });
    });
    out.push("");
    out.push(["【1分ごとの販売数】" + (s.date||""), s.name].map(csvCell).join(","));
    out.push(["時刻","経過"].concat(headNames, ["合計"]).map(csvCell).join(","));
    var tot = zero(), first = minStart(s.startedAt), last = minStart(stopAt), firstDay = new Date(first).toDateString();
    if(last - first > 24*60*MIN_MS) last = first + 24*60*MIN_MS;   // 念のため最大24時間分
    for(var k = first; k <= last; k += MIN_MS){
      var row = map[k] || zero(), a = new Date(k);
      row.forEach(function(v,i){ tot[i] += v; });
      out.push([(a.toDateString() !== firstDay ? (a.getMonth()+1)+"/"+a.getDate()+" " : "") + hhmm(a), elapsedLabel(k - first)]
        .concat(row, [row.reduce(function(x,y){ return x+y; }, 0)]).map(csvCell).join(","));
    }
    out.push(["合計",""].concat(tot, [tot.reduce(function(x,y){ return x+y; }, 0)]).map(csvCell).join(","));
  });
  return out;
}
function stamp(){ var d=new Date(),p=function(x){return String(x).padStart(2,"0");};
  return d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+"-"+p(d.getHours())+p(d.getMinutes()); }
$("csvAllBtn").addEventListener("click", async function(){
  var csv = await buildCSV();
  if(csv.split("\r\n").length<=1){ toast("出力するデータがありません"); return; }
  var bom = "\ufeff"; // Excelで文字化けしないBOM
  var ok=false;
  try{
    var blob = new Blob([bom+csv], {type:"text/csv;charset=utf-8"});
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href=url; a.download="uriage-"+stamp()+".csv";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); },4000); ok=true;
  }catch(e){ ok=false; }
  toast(ok ? "CSVを書き出しました" : "書き出せませんでした。コピーをお使いください");
});
$("csvCopyBtn").addEventListener("click", async function(){
  var csv = await buildCSV();
  if(csv.split("\r\n").length<=1){ toast("出力するデータがありません"); return; }
  copyText(csv);
});
function copyText(text){
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(function(){ toast("コピーしました"); }, function(){ legacyCopy(text); });
  } else legacyCopy(text);
}
function legacyCopy(text){
  var ta=document.createElement("textarea"); ta.value=text; ta.style.position="fixed"; ta.style.opacity="0";
  document.body.appendChild(ta); ta.select();
  var ok=false; try{ ok=document.execCommand("copy"); }catch(e){}
  document.body.removeChild(ta); toast(ok?"コピーしました":"コピーできませんでした");
}

/* ============ バックアップ / 引き継ぎ ============ */
async function collectBackup(){
  var folders = await allSessions();
  return { app:"uriage-tool", ver:1, exportedAt:Date.now(), folders:folders, inventory:loadInv() };
}
$("bkExportBtn").addEventListener("click", async function(){
  var data = await collectBackup();
  if(!data.folders.length && !data.inventory.length){ toast("書き出すデータがありません"); return; }
  var json = JSON.stringify(data), ok=false;
  try{
    var blob=new Blob([json],{type:"application/json"}); var url=URL.createObjectURL(blob);
    var a=document.createElement("a"); a.href=url; a.download="uriage-backup-"+stamp()+".json";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); },4000); ok=true;
  }catch(e){}
  toast(ok?"バックアップを書き出しました":"書き出せませんでした。コピーをお使いください");
});
$("bkExportCopyBtn").addEventListener("click", async function(){
  var data = await collectBackup();
  if(!data.folders.length && !data.inventory.length){ toast("書き出すデータがありません"); return; }
  copyText(JSON.stringify(data));
});
var bkFileInput = document.createElement("input");
bkFileInput.type="file"; bkFileInput.accept="application/json,.json"; bkFileInput.style.display="none";
document.body.appendChild(bkFileInput);
bkFileInput.addEventListener("change", function(){
  var f = bkFileInput.files && bkFileInput.files[0]; if(!f) return;
  var reader=new FileReader();
  reader.onload=function(){ parseImport(String(reader.result||"")); };
  reader.onerror=function(){ toast("fileを読み込めませんでした"); };
  reader.readAsText(f);
});
$("bkImportBtn").addEventListener("click", function(){ bkFileInput.value=""; bkFileInput.click(); });
$("bkPasteBtn").addEventListener("click", function(){
  var v = $("bkPasteArea").value.trim();
  if(!v){ toast("データが空です"); return; }
  parseImport(v);
});
function parseImport(text){
  var data; try{ data=JSON.parse(text); }catch(e){ toast("データを読み取れませんでした"); return; }
  if(!data || data.app!=="uriage-tool" || !Array.isArray(data.folders)){ toast("対応していないデータです"); return; }
  var nInv = validInv(data).length;
  confirmDialog({
    title:"バックアップを読み込みますか？",
    body:data.folders.length+"件のファイル"+(nInv ? "と"+nInv+"件の頒布物（在庫管理）" : "")+
      "が見つかりました。今の記録に追加します（同じファイル・頒布物は、在庫数も含めてバックアップの内容で上書きされます）。",
    ok:"読み込む",
    onOk:async function(){ await applyImport(data,"merge"); }
  });
}
/* バックアップ内の在庫管理データ（Ver.2.7以前のバックアップには入っていない） */
function validInv(data){
  return (Array.isArray(data.inventory) ? data.inventory : []).filter(function(x){ return x && x.id && x.title; });
}
async function applyImport(data, mode){
  if(mode==="replace"){ for(var i=0;i<index.length;i++){ await sdel(KEY(index[i].id)); } index=[]; }
  var added=0;
  for(var j=0;j<data.folders.length;j++){
    var f=data.folders[j]; if(!f||!f.id) continue;
    await sset(KEY(f.id), f);
    var row={ id:f.id, name:f.name, date:f.date, total:total(f), locked:!!f.locked, createdAt:f.createdAt||Date.now() };
    var pos=index.findIndex(function(x){ return x.id===f.id; });
    if(pos>=0) index[pos]=row; else { index.push(row); added++; }
    if(sess && sess.id===f.id) sess = f;      // 開いているファイルも読み込んだ内容に差し替え（古い内容での上書き防止）
  }
  inventory = loadInv();
  var inv = validInv(data), invAdded = 0;
  inv.forEach(function(x){
    var p = inventory.findIndex(function(y){ return y.id===x.id; });
    if(p>=0) inventory[p]=x; else { inventory.push(x); invAdded++; }
  });
  if(inv.length) saveInv();
  await sset(IDX, index);
  renderHome();
  if(curView==="inventory") renderInventory();
  var msg = [];
  if(added) msg.push("ファイル"+added+"件");
  if(invAdded) msg.push("頒布物"+invAdded+"件");
  toast(msg.length ? msg.join("・")+"を追加しました" : "記録を更新しました");
}

/* ============ 外部出力（sale-sync.pages.dev 連携） ============ */
var EXT_KEY = "sales:extOn";
var extOn = false;
try{ extOn = JSON.parse(localStorage.getItem(EXT_KEY)||"false"); }catch(e){}
/* 外部ディスプレイの表示設定（スライドショー・お知らせ）。draft=編集中、live=表示中 */
var EXT_DISP_KEY = "sales:extDisplay";
var extDisp = { slideOn:true, slideTextOn:true, slideSec:6, draft:{ text:"サークル主離席中", color:"#FFFFFF", bg:"#201830", size:18 }, live:null };
try{
  var _ed = JSON.parse(localStorage.getItem(EXT_DISP_KEY)||"null");
  if(_ed){
    if(typeof _ed.slideOn === "boolean") extDisp.slideOn = _ed.slideOn;
    if(typeof _ed.slideTextOn === "boolean") extDisp.slideTextOn = _ed.slideTextOn;
    if(_ed.slideSec) extDisp.slideSec = Math.max(2, Math.min(120, Math.round(Number(_ed.slideSec))||6));
    if(_ed.draft) for(var _k in extDisp.draft){ if(_ed.draft[_k] != null) extDisp.draft[_k] = _ed.draft[_k]; }
    if(_ed.live && _ed.live.text) extDisp.live = _ed.live;
  }
}catch(e){}
var SS = window.SalesSync || null;

function extActive(){ return !!(SS && SS.isActive && SS.isActive()); }
/* 今の会計 = 累計 − 前回「会計完了」時点の累計（差分）。手元の累計表示は崩さない。 */
function updateCheckoutBtn(){
  var btn = $("checkoutBtn"); if(!btn) return;
  // 計算中（未確定）のファイルを開いている間は常に表示（外部出力ON/OFFに関わらずレジ方式）
  btn.classList.toggle("hidden", !(sess && !sess.locked));
}
function currentCheckout(){
  var base = (sess && sess.checkoutBase) || {};
  var items = [], total = 0;
  (sess ? (sess.items||[]) : []).forEach(function(it){
    var d = it.qty - (base[it.id]||0);
    if(d > 0){ items.push({ id:it.id, name:it.name, price:it.price, qty:d, kind:it.kind||"" }); total += it.price * d; }
  });
  return { items:items, total:total };
}
function extPayload(){
  var p;
  if(!sess) p = { title:"", items:[], total:0 };
  else {
    var c = currentCheckout();
    p = { title: sess.name + (sess.date ? "　" + sess.date : ""), total: c.total, items: c.items };
  }
  p.slide = slidePayload();
  p.notice = extDisp.live && extDisp.live.text
    ? { on:true, text:extDisp.live.text, color:extDisp.live.color, bg:extDisp.live.bg, size:extDisp.live.size }
    : { on:false };
  return p;
}
function extPush(){
  if(extOn && SS && extActive()){
    try{ SS.update(extPayload()); }catch(e){}
    if(typeof syncSlides === "function") syncSlides();
  }
}

/* 会計完了：今の会計分を1件記録し、次の会計へ（外部表示は¥0に戻る）。累計・販売数は保持。 */
$("checkoutBtn").addEventListener("click", async function(){
  if(!sess || sess.locked) return;
  var c = currentCheckout();
  if(!c.items.length){ toast("この会計に商品がありません"); return; }
  recordCheckout(c);
  await persist();
  renderItems(); renderTotal();   // 今の会計→0、売上に加算、カードは×0に戻る
  extPush(); // 差分0になり外部ディスプレイは¥0にリセット
  toast("会計完了：¥" + c.total.toLocaleString("ja-JP") + "（売上に加算）");
});

/* 1会計を記録：時刻・開始からの経過・商品別の販売数 */
function recordCheckout(c){
  var now = Date.now();
  if(!sess.checkoutBase) sess.checkoutBase = {};
  (sess.items||[]).forEach(function(it){ sess.checkoutBase[it.id] = it.qty; });
  if(!sess.checkouts) sess.checkouts = [];
  var rec = { amount:c.total, count:c.items.reduce(function(a,i){return a+i.qty;},0), ts:now,
              items: c.items.map(function(i){ return { id:i.id, qty:i.qty }; }) };
  if(sess.startedAt && !sess.stoppedAt) rec.el = now - sess.startedAt;     // 開始からの経過（ミリ秒）
  if(sess.hn){
    rec.sid = hnSid();
    rec.items = c.items.map(function(i){ var it = sess.items.find(function(x){ return x.id === i.id; }); return { id:i.id, qty:i.qty, price:i.price, name:i.name, hw:it && it.hw }; });
    setTimeout(hnSync, 0);
  }
  sess.checkouts.push(rec);
}

/* ---------- 時刻の記録（開始〜終了）。表示はバックグラウンドで1秒ごとに更新 ---------- */
var recTimer = null;
function fmtClock(ts){ var d=new Date(ts); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); }
function fmtElapsed(ms){
  var s = Math.max(0, Math.floor(ms/1000)), h = Math.floor(s/3600), m = Math.floor(s%3600/60), x = s%60;
  return h + ":" + String(m).padStart(2,"0") + ":" + String(x).padStart(2,"0");
}
function renderRec(){
  var box = $("recBox"); if(!box) return;
  if(!sess){ clearInterval(recTimer); recTimer = null; return; }
  var on = !!(sess.startedAt && !sess.stoppedAt);
  box.classList.toggle("on", on);
  if(on){
    var nRec = (sess.checkouts||[]).filter(function(c){ return c.el != null; }).length;
    $("recTitle").textContent = "記録中";
    $("recSub").innerHTML = '開始 <span class="num">'+fmtClock(sess.startedAt)+'</span>　経過 <span class="num">'+
      fmtElapsed(Date.now()-sess.startedAt)+'</span>　記録 <span class="num">'+nRec+'</span>会計<br>「終了する」で記録を停止します';
    if(!recTimer) recTimer = setInterval(renderRec, 1000);
  }else{
    clearInterval(recTimer); recTimer = null;
    $("recTitle").textContent = "時刻の記録：未開始";
    $("recSub").textContent = "「開始」を押すと、会計ごと・1分ごとの販売数をCSV用に記録します";
  }
}
$("recStartBtn").addEventListener("click", function(){
  if(!sess || sess.locked || sess.startedAt) return;
  var open = currentCheckout();
  confirmDialog({
    title: "時刻の記録を開始しますか？",
    body: "ここから「終了する」を押すまで、会計完了のたびに時刻・経過時間・商品別の販売数を記録します（CSV出力に反映）。" +
          (open.items.length ? "計算中の会計も、会計完了した時点で記録されます。" : ""),
    ok: "開始する",
    onOk: async function(){
      sess.startedAt = Date.now(); delete sess.stoppedAt;
      await persist(); renderRec();
      toast("記録を開始しました（" + fmtClock(sess.startedAt) + "）");
    }
  });
});
document.addEventListener("visibilitychange", function(){ if(!document.hidden) renderRec(); });

function refreshExtUI(){
  var tg=$("extToggle"), panel=$("extPanel"), sub=$("extStateSub"), st=$("extStatus");
  if(!tg) return;
  tg.classList.toggle("on", extOn);
  tg.setAttribute("aria-checked", extOn?"true":"false");
  sub.textContent = extOn ? "ON（外部ディスプレイに反映）" : "OFF（単独動作）";
  panel.classList.toggle("hidden", !extOn);
  $("pinInput").value = $("pinInput").value || "";
  if(extOn){
    if(extActive()){ st.className="ext-status on"; st.textContent="接続中（同期しています）"; }
    else { st.className="ext-status"; st.textContent="未接続：QR読み取りか8桁PINで接続してください"; }
  }
  if($("ntLive") && typeof NT_COLORS !== "undefined"){ try{ refreshNoticeUI(); }catch(e){} }
  if(typeof renderSlideSync === "function"){ try{ renderSlideSync(); }catch(e){} }
}
$("extToggle").addEventListener("click", function(){
  extOn = !extOn;
  try{ localStorage.setItem(EXT_KEY, JSON.stringify(extOn)); }catch(e){}
  refreshExtUI();
  updateCheckoutBtn();
  if(extOn) extPush();
  toast(extOn ? "外部出力をONにしました" : "外部出力をOFFにしました");
});

async function connectPin(pin){
  pin = (pin||"").replace(/\D/g,"");
  if(pin.length !== 8){ toast("8桁のPINを入力してください"); return; }
  if(!SS){ toast("同期モジュールを読み込めていません（通信環境をご確認ください）"); return; }
  toast("接続中…");
  var ok=false;
  try{ ok = await SS.connectWithPin(pin); }catch(e){ ok=false; }
  if(ok){
    if(!extOn){ extOn=true; try{ localStorage.setItem(EXT_KEY, JSON.stringify(true)); }catch(e){} }
    refreshExtUI(); extPush(); toast("接続しました");
  } else { refreshExtUI(); toast("接続できませんでした。PINが正しいか・期限内かご確認ください"); }
}
$("pinConnectBtn").addEventListener("click", function(){ connectPin($("pinInput").value); });
$("pinInput").addEventListener("keydown", function(e){ if(e.key==="Enter") connectPin($("pinInput").value); });

/* QRコード読み取り（カメラ／BarcodeDetector） */
$("qrScanBtn").addEventListener("click", startQR);
function startQR(){
  if(!("BarcodeDetector" in window)){
    toast("この端末はQR自動読み取りに未対応です。PINを直接入力してください");
    return;
  }
  var root=$("qrRoot");
  root.innerHTML =
    '<div class="qr-wrap"><div class="qr-head"><h3>QRコードを読み取り</h3>'+
    '<button class="qr-close" id="qrClose" aria-label="閉じる">✕</button></div>'+
    '<div class="qr-video-wrap"><video id="qrVideo" playsinline muted></video><div class="qr-frame"></div></div>'+
    '<div class="qr-hint">外部ディスプレイに表示されたPINのQRコードを枠に合わせてください</div></div>';
  var video=$("qrVideo"), stream=null, det=null, raf=null, stopped=false;
  function stop(){
    stopped=true; if(raf) cancelAnimationFrame(raf);
    try{ if(stream) stream.getTracks().forEach(function(t){ t.stop(); }); }catch(e){}
    root.innerHTML="";
  }
  $("qrClose").addEventListener("click", stop);
  (async function(){
    try{
      det = new window.BarcodeDetector({ formats:["qr_code"] });
      stream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:"environment" } });
      video.srcObject = stream; await video.play();
    }catch(e){ toast("カメラを起動できませんでした"); stop(); return; }
    async function scan(){
      if(stopped) return;
      try{
        var codes = await det.detect(video);
        if(codes && codes.length){
          var pin = String(codes[0].rawValue||"").replace(/\D/g,"").slice(0,8);
          if(navigator.vibrate){ try{ navigator.vibrate(20); }catch(e){} }
          stop();
          if(pin.length===8) connectPin(pin); else toast("PINを読み取れませんでした");
          return;
        }
      }catch(e){}
      raf = requestAnimationFrame(scan);
    }
    scan();
  })();
}

/* ============ 外部ディスプレイ：待機スライドショー／お知らせ表示 ============ */
var NT_COLORS = ["#FFFFFF","#F6C56B","#FF6B6B","#7FD4FF","#6FE0B0","#FFB3D1","#111111"];
var NT_BGS    = ["#201830","#000000","#FFFFFF","#7A1F2B","#0C1730","#0F3D2E","#F6C56B"];
function extDispSave(){ try{ localStorage.setItem(EXT_DISP_KEY, JSON.stringify(extDisp)); }catch(e){} }
function clampSec(v){ v = Math.round(Number(v)); if(!isFinite(v)) v = 6; return Math.max(2, Math.min(120, v)); }

/* 文字を枠に収める：大きさ(%)＝枠の高さに対する割合。はみ出す時だけ自動で縮小 */
function fitNotice(box, el, sizePct){
  var h = box.clientHeight; if(!h) return;
  var fs = h * sizePct / 100;
  el.style.fontSize = fs + "px";
  for(var i=0; i<40 && (box.scrollHeight > box.clientHeight + 1 || el.scrollWidth > box.clientWidth + 1); i++){
    fs *= 0.93; el.style.fontSize = fs + "px";
  }
}
function paintPreview(box, textEl, d){
  box.style.background = d.bg; box.style.color = d.color;
  textEl.textContent = d.text || "（文字を入力してください）";
  textEl.style.opacity = d.text ? "1" : ".45";
  fitNotice(box, textEl, d.size);
}
function renderSwatches(rootId, list, cur, key){
  var root = $(rootId);
  var inList = list.some(function(c){ return c.toLowerCase() === String(cur).toLowerCase(); });
  root.innerHTML = list.map(function(c){
    return '<button type="button" class="sw'+(c.toLowerCase()===String(cur).toLowerCase()?' on':'')+'" data-c="'+c+'" style="background:'+c+'" aria-label="'+c+'"></button>';
  }).join("") +
  '<label class="sw-custom'+(inList?'':' on')+'" style="'+(inList?'':'background:'+cur)+'" title="自由に選ぶ">'+
    (inList?'<span class="plus">＋</span>':'')+
    '<input type="color" data-k="'+key+'" value="'+(/^#[0-9a-f]{6}$/i.test(cur)?cur:"#ffffff")+'"></label>';
}
function refreshNoticeUI(){
  var d = extDisp.draft;
  if($("ntText").value !== d.text) $("ntText").value = d.text;
  renderSwatches("ntColorSw", NT_COLORS, d.color, "color");
  renderSwatches("ntBgSw", NT_BGS, d.bg, "bg");
  $("ntSize").value = d.size; $("ntSizeVal").textContent = d.size;
  paintPreview($("ntPreview"), $("ntPreviewText"), d);
  var live = $("ntLive");
  if(extDisp.live && extDisp.live.text){
    live.className = "nt-live on";
    live.textContent = "表示中：「" + extDisp.live.text.replace(/\n/g," ") + "」" + (extActive() ? "" : "（接続後に表示されます）");
  } else { live.className = "nt-live"; live.textContent = "外部ディスプレイ：表示していません"; }
  $("ntHideBtn").classList.toggle("hidden", !(extDisp.live && extDisp.live.text));
}
function refreshSlideUI(){
  var tg = $("slideToggle");
  tg.classList.toggle("on", !!extDisp.slideOn);
  tg.setAttribute("aria-checked", extDisp.slideOn ? "true" : "false");
  $("slideSub").textContent = extDisp.slideOn ? "ON（待機中は画像を表示）" : "OFF（待機中も計算画面のまま）";
  var tt = $("slideTextToggle");
  tt.classList.toggle("on", !!extDisp.slideTextOn);
  tt.setAttribute("aria-checked", extDisp.slideTextOn ? "true" : "false");
  $("slideTextSub").textContent = extDisp.slideTextOn ? "ON（文字のスライドも流す）" : "OFF（画像だけを流す。文字は一覧に残ります）";
  $("slideSecVal").textContent = extDisp.slideSec + "秒";
  $("slideSecBtns").querySelectorAll("[data-sec]").forEach(function(b){
    b.classList.toggle("on", Number(b.dataset.sec) === extDisp.slideSec);
  });
  if(document.activeElement !== $("slideSecInput")) $("slideSecInput").value = extDisp.slideSec;
}
function extDispChanged(){ extDispSave(); extPush(); }

$("slideToggle").addEventListener("click", function(){
  extDisp.slideOn = !extDisp.slideOn; refreshSlideUI(); extDispChanged();
  toast(extDisp.slideOn ? "待機スライドショーをONにしました" : "待機スライドショーをOFFにしました");
});
$("slideTextToggle").addEventListener("click", function(){
  extDisp.slideTextOn = !extDisp.slideTextOn; extDispSave(); refreshSlideUI();
  if(slideImgs.some(function(s){ return s.text; })) saveSlides();   // 流す内容が変わるので送り直す
  toast(extDisp.slideTextOn ? "文字のスライドをONにしました" : "文字のスライドをOFFにしました");
});
$("slideSecBtns").addEventListener("click", function(e){
  var b = e.target.closest("[data-sec]"); if(!b) return;
  extDisp.slideSec = clampSec(b.dataset.sec); refreshSlideUI(); extDispChanged();
});
$("slideSecInput").addEventListener("change", function(){
  extDisp.slideSec = clampSec(this.value); this.value = extDisp.slideSec;
  refreshSlideUI(); extDispChanged(); toast("表示時間を" + extDisp.slideSec + "秒にしました");
});

$("ntText").addEventListener("input", function(){
  extDisp.draft.text = this.value; extDispSave();
  paintPreview($("ntPreview"), $("ntPreviewText"), extDisp.draft);
});
$("ntPresets").addEventListener("click", function(e){
  var b = e.target.closest(".chip"); if(!b) return;
  extDisp.draft.text = b.textContent; extDispSave(); refreshNoticeUI();
});
function onSwatch(e){
  var b = e.target.closest(".sw"); if(!b) return;
  var key = this.id === "ntColorSw" ? "color" : "bg";
  extDisp.draft[key] = b.dataset.c; extDispSave(); refreshNoticeUI();
}
function onCustomColor(e){
  if(!e.target.matches('input[type="color"]')) return;
  extDisp.draft[e.target.dataset.k] = e.target.value; extDispSave();
  if(e.type === "change") refreshNoticeUI();
  else paintPreview($("ntPreview"), $("ntPreviewText"), extDisp.draft);
}
["ntColorSw","ntBgSw"].forEach(function(id){
  $(id).addEventListener("click", onSwatch);
  $(id).addEventListener("input", onCustomColor);
  $(id).addEventListener("change", onCustomColor);
});
$("ntSize").addEventListener("input", function(){
  extDisp.draft.size = Number(this.value); $("ntSizeVal").textContent = this.value; extDispSave();
  paintPreview($("ntPreview"), $("ntPreviewText"), extDisp.draft);
});
window.addEventListener("resize", function(){ paintPreview($("ntPreview"), $("ntPreviewText"), extDisp.draft); });

/* 文字入力中の画面：キーボードが出たら、残りの見えている範囲にプレビュー＋入力欄を固定表示する。
   キーボードが出ない環境（PCなど）では通常の配置のまま */
(function(){
  var vv = window.visualViewport; if(!vv) return;
  var ta = $("ntText"), panel = $("ntPanel"), body = document.body;
  var KB_MIN = 150;      // これ以上縮んだらキーボードとみなす(px)
  var fullH = {};        // 画面幅ごとの「キーボードなし」の高さ
  var editing = false, holder = null;

  function layout(){
    var h = vv.height, w = vv.width, st = body.style;
    var wide = h < 300 && w > h * 1.5, pw;
    if(wide) pw = Math.min((h - 14) * 16 / 9, (w - 40) * 0.55);
    else     pw = Math.min(w - 28, 720, Math.max(90, h - 14 - 36 - 34 - 24 - 66) * 16 / 9);  // 余白・見出し・候補・入力欄を除いた残り
    body.classList.toggle("nt-wide", wide);
    st.setProperty("--nt-top", vv.offsetTop + "px");
    st.setProperty("--nt-h", h + "px");
    st.setProperty("--nt-pw", Math.floor(pw) + "px");
    paintPreview($("ntPreview"), $("ntPreviewText"), extDisp.draft);
  }
  function enter(){
    editing = true;
    holder = document.createElement("div");           // 固定表示の間、元の場所の高さを保つ
    holder.style.height = panel.offsetHeight + "px";
    panel.parentNode.insertBefore(holder, panel);
    body.classList.add("nt-editing");
    layout();
  }
  function leave(){
    if(!editing) return;
    editing = false;
    body.classList.remove("nt-editing", "nt-wide");
    if(holder){ holder.remove(); holder = null; }
    paintPreview($("ntPreview"), $("ntPreviewText"), extDisp.draft);
    var y = panel.getBoundingClientRect().top + window.scrollY - 60;
    window.scrollTo(0, Math.max(0, y));
  }
  function check(){
    var w = Math.round(vv.width), h = vv.height;
    fullH[w] = Math.max(fullH[w] || 0, h);
    var kb = fullH[w] - h > KB_MIN;
    if(!kb && !editing) return;
    if(document.activeElement !== ta){ leave(); return; }
    if(kb){ if(editing) layout(); else enter(); }
    else ta.blur();                                    // 端末側の操作でキーボードだけ閉じた時
  }
  vv.addEventListener("resize", check);
  vv.addEventListener("scroll", function(){ if(editing) layout(); });
  ta.addEventListener("focus", check);
  ta.addEventListener("blur", leave);
  /* 「完了」やテンプレートを押した瞬間にキーボードが閉じて、ボタンの位置がずれるのを防ぐ */
  ["ntDoneBtn","ntPresets"].forEach(function(id){
    $(id).addEventListener("mousedown", function(e){ if(editing) e.preventDefault(); });
  });
  $("ntDoneBtn").addEventListener("click", function(){ ta.blur(); });
  check();
})();

/* 表示する：確認ダイアログでプレビュー → OKで外部ディスプレイへ */
$("ntShowBtn").addEventListener("click", function(){
  var d = extDisp.draft;
  if(!String(d.text||"").trim()){ toast("表示する文字を入力してください"); return; }
  confirmDialog({
    title: "お知らせを表示しますか？",
    body: extActive() ? "外部ディスプレイの全面にこの内容を表示します。解除するまで計算画面より優先されます。"
                      : "まだ外部ディスプレイに接続していません。接続するとこの内容で表示されます。",
    recap: '<div class="nt-preview" id="ntDlgPreview"><div class="nt-text" id="ntDlgText"></div></div>',
    ok: "OK・表示する",
    onOk: function(){
      extDisp.live = { text:d.text, color:d.color, bg:d.bg, size:d.size };
      extDispChanged(); refreshNoticeUI();
      toast(extActive() ? "お知らせを表示しました" : "接続後に表示されます");
    }
  });
  requestAnimationFrame(function(){ var b=$("ntDlgPreview"); if(b) paintPreview(b, $("ntDlgText"), d); });
});
$("ntHideBtn").addEventListener("click", function(){
  extDisp.live = null; extDispChanged(); refreshNoticeUI();
  toast("お知らせ表示を解除しました");
});

/* ---------- スライドショー画像（この端末のIndexedDBに保存 → 外部ディスプレイへ送信） ---------- */
var SLIDE_MAX = 20;                         // サーバー側の上限と同じ
var SLIDE_SENT_KEY = "sales:slideSent";     // どのセッションにどの版を送ったか
var slideImgs = [];                         // [{id, data, text?}]  text={text,color,bg,size} があれば文字スライド
var slideVer = "";
var slideSent = null; try{ slideSent = JSON.parse(localStorage.getItem(SLIDE_SENT_KEY)||"null"); }catch(e){}
var slideBusy = false, slideErr = "";

function sidb(){
  return new Promise(function(res, rej){
    var r = indexedDB.open("sales-slides", 1);
    r.onupgradeneeded = function(){ r.result.createObjectStore("kv"); };
    r.onsuccess = function(){ res(r.result); }; r.onerror = function(){ rej(r.error); };
  });
}
function sidbGet(k){ return sidb().then(function(db){ return new Promise(function(res,rej){
  var q = db.transaction("kv","readonly").objectStore("kv").get(k); q.onsuccess=function(){ res(q.result||null); }; q.onerror=function(){ rej(q.error); }; }); }); }
function sidbSet(k,v){ return sidb().then(function(db){ return new Promise(function(res,rej){
  var t = db.transaction("kv","readwrite"); t.objectStore("kv").put(v,k); t.oncomplete=function(){ res(); }; t.onerror=function(){ rej(t.error); }; }); }); }

/* 実際に流すスライド（「入力した文字も流す」がOFFの間は文字を除く） */
function liveSlides(){ return slideImgs.filter(function(s){ return !s.text || extDisp.slideTextOn; }); }
function slideSentOk(){
  var sid = SS && SS.sessionId ? SS.sessionId() : null;
  return !!(sid && slideSent && slideSent.sid === sid && slideSent.ver === slideVer);
}
function slidePayload(){
  var ok = slideSentOk();
  return { on: !!extDisp.slideOn, sec: extDisp.slideSec, ver: ok ? slideVer : "", count: ok ? liveSlides().length : 0 };
}
async function saveSlides(){
  slideVer = Date.now().toString(36) + Math.random().toString(36).slice(2,6);
  try{ await sidbSet("slides", { ver:slideVer, list:slideImgs }); }catch(e){ toast("画像を保存できませんでした（容量不足の可能性）"); }
  renderSlides(); syncSlides();
}
function downscaleSlide(file){
  return new Promise(function(res, rej){
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function(){
      var w = img.naturalWidth, h = img.naturalHeight, sc = Math.min(1, 1600 / Math.max(w, h));
      w = Math.round(w*sc); h = Math.round(h*sc);
      var c = document.createElement("canvas"); c.width = w; c.height = h;
      var g = c.getContext("2d"); g.fillStyle = "#ffffff"; g.fillRect(0,0,w,h); g.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      res(c.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = function(){ URL.revokeObjectURL(url); rej(new Error("load")); };
    img.src = url;
  });
}
function renderSlides(){
  var g = $("slideGrid"); if(!g) return;
  $("slideCount").textContent = slideImgs.length + "/" + SLIDE_MAX;
  if(!slideImgs.length){ g.innerHTML = '<div class="sl-empty">まだ何もありません。「画像を追加」「文字を追加」から登録してください</div>'; }
  else g.innerHTML = slideImgs.map(function(s, i){
    return '<div class="sl-item'+(s.text?' tx'+(extDisp.slideTextOn?'':' off'):'')+'"'+(s.text?' style="background:'+escAttr(s.text.bg)+'"':'')+'>'+
      '<img src="'+s.data+'" alt="'+(s.text?escAttr(s.text.text):'')+'"'+(s.text?' data-edit="'+i+'"':'')+'><span class="no">'+(i+1)+'</span>'+
      (s.text?'<span class="tag">'+(extDisp.slideTextOn?'文字':'OFF')+'</span>':'')+
      '<button type="button" class="rm" data-rm="'+i+'" aria-label="削除">✕</button>'+
      '<div class="mv"><button type="button" data-mv="'+i+'" data-d="-1" aria-label="前へ"'+(i===0?' disabled':'')+'>‹</button>'+
      '<button type="button" data-mv="'+i+'" data-d="1" aria-label="後ろへ"'+(i===slideImgs.length-1?' disabled':'')+'>›</button></div></div>';
  }).join("");
  $("slideAddRow").classList.toggle("hidden", slideImgs.length >= SLIDE_MAX);
  refreshNtEdit();
  renderSlideSync();
}
function renderSlideSync(){
  var el = $("slideSync"); if(!el) return;
  if(!slideImgs.length){ el.className = "nt-live"; el.textContent = "画像・文字は未登録です（外部ディスプレイ側で登録した画像があればそちらを表示）"; return; }
  if(!extOn || !extActive()){ el.className = "nt-live"; el.textContent = liveSlides().length + "枚：外部ディスプレイに接続すると自動で送信します"; return; }
  if(slideBusy){ el.className = "nt-live"; el.textContent = "外部ディスプレイへ送信中…"; return; }
  if(slideErr){ el.className = "nt-live err"; el.textContent = slideErr; return; }
  if(slideSentOk()){ el.className = "nt-live ok"; el.textContent = liveSlides().length + "枚を外部ディスプレイに送信済み"; return; }
  el.className = "nt-live"; el.textContent = "送信待ち…";
}
async function syncSlides(){
  if(!extOn || !SS || !SS.pushMedia || !extActive()) { renderSlideSync(); return; }
  if(slideBusy || slideSentOk()) { renderSlideSync(); return; }
  var sid = SS.sessionId(), ver = slideVer;
  slideBusy = true; slideErr = ""; renderSlideSync();
  var r = await SS.pushMedia(liveSlides().map(function(s){ return s.data; }), ver);
  slideBusy = false;
  if(r && r.ok){
    slideSent = { sid:sid, ver:ver };
    try{ localStorage.setItem(SLIDE_SENT_KEY, JSON.stringify(slideSent)); }catch(e){}
    try{ SS.update(extPayload()); }catch(e){}       // 新しい版番号を外部ディスプレイへ知らせる
    if(ver !== slideVer) return syncSlides();       // 送信中に変更があれば続けて送る
  }else{
    slideErr = (r && r.message) ? "送信できませんでした：" + r.message : "送信できませんでした。通信状況を確認してください（タップで再送）";
  }
  renderSlideSync();
}
$("slideSync").addEventListener("click", function(){ if(slideErr){ slideErr = ""; syncSlides(); } });
$("slideAddBtn").addEventListener("click", function(){ $("slideFile").click(); });
$("slideFile").addEventListener("change", async function(e){
  var files = Array.prototype.slice.call(e.target.files || []); e.target.value = "";
  if(!files.length) return;
  var room = SLIDE_MAX - slideImgs.length;
  if(room <= 0){ toast("画像は最大" + SLIDE_MAX + "枚までです"); return; }
  toast("画像を読み込み中…");
  var added = 0;
  for(var i=0; i<files.length && added<room; i++){
    try{ slideImgs.push({ id:uid(), data: await downscaleSlide(files[i]) }); added++; }catch(err){}
  }
  await saveSlides();
  toast(added + "枚追加しました" + (files.length > room ? "（上限" + SLIDE_MAX + "枚のため一部は追加していません）" : ""));
});
$("slideGrid").addEventListener("click", function(e){
  var rm = e.target.closest("[data-rm]"), mv = e.target.closest("[data-mv]"), ed = e.target.closest("[data-edit]");
  if(ed){ startNtEdit(slideImgs[Number(ed.dataset.edit)]); return; }
  if(rm){
    var i = Number(rm.dataset.rm), kind = slideImgs[i].text ? "文字" : "画像";
    confirmDialog({ title:"この" + kind + "を削除しますか？", body:(i+1) + "枚目の" + kind + "をスライドショーから外します。",
      ok:"削除する", danger:true, onOk:function(){ slideImgs.splice(i,1); saveSlides(); toast("削除しました"); } });
  }else if(mv && !mv.disabled){
    var a = Number(mv.dataset.mv), b = a + Number(mv.dataset.d);
    if(b < 0 || b >= slideImgs.length) return;
    var t = slideImgs[a]; slideImgs[a] = slideImgs[b]; slideImgs[b] = t;
    saveSlides();
  }
});

/* ---------- 文字スライド：お知らせの文字を16:9の画像にしてスライドショーへ ----------
   画像として送るので、外部ディスプレイ側は通常の画像と同じ扱い */
var ntEditId = null, ntPrevDraft = null, ntSlideBusy = false;

async function renderTextSlide(d){
  var W = 1600, H = 900;
  var fam = getComputedStyle(document.body).fontFamily;
  try{   // 文字に使うWebフォントを先に読み込む（圏外でも止まらないよう最大3秒）
    await Promise.race([ document.fonts.load('900 40px ' + fam, d.text), new Promise(function(r){ setTimeout(r, 3000); }) ]);
  }catch(e){}
  // プレビューと同じ部品で組んでから各行の位置を読み取り、改行位置をプレビューと一致させる
  var box = document.createElement("div"), el = document.createElement("div");
  box.className = "nt-preview"; el.className = "nt-text";
  box.style.cssText = "position:fixed;left:-99999px;top:0;width:" + W + "px;height:" + H + "px;border:0;border-radius:0;padding:" + (W*0.04) + "px " + (W*0.05) + "px";
  box.appendChild(el); document.body.appendChild(box);
  try{
    paintPreview(box, el, d);
    var fs = parseFloat(el.style.fontSize), o = box.getBoundingClientRect();
    var node = el.firstChild, range = document.createRange(), lines = [], pos = 0;
    Array.from(node.data).forEach(function(ch){
      range.setStart(node, pos); pos += ch.length; range.setEnd(node, pos);
      if(ch === "\n") return;
      var r = range.getBoundingClientRect(), last = lines[lines.length-1];
      if(!r.height) { if(last) last.t += ch; return; }
      var mid = (r.top + r.bottom) / 2 - o.top;
      if(last && Math.abs(last.y - mid) < fs * 0.5) last.t += ch;
      else lines.push({ t:ch, y:mid });
    });
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var g = c.getContext("2d");
    g.fillStyle = d.bg; g.fillRect(0, 0, W, H);
    g.fillStyle = d.color; g.font = "900 " + fs + "px " + fam; g.textAlign = "center"; g.textBaseline = "alphabetic";
    var mt = g.measureText("あ");
    var dy = ((mt.fontBoundingBoxAscent || fs*0.88) - (mt.fontBoundingBoxDescent || fs*0.12)) / 2;
    lines.forEach(function(l){ g.fillText(l.t.trim(), W/2, l.y + dy); });
    return c.toDataURL("image/jpeg", 0.92);
  } finally { box.remove(); }
}
function copyDraft(){ var d = extDisp.draft; return { text:d.text, color:d.color, bg:d.bg, size:d.size }; }
function slideIndexOf(id){ for(var i=0;i<slideImgs.length;i++) if(slideImgs[i].id === id) return i; return -1; }
function scrollToNotice(){ window.scrollTo({ top: Math.max(0, $("ntPanel").getBoundingClientRect().top + window.scrollY - 60), behavior:"smooth" }); }
function refreshNtEdit(){
  var i = ntEditId ? slideIndexOf(ntEditId) : -1;
  if(ntEditId && i < 0){ endNtEdit(); return; }        // 編集中のスライドが削除された時
  var on = i >= 0;
  $("ntEditing").classList.toggle("hidden", !on);
  $("ntEditing").textContent = on ? "スライドショー" + (i+1) + "枚目の文字を編集中" : "";
  $("ntShowBtn").classList.toggle("hidden", on);
  $("ntEditCancel").classList.toggle("hidden", !on);
  $("ntSlideBtn").textContent = on ? (i+1) + "枚目のスライドを更新" : "スライドショーに追加";
  $("ntSlideBtn").className = "btn " + (on ? "btn-primary" : "btn-ghost");
}
function startNtEdit(s){
  if(!s || !s.text) return;
  if(!ntEditId) ntPrevDraft = copyDraft();             // 書きかけのお知らせは編集後に戻す
  ntEditId = s.id;
  Object.assign(extDisp.draft, s.text); extDispSave();
  refreshNoticeUI(); refreshNtEdit(); scrollToNotice();
}
function endNtEdit(){
  ntEditId = null;
  if(ntPrevDraft){ Object.assign(extDisp.draft, ntPrevDraft); ntPrevDraft = null; extDispSave(); refreshNoticeUI(); }
  refreshNtEdit();
}
$("slideTextBtn").addEventListener("click", function(){
  if(ntEditId) endNtEdit();
  scrollToNotice(); toast("文字を作って「スライドショーに追加」を押してください");
});
$("ntEditCancel").addEventListener("click", endNtEdit);
$("ntSlideBtn").addEventListener("click", async function(){
  if(ntSlideBusy) return;
  var d = copyDraft();
  if(!String(d.text||"").trim()){ toast("表示する文字を入力してください"); return; }
  if(ntEditId){
    var id = ntEditId; ntSlideBusy = true;
    try{
      var data = await renderTextSlide(d), i = slideIndexOf(id);
      if(i >= 0){ slideImgs[i] = { id:id, data:data, text:d }; if(ntEditId === id) endNtEdit(); await saveSlides(); toast((i+1) + "枚目を更新しました"); }
    }catch(e){ toast("スライドを更新できませんでした"); }
    ntSlideBusy = false; return;
  }
  var n = slideImgs.length;
  if(n >= SLIDE_MAX){ toast("スライドは最大" + SLIDE_MAX + "枚までです"); return; }
  var at = n, opts = "";
  for(var k=0;k<=n;k++) opts += '<option value="'+k+'"'+(k===n?' selected':'')+'>'+(k+1)+'枚目'+(n===0?'':k===0?'（いちばん最初）':k===n?'（いちばん最後）':'')+'</option>';
  confirmDialog({
    title: "スライドショーに追加しますか？",
    body: "待機スライドショーの1枚として、画像と一緒に順番に流れます。",
    recap: '<div class="nt-preview" id="ntDlgPreview"><div class="nt-text" id="ntDlgText"></div></div>'+
           '<label class="u-label" for="slPos" style="margin:12px 0 4px">何枚目に入れるか</label><select class="sl-pos" id="slPos">'+opts+'</select>',
    ok: "追加する",
    onOk: async function(){
      if(ntSlideBusy) return; ntSlideBusy = true;
      try{
        var data = await renderTextSlide(d);
        if(slideImgs.length >= SLIDE_MAX){ toast("スライドは最大" + SLIDE_MAX + "枚までです"); }
        else{
          at = Math.min(at, slideImgs.length);
          slideImgs.splice(at, 0, { id:uid(), data:data, text:d });
          await saveSlides();
          toast((at+1) + "枚目に追加しました" + (!extDisp.slideOn ? "（待機スライドショーは現在OFFです）" : !extDisp.slideTextOn ? "（「入力した文字も流す」は現在OFFです）" : ""));
        }
      }catch(e){ toast("スライドに追加できませんでした"); }
      ntSlideBusy = false;
    }
  });
  $("slPos").addEventListener("change", function(){ at = Number(this.value); });
  requestAnimationFrame(function(){ var b=$("ntDlgPreview"); if(b) paintPreview(b, $("ntDlgText"), d); });
});

sidbGet("slides").then(function(v){
  if(v && Array.isArray(v.list)){ slideImgs = v.list; slideVer = v.ver || ""; }
  renderSlides(); extPush();
}).catch(function(){ renderSlides(); });

/* ユーティリティを開いた時にプレビューを描き直す（非表示中はサイズが0のため） */
document.querySelectorAll('.tab[data-view="utility"]').forEach(function(t){
  t.addEventListener("click", function(){ requestAnimationFrame(function(){ refreshNoticeUI(); refreshSlideUI(); }); });
});
refreshSlideUI(); refreshNoticeUI();

/* ============ 頒布ノートとの同期 ============
   頒布ノートの「売上計算ツールで会計する」が作るリンク（#hanpu=番号）で、1つのイベントと1つのファイルをつなぐ。
   在庫の正は頒布ノート。会計は、番号（sid）を付けてこの端末に保存してから送るので、圏外でも続けられ、
   何度届いても頒布ノートでは1回しか数えない。
   画面の在庫 = 頒布ノートの在庫（it.srv） − まだ届いていない会計 − 会計前の数
     s.hn       { key, event, circle, end, state, totals, at }
     it.hw      頒布ノートの作品番号。it.off は、もう売らない行（イベントから外れた・値段が変わった）
     c.sid / c.sent / c.bad   会計の番号 / 届いた / 受け付けられなかった
     s.voids    取り消した会計（vsent = 取り消しが届いた） */
var HN_APP = "https://hanpu-note.pages.dev/app";
var HN_API = window.HANPU_API || "https://hanpu-note.pages.dev/api/tool/sync";
var hnBusy = false, hnAgain = false, hnTimer = null, hnTouch = Date.now();
function hnSid(){ var a = crypto.getRandomValues(new Uint8Array(12)); return Array.prototype.map.call(a, function(b){ return ("0"+b.toString(16)).slice(-2); }).join(""); }
function hnOpenQty(s, it){ return it.qty - ((s.checkoutBase||{})[it.id] || 0); }
/* まだ届いていない分（会計は＋、取り消しは−）。作品ごと */
function hnPendingQty(s){
  var out = {}, hw = {};
  (s.items||[]).forEach(function(it){ hw[it.id] = it.hw; });
  function add(c, k){ (c.items||[]).forEach(function(x){ var w = hw[x.id]; if(w) out[w] = (out[w]||0) + k * x.qty; }); }
  (s.checkouts||[]).forEach(function(c){ if(c.sid && !c.sent && !c.bad) add(c, 1); });
  (s.voids||[]).forEach(function(c){ if(c.sent && !c.vsent) add(c, -1); });
  return out;
}
function hnLeft(s, it){
  var open = 0;
  s.items.forEach(function(x){ if(x.hw === it.hw) open += hnOpenQty(s, x); });
  return (it.srv||0) - (hnPendingQty(s)[it.hw]||0) - open;
}
function hnWaiting(s){
  return (s.checkouts||[]).filter(function(c){ return c.sid && !c.sent && !c.bad; }).length +
         (s.voids||[]).filter(function(c){ return !c.vsent; }).length;
}
/* 在庫管理タブの同じ作品にも、在庫を映す */
var hnLive = {};   // 同期中の作品
function hnMirror(s){
  if(!s.hn || s.locked) return;
  s.items.forEach(function(it){ if(it.hw) hnLive[it.hw] = true; });
  inventory = loadInv();
  var before = JSON.stringify(inventory);
  s.items.forEach(function(it){
    if(!it.hw || it.off) return;
    var x = inventory.find(function(i){ return i.hid === it.hw; });
    if(!x){ x = { id: uid(), hid: it.hw, createdAt: Date.now() }; inventory.push(x); }
    x.title = it.name; x.price = it.price; x.kind = it.kind; x.stock = hnLeft(s, it); x.event = s.name; x.date = s.date;
  });
  if(JSON.stringify(inventory) !== before){ saveInv(); if(curView === "inventory") renderInventory(); }
}
/* 会計の取り消し：売上と数から外し、記録は voids に移す */
function hnUndo(s, c, fromServer){
  s.checkouts = s.checkouts.filter(function(x){ return x !== c; });
  c.items.forEach(function(x){
    var it = s.items.find(function(i){ return i.id === x.id; });
    if(!it) return;
    it.qty -= x.qty; s.checkoutBase[it.id] = Math.max(0, (s.checkoutBase[it.id]||0) - x.qty);
  });
  c.voidAt = Date.now(); c.vsent = !!fromServer;
  (s.voids = s.voids || []).push(c);
}
async function hnSave(s){
  await sset(KEY(s.id), s);
  var row = index.find(function(f){ return f.id === s.id; });
  if(row){ row.total = total(s); row.name = s.name; row.date = s.date; }
  await sset(IDX, index);
}
/* 頒布ノートからの返事を、ファイルに反映する */
function hnApply(s, d){
  s.hn.event = d.event.id; s.hn.circle = d.circle; s.hn.totals = d.totals; s.hn.at = Date.now(); s.hn.exp = d.expires_at;
  var done = {}, rej = {}, vd = {}, gone = {};
  d.done.forEach(function(k){ done[k] = 1; }); d.rejected.forEach(function(k){ rej[k] = 1; });
  d.voided.forEach(function(k){ vd[k] = 1; }); d.gone.forEach(function(k){ gone[k] = 1; });
  (s.checkouts||[]).concat(s.voids||[]).forEach(function(c){ if(done[c.sid]) c.sent = 1; else if(rej[c.sid]) c.bad = 1; });
  (s.voids||[]).forEach(function(c){ if(vd[c.sid] || gone[c.sid] || c.bad) c.vsent = true; });
  (s.checkouts||[]).filter(function(c){ return c.sid && gone[c.sid]; }).forEach(function(c){ hnUndo(s, c, true); });
  if(s.locked) return;
  s.name = d.event.name; s.date = hnDate(d.event.start_at);
  var ids = {};
  d.works.forEach(function(w){
    ids[w.id] = true;
    var price = w.price || 0, same = s.items.filter(function(i){ return i.hw === w.id; });
    var it = same.find(function(i){ return i.price === price; }), cur = same.find(function(i){ return !i.off; });
    if(!it && cur && !((s.checkoutBase||{})[cur.id] > 0) && !(s.voids||[]).some(function(c){ return c.items.some(function(x){ return x.id === cur.id; }); })){ it = cur; it.price = price; }
    if(!it){ it = { id: uid(), hw: w.id, price: price, qty: 0, stock: null }; s.items.push(it); }
    // 値段が変わったら、売れた分は前の値段の行に残し、会計前の数だけ新しい行へ移す
    same.forEach(function(o){
      if(o === it) return;
      var n = hnOpenQty(s, o); if(n > 0){ o.qty -= n; it.qty += n; if(selId === o.id) selId = it.id; }
      o.off = true;
    });
    delete it.off; it.name = w.name; it.kind = w.kind || "";
    s.items.forEach(function(i){ if(i.hw === w.id) i.srv = w.stock; });
  });
  s.items = s.items.filter(function(i){
    if(!i.hw || ids[i.hw]) return !i.off || i.qty > 0 || hnUsed(s, i.id);
    if(hnOpenQty(s, i) > 0) return true;                      // 数えている途中のものは、会計が済むまで残す
    i.off = true; return i.qty > 0 || hnUsed(s, i.id);
  });
}
function hnUsed(s, id){ return (s.checkouts||[]).concat(s.voids||[]).some(function(c){ return (c.items||[]).some(function(x){ return x.id === id; }); }); }
function hnDate(ms){ var d = new Date(ms), p = function(x){ return String(x).padStart(2,"0"); }; return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate()); }
async function hnCall(key, sales, voids){
  var ctl = typeof AbortController === "function" ? new AbortController() : null;
  var lim = setTimeout(function(){ if(ctl) ctl.abort(); }, 15000);
  try{
    var r = await fetch(HN_API, { method:"POST", headers:{ "content-type":"application/json", "x-tool-key":key }, body:JSON.stringify({ sales:sales, voids:voids }), signal: ctl ? ctl.signal : undefined });
    var d = await r.json();
    if(!r.ok || !d.ok){ var e = new Error(d.error || "エラーが起きました"); e.status = r.status; throw e; }
    return d;
  }catch(e){ if(!e.status) e.offline = true; throw e; }
  finally{ clearTimeout(lim); }
}
async function hnSyncOne(id){
  var get = async function(){ return sess && sess.id === id ? sess : await sget(KEY(id)); };
  var s = await get(); if(!s || !s.hn) return;
  // 取り消した会計も、届いていなければ先に会計として送る（頒布ノートに取り消しの記録を残す）
  var send = (s.checkouts||[]).concat(s.voids||[]).filter(function(c){ return c.sid && !c.sent && !c.bad; }).slice(0, 50);
  var ids = {}; send.forEach(function(c){ ids[c.sid] = 1; });
  var voids = (s.voids||[]).filter(function(c){ return !c.vsent && (c.sent || ids[c.sid]); }).slice(0, 50).map(function(c){ return c.sid; });
  var hw = {}; s.items.forEach(function(it){ hw[it.id] = it; });
  var body = send.map(function(c){
    var m = {}, list = [];
    c.items.forEach(function(x){
      var it = hw[x.id], w = x.hw || (it && it.hw), p = x.price != null ? x.price : (it ? it.price : 0);
      if(m[w]) m[w].qty += x.qty; else { m[w] = { work:w, price:p, qty:x.qty }; list.push(m[w]); }
    });
    return { id:c.sid, at:c.ts, items:list };
  });
  var state = "", d = null;
  try{ d = await hnCall(s.hn.key, body, voids); }
  catch(e){ state = e.offline ? "off" : e.status === 401 ? "key" : "err"; }
  s = await get(); if(!s || !s.hn) return;                      // 待っている間に変わっているかもしれないので、読み直す
  var before = JSON.stringify([s.items, s.checkouts, s.name, s.hn.totals, s.hn.state]);
  if(d) hnApply(s, d);
  s.hn.state = state;
  await hnSave(s);
  if(d) hnMirror(s);
  if(sess && sess.id === s.id && curView === "editor"){
    if(JSON.stringify([s.items, s.checkouts, s.name, s.hn.totals, s.hn.state]) !== before){
      $("sessTitle").textContent = s.name; $("sessDate").textContent = s.date || "";
      renderItems(); renderTotal(); extPush();
    } else hnBar();
  }
  if(d && hnWaiting(s)) hnAgain = true;
}
async function hnSync(){
  if(hnBusy){ hnAgain = true; return; }
  hnBusy = true;
  try{
    for(var i=0;i<index.length;i++){
      var s = sess && sess.id === index[i].id ? sess : await sget(KEY(index[i].id));
      if(!s || !s.hn) continue;
      // 開いていないファイルや記録済みのファイルは、送り残しがあるときだけ
      if(hnWaiting(s) || (sess === s && !s.locked)) await hnSyncOne(s.id);
    }
  }catch(e){}
  hnBusy = false;
  if(hnAgain){ hnAgain = false; setTimeout(hnSync, 300); }
}
function hnLoop(){
  clearTimeout(hnTimer);
  if(!document.hidden) hnSync();
  hnTimer = setTimeout(hnLoop, Date.now() - hnTouch > 600000 ? 60000 : 20000);   // 10分さわらなければ、間隔をあける
}
document.addEventListener("pointerdown", function(){ hnTouch = Date.now(); });
document.addEventListener("visibilitychange", function(){ if(!document.hidden) hnLoop(); });
window.addEventListener("online", hnLoop);

/* 計算画面の上に出す、同期の様子と全体の売上 */
function hnBar(){
  var el = $("hnBar"), h = sess && sess.hn;
  $("hnAdd").classList.toggle("hidden", !!h);
  el.classList.toggle("hidden", !h);
  if(!h) return;
  var n = hnWaiting(sess), bad = (sess.checkouts||[]).filter(function(c){ return c.bad; }).length, t = h.totals;
  var msg = h.state === "off" ? "圏外です。会計は続けられます。つながったら自動で送ります"
    : h.state === "key" ? "リンクの期限が切れたか、取り消されました。頒布ノートから、もう一度つないでください"
    : h.state === "err" ? "頒布ノートから返事がありません。自動で再試行します"
    : h.at ? "同期中（最終 " + fmtClock(h.at) + "）" : "接続しています…";
  el.innerHTML = '<div class="hn-top"><b>頒布ノート「'+esc(h.circle||"")+'」と同期</b></div>'+
    '<div class="ext-status '+(h.state ? "err" : "on")+'">'+msg+(n ? '<br>未送信 '+n+'件（この端末に保存済み）' : '')+'</div>'+
    (bad ? '<div class="ext-status err">受け付けられなかった会計が'+bad+'件あります。「会計の記録」で確かめてください。</div>' : '')+
    (t ? '<div class="hn-sum"><span>全部の端末の売上</span><b class="num">'+yen(t.sum + t.psum)+'</b></div>'+
      '<div class="hn-sub num">会計 '+t.n+'件 '+yen(t.sum)+'　取り置き '+t.pn+'件 '+yen(t.psum)+'</div>' : '')+
    '<div class="hn-acts"><button class="btn btn-ghost" data-hn="log">会計の記録</button><button class="btn btn-ghost" data-hn="now">今すぐ同期</button></div>';
}
$("hnBar").addEventListener("click", async function(e){
  var b = e.target.closest("[data-hn]"); if(!b) return;
  if(b.dataset.hn === "log") return hnLog();
  b.disabled = true; await hnSyncOne(sess.id); hnBar();
  toast(sess.hn.state ? "同期できませんでした" : "同期しました");
});
function hnLog(){
  var s = sess, names = {}; s.items.forEach(function(i){ names[i.id] = i.name; });
  var rows = (s.checkouts||[]).filter(function(c){ return c.sid; }).concat(s.voids||[]).sort(function(a,b){ return b.ts - a.ts; });
  sheet("会計の記録（この端末）", rows.length ? '<div class="pick-list hn-log">'+rows.map(function(c){
    return '<div class="pickrow hn-row'+(c.voidAt ? " done" : "")+'"><div class="pk-main"><div class="pk-title">'+yen(c.amount)+'</div><div class="pk-sub">'+c.items.map(function(x){ return esc(names[x.id] || x.name || "商品") + " ×" + x.qty; }).join("、")+
      '<br>'+fmtClock(c.ts)+' ／ '+(c.voidAt ? "取り消し済み"+(c.vsent ? "" : "（未送信）") : c.bad ? "受け付けられませんでした" : c.sent ? "送信済み" : "未送信")+'</div></div>'+
      (c.voidAt ? '' : '<button class="btn btn-danger hn-x" data-undo="'+c.sid+'">取り消す</button>')+'</div>';
  }).join("")+'</div>' : '<div class="empty" style="margin-top:4px">まだ会計がありません。</div>');
  var list = document.querySelector(".hn-log"); if(!list) return;
  list.addEventListener("click", function(e){
    var b = e.target.closest("[data-undo]"); if(!b) return;
    var c = s.checkouts.find(function(x){ return x.sid === b.dataset.undo; }); if(!c) return;
    confirmDialog({ title:"この会計を取り消しますか？", body: yen(c.amount)+"の会計を取り消し、在庫を元に戻します。頒布ノートの売上からも外れます。", ok:"取り消す", danger:true, onOk: async function(){
      if(s.checkouts.indexOf(c) < 0) return;
      hnUndo(s, c, false); await hnSave(s); hnMirror(s);
      if(sess === s){ renderItems(); renderTotal(); extPush(); }
      hnLog(); toast("取り消しました"); hnSync();
    }});
  });
}
/* リンクを開いた・貼り付けたとき */
function hnKey(text){ var m = String(text||"").match(/(?:#hanpu=|^\s*)([0-9a-f]{48})\s*$/); return m ? m[1] : ""; }
async function hnConnect(text){
  var key = hnKey(text), d;
  if(!key){ toast("頒布ノートのリンクを読み取れませんでした"); return; }
  toast("頒布ノートにつないでいます…");
  try{ d = await hnCall(key, [], []); }
  catch(e){ confirmDialog({ title:"つなげませんでした", body: e.status === 401 ? "このリンクは使えません。期限が切れたか、取り消された可能性があります。頒布ノートで新しいリンクを作ってください。" : e.offline ? "通信できませんでした。電波のあるところで、もう一度お試しください。" : esc(e.message), ok:"もう一度試す", onOk:function(){ hnConnect(text); } }); return; }
  // 同じイベントのファイルがあれば、そこにつなぐ（未送信の会計もこの番号で送れるようになる）
  var old = null;
  for(var i=0;i<index.length;i++){
    var s = await sget(KEY(index[i].id));
    if(!s || !s.hn || s.hn.event !== d.event.id) continue;
    if(sess && sess.id === s.id) s = sess;
    s.hn.key = key; s.hn.state = ""; await hnSave(s);
    if(!s.locked) old = s;
  }
  if(old){ closeSheet(); openEditor(old); await hnSyncOne(old.id); hnLoop(); toast("頒布ノートとつなぎました"); return; }
  confirmDialog({
    title: "頒布ノートと同期しますか？",
    body: "「"+esc(d.circle)+"」の「"+esc(d.event.name)+"」のファイルを作ります。会計をするたびに、頒布ノートの在庫と売上に反映されます。",
    recap: '<div><span>作品</span><span class="num">'+d.works.length+'件</span></div>',
    ok: "同期する",
    onOk: async function(){
      var s = { id: uid(), name: d.event.name, date: hnDate(d.event.start_at), items: [], locked: false, createdAt: Date.now(), closedAt: null, checkoutBase: {}, checkouts: [], voids: [], hn: { key: key, state: "" } };
      hnApply(s, d);
      index.push({ id: s.id, name: s.name, date: s.date, total: 0, locked: false, createdAt: s.createdAt });
      await hnSave(s); hnMirror(s);
      closeSheet(); openEditor(s); hnLoop();
      toast(d.works.length ? "同期を始めました" : "つなぎました。頒布ノートの「イベントに出す」で作品を選ぶと、ここに出ます");
    }
  });
}
function hnGuide(){
  sheet("頒布ノートと同期",
    '<ol class="howto"><li><b>頒布ノートを開く</b>「当日」でイベントを選びます。</li>'+
      '<li><b>「売上計算ツールで会計する」を押す</b>作品と在庫が入ったファイルができ、会計・在庫・売上が自動で同じになります。</li></ol>'+
    '<a class="btn btn-primary hn-link" href="'+HN_APP+'" target="_blank" rel="noopener">頒布ノートを開く</a>'+
    '<div class="field" style="margin-top:18px"><label for="hnText">ほかの端末から受け取ったリンクを貼り付け</label><textarea id="hnText" class="bk-ta" spellcheck="false" autocapitalize="none"></textarea></div>'+
    '<button class="btn btn-ghost" id="hnRead">このリンクでつなぐ</button>');
  $("hnRead").addEventListener("click", function(){
    var v = $("hnText").value.trim(); if(!v){ toast("リンクが空です"); return; }
    hnConnect(v);
  });
}
$("hnBtn").addEventListener("click", hnGuide);
function hnFromHash(){
  if(location.hash.indexOf("#hanpu=") !== 0) return;
  var h = location.hash;
  history.replaceState(null, "", location.pathname + location.search);   // 番号を画面の住所に残さない
  hnConnect(h);
}
window.addEventListener("hashchange", hnFromHash);
/* 圏外でも開けるようにする */
if("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(function(){});
// 別のタブで取り込んだ・数えたときに、古い在庫で上書きしないよう読み直す
window.addEventListener("storage", function(e){
  if(e.key !== INV_KEY) return;
  inventory = loadInv();
  if(curView === "inventory") renderInventory();
  if(curView === "editor" && sess && !sess.locked) renderItems();
});

/* 外部出力の起動：ONで、保存済みセッションが有効ならそのまま同期継続 */
refreshExtUI();
if(extOn) extPush();

document.body.classList.add("has-tabbar");
showView("inventory");

loadIndex().then(function(){ hnFromHash(); hnLoop(); });
})();
