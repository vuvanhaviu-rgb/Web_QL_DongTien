// Lõi đồng bộ chi phí Facebook: dùng cho GitHub Actions (scripts/fb-sync.js).
const API = "https://graph.facebook.com/v21.0";

// Nhật ký chạy trên GitHub Actions nằm ở kho CÔNG KHAI (ai cũng xem được): không in tên khách, mã tài khoản quảng cáo, dư nợ, số thẻ.
// Khách chỉ ghi bằng mã ngẫu nhiên (mở web ở địa chỉ #khach-hang/<mã> để biết khách nào); số dài trong thông báo lỗi bị che.
const hideNum = m => String(m || "").replace(/\d{6,}/g, "…");
// lỗi do chính token (hết hạn, bị thu hồi, phiên bị vô hiệu vì đổi mật khẩu): khác với lỗi một tài khoản quảng cáo chưa cấp quyền
const isTokenErr = m => /access token|invalid oauth|session has (been invalidated|expired)|\(#190\)/i.test(String(m || ""));

// Giờ Việt Nam (UTC+7), vì máy chạy GitHub dùng giờ UTC
const VN = ms => new Date(ms + 7 * 3600e3);
const ymd = d => d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");

// LỊCH KÉO DỮ LIỆU. Máy chủ được gọi mỗi 15 phút (cron-job.org), mỗi lần tự quyết định kéo gì:
//  - Lượt "link chia sẻ" (mọi lần): chỉ khách đang bật link chia sẻ, cộng khách bị lỗi ở lần trước (để thử lại). Link của khách luôn mới trong khoảng 15 phút.
//  - Lượt "tất cả" (1 tiếng một lần): lần chạy đầu tiên của mỗi giờ (giờ Việt Nam) kéo TẤT CẢ khách và thông tin các tài khoản quảng cáo.
//    Khung 10h còn quét lại cả khoảng ngày và dọn số cũ (như trước đây). Chạy tay có tick "all" hoặc "full" cũng là lượt "tất cả".
// Khung nào chưa có lượt "tất cả" thì lần chạy đầu tiên sau đó làm bù, nên bị lỡ vài lần gọi cũng không sao.
const SLOT_MS = 3600e3;
const slotOf = ms => Math.floor(ms / SLOT_MS); // số thứ tự của khung 1 tiếng; mỗi khung bắt đầu đúng đầu giờ (giờ VN lệch UTC tròn 7 tiếng nên đầu giờ trùng nhau)
function plan(prev, nowMs, opt) {
  const slot = slotOf(nowMs), due = !prev || prev.slot !== slot;           // due: khung này chưa có lượt "tất cả" nào
  const startHour = VN(slot * SLOT_MS).getUTCHours();                       // giờ VN lúc khung bắt đầu
  return { slot, all: opt.full === true || opt.all === true || due, sweep: opt.full === true || (due && startHour === 10) };
}

async function runSync(db, OPT) {
const TOKEN = OPT.token;
const DAYS = Math.min(1100, Math.max(2, Number(OPT.days) || 40));       // quét lại N ngày gần nhất khi chạy chế độ đủ
const LIVE_WORDS = String(OPT.liveWord || "live, livestream").toLowerCase().split(",").map(x => x.trim()).filter(Boolean); // tên chiến dịch có một trong các chữ này => Live
if (!TOKEN) throw new Error("Thiếu mã Facebook (FB_TOKEN).");

// Thông tin tài khoản quảng cáo: dư nợ, ngưỡng thanh toán, thẻ, ngày thanh toán (chỉ ghi khi Facebook trả về)
const OFFSET1 = ["VND", "JPY", "KRW", "CLP", "ISK", "HUF", "PYG", "TWD", "UGX"];
const money = (v, cur) => (v === undefined || v === null || v === "" || isNaN(Number(v))) ? null : Math.round(Number(v) / (OFFSET1.includes(cur) ? 1 : 100));
async function accountInfo(acct) {
  const g = async path => { const j = await (await fetch(`${API}/${path}${path.includes("?") ? "&" : "?"}access_token=${TOKEN}`, { signal: AbortSignal.timeout(60000) })).json(); if (j.error) throw new Error(j.error.message); return j; };
  const a = await g(`act_${acct}?fields=name,currency,balance,account_status,is_prepay_account`);
  const info = { accountId: acct, name: a.name || "", currency: a.currency || "", balance: money(a.balance, a.currency), status: a.account_status, prepay: !!a.is_prepay_account,
    threshold: null, cardLast4: "", cardText: "", nextBill: "", updatedAt: Date.now() };
  try { const p = await g(`act_${acct}/adspaymentcycle?fields=threshold_amount`); const t = p.data && p.data[0] && p.data[0].threshold_amount; info.threshold = money(t, a.currency); } catch (e) { console.log(`  (không đọc được ngưỡng của một tài khoản: ${hideNum(e.message)})`); }
  try { const f = await g(`act_${acct}?fields=funding_source_details`); const d = f.funding_source_details; if (d && d.display_string) { info.cardText = d.display_string; const m = d.display_string.match(/(\d{4})\s*$/); if (m) info.cardLast4 = m[1]; } } catch (e) { console.log(`  (không đọc được thẻ của một tài khoản: ${hideNum(e.message)})`); }
  try { const n = await g(`act_${acct}?fields=next_bill_date`); if (n.next_bill_date) info.nextBill = String(n.next_bill_date).slice(0, 10); } catch (e) { /* chưa có dữ liệu: để trống */ }
  return info;
}

async function insightsOnce(acct, since, until) {
  let url = `${API}/act_${acct}/insights?level=campaign&fields=campaign_id,campaign_name,spend,impressions,reach,actions&time_increment=1`
    + `&time_range=${encodeURIComponent(JSON.stringify({ since, until }))}&limit=500&access_token=${TOKEN}`;
  const rows = [], seen = new Set();
  while (url && !seen.has(url) && seen.size < 200) {
    seen.add(url);
    const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    rows.push(...(j.data || []));
    url = j.paging && j.paging.next ? j.paging.next : null;
  }
  return rows;
}
// Hỏi Facebook cả 40 ngày một lần thì tài khoản nhiều chiến dịch hay bị trả "Service temporarily unavailable" (yêu cầu quá nặng),
// làm hỏng lượt quét đủ lúc 10h. Nên chia khoảng ngày thành từng đoạn tối đa 10 ngày; đoạn nào vẫn bị lỗi tạm thời thì chia đôi tiếp
// (tới 1 ngày), đoạn 1 ngày thì chờ rồi thử lại một lần. Lỗi khác (quyền, token...) báo ngay, không thử lại.
const CHUNK_DAYS = 10;
const isTransient = m => /temporarily unavailable|unknown error|reduce the amount of data|please retry|try again later|timeout|aborted|fetch failed|\(#1\)|\(#2\)/i.test(String(m || ""));
const addDay = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const spanDays = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5) + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let extraCalls = 0; // giới hạn số lần chia nhỏ / thử lại trong một lượt chạy để không chạy quá giờ
async function insightsRange(acct, since, until) {
  try { return await insightsOnce(acct, since, until); }
  catch (e) {
    if (!isTransient(e.message) || extraCalls >= 60) throw e;
    extraCalls++;
    const n = spanDays(since, until);
    if (n <= 1) { await sleep(OPT.retryDelayMs === undefined ? 5000 : OPT.retryDelayMs); return insightsOnce(acct, since, until); }
    const mid = addDay(since, Math.floor(n / 2) - 1);
    return (await insightsRange(acct, since, mid)).concat(await insightsRange(acct, addDay(mid, 1), until));
  }
}
async function insights(acct, since, until) {
  const rows = [];
  for (let a = since; a <= until; a = addDay(a, CHUNK_DAYS)) {
    const b = addDay(a, CHUNK_DAYS - 1);
    rows.push(...await insightsRange(acct, a, b < until ? b : until));
  }
  return rows;
}

const norm = t => String(t || "").trim(); // GIỮ NGUYÊN: không bỏ dấu, không đổi hoa/thường, không bỏ ký tự
const cache = {}; // mỗi tài khoản chỉ gọi Facebook một lần, dùng chung cho các khách cùng tài khoản
function rowsOf(acct, since, until) { return cache[acct] || (cache[acct] = insights(acct, since, until)); }

// Thông tin từng chiến dịch (ngày tạo, ngày kết thúc, trạng thái phân phối, ngân sách), đọc một lần cho mỗi tài khoản; lỗi thì để trống, không làm hỏng đồng bộ chi phí
async function fbList(url) {
  const out = [], seen = new Set();
  while (url && !seen.has(url) && seen.size < 30) {
    seen.add(url);
    const j = await (await fetch(url, { signal: AbortSignal.timeout(60000) })).json();
    if (j.error) throw new Error(j.error.message);
    out.push(...(j.data || []));
    url = j.paging && j.paging.next ? j.paging.next : null;
  }
  return out;
}
const metaCache = {};
function metaOf(acct) {
  return metaCache[acct] || (metaCache[acct] = (async () => {
    const meta = {};
    try {
      let cur = "";
      try { const a = await (await fetch(`${API}/act_${acct}?fields=currency&access_token=${TOKEN}`, { signal: AbortSignal.timeout(60000) })).json(); cur = a.currency || ""; } catch (e) { /* mặc định 100 */ }
      const st = encodeURIComponent(JSON.stringify(["ACTIVE", "PAUSED", "ARCHIVED"]));
      const camps = await fbList(`${API}/act_${acct}/campaigns?fields=id,created_time,stop_time,effective_status,daily_budget,lifetime_budget&effective_status=${st}&limit=500&access_token=${TOKEN}`);
      for (const c of camps) {
        const m = { cd: String(c.created_time || "").slice(0, 10), ed: String(c.stop_time || "").slice(0, 10), dl: c.effective_status || "" };
        if (Number(c.daily_budget) > 0) { m.bg = money(c.daily_budget, cur); m.bt = "d"; }
        else if (Number(c.lifetime_budget) > 0) { m.bg = money(c.lifetime_budget, cur); m.bt = "l"; }
        meta[c.id] = m;
      }
      // ngân sách đặt ở nhóm quảng cáo (không phải cấp chiến dịch): cộng ngân sách các nhóm của chiến dịch đó
      if (Object.values(meta).some(m => m.bg === undefined)) {
        const sets = await fbList(`${API}/act_${acct}/adsets?fields=campaign_id,daily_budget,lifetime_budget,effective_status&limit=500&access_token=${TOKEN}`);
        const sum = {};
        for (const a of sets) {
          if (!["ACTIVE", "CAMPAIGN_PAUSED"].includes(a.effective_status)) continue; // nhóm đã tắt/lưu trữ không có ngân sách đang dùng
          const m = meta[a.campaign_id]; if (!m || m.bg !== undefined) continue;
          const t = Number(a.daily_budget) > 0 ? "d" : Number(a.lifetime_budget) > 0 ? "l" : "";
          if (!t) continue;
          const o = sum[a.campaign_id] || (sum[a.campaign_id] = { bg: 0, bt: t });
          if (o.bt === t) o.bg += money(t === "d" ? a.daily_budget : a.lifetime_budget, cur);
        }
        for (const id of Object.keys(sum)) { meta[id].bg = sum[id].bg; meta[id].bt = sum[id].bt; }
      }
    } catch (e) { console.log(`  (không đọc được thông tin chiến dịch của một tài khoản: ${hideNum(e.message)})`); }
    return meta;
  })());
}

// Người tiếp cận KHÔNG cộng được giữa các chiến dịch (một người xem nhiều chiến dịch bị đếm nhiều lần), nên với ngày có từ 2 chiến dịch trở lên
// hỏi Facebook số đã loại trùng của đúng tập chiến dịch đó (một lần gọi cho cả khoảng ngày). Ngày chỉ 1 chiến dịch thì lấy thẳng số của chiến dịch.
async function reachByDay(acct, ids, since, until) {
  const filt = encodeURIComponent(JSON.stringify([{ field: "campaign.id", operator: "IN", value: ids }]));
  const rows = await fbList(`${API}/act_${acct}/insights?level=account&fields=reach&time_increment=1&time_range=${encodeURIComponent(JSON.stringify({ since, until }))}&filtering=${filt}&limit=500&access_token=${TOKEN}`);
  const o = {};
  for (const r of rows) o[r.date_start] = (o[r.date_start] || 0) + (Math.round(Number(r.reach)) || 0);
  return o;
}

// số thô cộng được của một dòng chiến dịch trong ngày: i hiển thị, r tiếp cận, v lượt xem video (3 giây); CPV do trang web tự tính = chi phí / lượt xem
const actionOf = (r, types) => { for (const t of types) { const a = (r.actions || []).find(x => x.action_type === t); if (a) return Math.round(Number(a.value) || 0); } return 0; };
const rawMetrics = r => ({ i: Math.round(Number(r.impressions) || 0), r: Math.round(Number(r.reach) || 0), v: actionOf(r, ["video_view"]) });
// các cột của bảng chiến dịch trên link chia sẻ (bạn tick chọn ở trang khách hàng; chưa chọn gì thì hiện đủ) và các trường dữ liệu cần cho mỗi cột
const COL_ORDER = ["created", "end", "deliv", "budget", "reach", "imp", "views", "cpv"];
const COL_NEED = { created: ["cd"], end: ["ed"], deliv: ["dl"], budget: ["bg", "bt"], reach: ["r"], imp: ["i"], views: ["v"], cpv: ["v"] };
const colsOf = v => Array.isArray(v) ? COL_ORDER.filter(k => v.includes(k)) : COL_ORDER.slice();
// thông tin chiến dịch lấy theo lần đồng bộ mới nhất của chiến dịch đó (trạng thái, ngân sách là hiện tại), số liệu thì theo đúng ngày
const META_F = ["cd", "ed", "dl", "bg", "bt"];
function shareCamps(got, cols) {
  const days = got.filter(r => r.camps && r.camps.length).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const latest = {};
  for (const r of days) for (const x of r.camps) if (!latest[x.n] && x.dl !== undefined) latest[x.n] = x;
  return days.map(r => {
    const day = { date: r.date, items: r.camps.map(x => {
      const o = { n: x.n, s: x.s, k: x.k };
      for (const k of cols) for (const f of COL_NEED[k]) {
        const v = META_F.includes(f) ? (latest[x.n] || {})[f] : x[f];
        if (v !== undefined && v !== "") o[f] = v;
      }
      return o;
    }) };
    if (cols.includes("reach") && r.tr !== undefined && r.tr !== null) day.tr = r.tr; // người tiếp cận cả ngày, đã loại trùng
    return day;
  });
}

// gom theo ngày: {ngày: {live, post}}
// - Khách có điền từ khóa: chiến dịch khớp từ khóa Live => Live, khớp từ khóa Bài viết => Bài viết, không khớp => bỏ qua.
// - Khách không điền từ khóa nào: lấy cả tài khoản, tên có chữ LIVE đứng riêng => Live, còn lại => Bài viết.
function split(rows, liveKeys, postKeys, nameKey, meta, ids) {
  const by = {}, custom = liveKeys.length || postKeys.length;
  for (const r of rows) {
    const name = norm(r.campaign_name), amt = Math.round(Number(r.spend) || 0);
    let kind;
    if (custom) kind = liveKeys.some(k => name.includes(k)) ? "live" : postKeys.some(k => name.includes(k)) ? "post" : null;
    else if (nameKey && name !== nameKey) kind = null;   // tài khoản dùng chung, khách không điền từ khóa: chỉ lấy chiến dịch có tên khách
    else kind = LIVE_WORDS.some(w => new RegExp("(?<!\\p{L})" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\p{L})", "u").test(name.toLowerCase())) ? "live" : "post";
    if (!kind) continue;
    const b = by[r.date_start] || (by[r.date_start] = { live: 0, post: 0 });
    b[kind] += amt;
    if (amt > 0) { (b.camps || (b.camps = [])).push(Object.assign({ n: name, s: amt, k: kind }, rawMetrics(r), (meta || {})[r.campaign_id] || {})); if (ids && r.campaign_id) ids.add(r.campaign_id); }
  }
  return by;
}

async function main() {
  const T0 = Date.now(); // giờ bắt đầu lượt chạy: web dùng để ước tính giờ làm mới kế tiếp (bộ đếm thời gian)
  // so sánh không phụ thuộc thứ tự khóa (Firestore trả khóa theo thứ tự chữ cái)
  const stable = v => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.keys(x).sort().reduce((a, y) => (a[y] = x[y], a), {}) : x);
  const nowVN = VN(Date.now()), now = nowVN;
  // Để không vượt hạn mức miễn phí của Firebase: lần chạy thường chỉ quét hôm qua và hôm nay.
  // Quét đủ cả khoảng ngày (và dọn số cũ) chỉ khi: chạy tay có tick "full", hoặc lượt "tất cả" đầu tiên của khung 10h sáng giờ Việt Nam (xem hàm plan).
  const since7 = ymd(VN(Date.now() - 6 * 864e5)); // tên chiến dịch chỉ lưu cho 7 ngày gần nhất
  const ONLY = Array.isArray(OPT.only) && OPT.only.length ? new Set(OPT.only) : null; // chỉ làm mới một số khách (khách bấm nút Làm mới trên link chia sẻ)
  // dấu mốc lần chạy trước (do máy chủ ghi): lượt "tất cả" gần nhất, khách và tài khoản bị lỗi cần thử lại, ngày đã chốt bảng chi tiêu
  const prevMark = ONLY ? {} : await db.collection("fbaccounts").doc("__sync").get().then(x => x.exists ? x.data() : {}).catch(() => ({}));
  const P = ONLY ? { slot: slotOf(Date.now()), all: false, sweep: false } : plan(prevMark, Date.now(), OPT);
  const FULL = P.sweep;
  const from = VN(Date.now() - ((FULL ? DAYS : 2) - 1) * 864e5);
  console.log(FULL ? "Chế độ quét đủ" : "Chế độ nhanh (hôm qua và hôm nay)");
  const since = ymd(from), until = ymd(now), yesterday = ymd(VN(Date.now() - 864e5));
  const pastTen = nowVN.getUTCHours() >= 10; // từ 10h sáng giờ Việt Nam: chốt chi phí hôm qua vào bảng chi tiêu
  const snap = await db.collection("customers").get();
  let ok = 0, fail = 0;
  const errs = []; // lỗi của lượt chạy này, ghi vào dấu mốc để web cảnh báo
  const failMsg = {}, accMsg = {}; // lỗi của từng khách / tài khoản quảng cáo: web hiện tên khách bị lỗi và lý do (chỉ ghi vào dấu mốc, không in ra nhật ký công khai)
  const failedIds = new Set(); // khách lỗi ở lượt này: lượt link chia sẻ kế tiếp (15 phút sau) kéo lại những khách này, không chờ hết giờ
  const retryPrev = new Set(Array.isArray(prevMark.retry) ? prevMark.retry : []), accRetryPrev = new Set(Array.isArray(prevMark.accRetry) ? prevMark.accRetry : []);
  // SUB: tập khách được kéo ở lượt "link chia sẻ" (khách bật link + khách lỗi lần trước); null = kéo tất cả khách
  // khách đã xóa trên web (xóa mềm, khôi phục được) không kéo số, không cập nhật link chia sẻ; vẫn giữ trong snap.docs để xét tài khoản dùng chung
  const activeDocs = snap.docs.filter(c => { const d = c.data(); return !(d.deletedAt || d.hideList === true); });
  const SUB = ONLY || P.all ? null : new Set(activeDocs.filter(c => c.data().shareToken || retryPrev.has(c.id)).map(c => c.id));
  if (!ONLY) console.log(SUB ? `Lượt link chia sẻ: kéo ${SUB.size}/${activeDocs.length} khách (${activeDocs.filter(c => retryPrev.has(c.id)).length} khách thử lại sau lỗi).`
    : `Lượt tất cả khách (${OPT.full === true || OPT.all === true ? "chạy tay" : "mỗi 1 tiếng"}): kéo ${activeDocs.length} khách và thông tin tài khoản quảng cáo.`);
  // dấu "hôm nay đã chốt xong": đã chốt bảng chi tiêu của hôm qua thì các lần đồng bộ sau trong ngày bỏ qua hẳn bước này (đỡ đọc lặp lại)
  const ledgerDone = ONLY ? true : (pastTen && OPT.full !== true && prevMark.ledgerDay === yesterday); // làm mới theo yêu cầu không đụng vào bảng chi tiêu
  if (ledgerDone) console.log("Bảng chi tiêu hôm qua đã chốt, bỏ qua bước chốt.");
  const one = async c => {
    const d = c.data(), accts = String(d.adAccountId || "").split(/[^0-9]+/).filter(x => x.length >= 5); // nhiều ID: cách nhau bằng dấu phẩy, cách hoặc xuống dòng
    if (!accts.length) return;
    const list = v => String(v || "").split(",").map(x => norm(x)).filter(Boolean);
    const liveKeys = list(d.liveKey), postKeys = list(d.postKey);
    try {
      const by = {};
      let trFail = false;                               // true: không tính được người tiếp cận cả ngày (để trống, không đoán)
      for (const acct of accts) {                       // cộng chi phí của tất cả tài khoản của khách
        let rows = await rowsOf(acct, since, until);
        // tài khoản này có khách khác dùng chung không?
        const shared = snap.docs.some(o => o.id !== c.id && String(o.data().adAccountId || "").split(/[^0-9]+/).includes(acct));
        const nk = norm(d.name), hit = nk && rows.some(r => norm(r.campaign_name) === nk);
        // có chiến dịch mang tên khách => chỉ lấy các chiến dịch đó; tài khoản riêng của khách và không chiến dịch nào mang tên khách => lấy cả tài khoản
        const ids = new Set();
        const one = split(rows, liveKeys, postKeys, (hit || shared) ? nk : "", await metaOf(acct), ids);
        const multi = Object.keys(one).filter(day => day >= since7 && (one[day].camps || []).length >= 2).sort();
        let rr = null;
        if (multi.length) {
          if (ids.size <= 200) { try { rr = await reachByDay(acct, Array.from(ids), multi[0], multi[multi.length - 1]); } catch (e) { trFail = true; console.log(`  (không lấy được người tiếp cận đã loại trùng: ${hideNum(e.message)})`); } }
          else trFail = true; // quá nhiều chiến dịch cho một lần hỏi
        }
        for (const day of Object.keys(one)) {
          const b = by[day] || (by[day] = { live: 0, post: 0 });
          b.live += one[day].live; b.post += one[day].post;
          if (day >= since7) { const cs = one[day].camps || []; b.tr = (b.tr || 0) + (cs.length <= 1 ? cs.reduce((t, x) => t + (x.r || 0), 0) : rr && rr[day] !== undefined ? rr[day] : (trFail = true, 0)); }
          if (one[day].camps) b.camps = (b.camps || []).concat(one[day].camps);
        }
      }
      // xóa số cũ của các ngày trong khoảng quét mà lần này không còn chiến dịch nào khớp khách (tránh còn sót số tính theo cách cũ)
      if (FULL) {
        const have = await db.collection("fbspend").where("customerId", "==", c.id).get();
        for (const e of have.docs) { const dt = e.data().date; if (dt >= since && dt <= until && !by[dt]) await e.ref.delete(); }
      }
      // chỉ ghi khi số (hoặc danh sách chiến dịch) thật sự đổi, tránh ghi lại số y hệt mỗi lần chạy
      for (const day of Object.keys(by)) {
        const ref = db.collection("fbspend").doc(`${c.id}_${day}`);
        const next = Object.assign({ customerId: c.id, date: day, live: by[day].live, post: by[day].post },
          day >= since7 ? { camps: (by[day].camps || []).slice(0, 40), tr: trFail ? null : (by[day].tr || 0) } : {});
        const cur = await ref.get();
        if (cur.exists) {
          const o = cur.data();
          if (stable(Object.assign({ live: o.live, post: o.post }, day >= since7 ? { camps: o.camps || [], tr: o.tr === undefined ? null : o.tr } : {})) ===
              stable(Object.assign({ live: next.live, post: next.post }, day >= since7 ? { camps: next.camps, tr: next.tr } : {}))) continue;
        }
        await ref.set(Object.assign(next, { updatedAt: Date.now() }), { merge: true });
      }
      // Bảng chi tiêu của khách chỉ được tự điền MỘT lần mỗi ngày: lần chạy đầu tiên từ 10h sáng giờ VN ghi chi phí của hôm qua rồi khóa (finalized), sau đó không sửa lại nữa.
      // Trước 10h không đụng vào bảng chi tiêu. Chỉ đụng vào dòng do Facebook tạo (fromFb) hoặc dòng trống; dòng bạn tự nhập hoặc đã chốt thì không đè.
      for (const day of pastTen && !ledgerDone ? [yesterday] : []) {
        const v = by[day] || { live: 0, post: 0 };
        const ex = await db.collection("spend").where("customerId", "==", c.id).where("date", "==", day).limit(1).get();
        if (ex.empty) {
          if (v.live + v.post <= 0) continue;
          const hid = await db.collection("hidden").where("customerId", "==", c.id).where("date", "==", day).limit(1).get();
          if (!hid.empty) continue; // khách đã xóa ngày này khỏi bảng
          await db.collection("spend").doc(`fb_${c.id}_${day}`).set({
            customerId: c.id, date: day, adLive: v.live, adPost: v.post,
            feeRate: d.feeRate != null && d.feeRate !== "" ? Number(d.feeRate) : 10, transfer: 0, paid: false,
            fromFb: true, finalized: true, createdAt: Date.now()
          });
          console.log(`    -> ghi ${day} vào bảng chi tiêu của mã ${c.id}`);
        } else {
          const row = ex.docs[0], x = row.data();
          // dòng trống do bạn tạo sẵn (chưa nhập tiền) thì nhận làm dòng của Facebook luôn
          const blank = !x.fromFb && !(Number(x.adLive) > 0) && !(Number(x.adPost) > 0);
          if ((!x.fromFb && !blank) || x.finalized) continue;
          if (blank && v.live + v.post <= 0) continue;
          await row.ref.update({ adLive: v.live, adPost: v.post, fromFb: true, finalized: true });
          console.log(`    -> chốt ${day} cho mã ${c.id}`);
        }
      }
      console.log(`OK  mã ${c.id}: ${Object.keys(by).length} ngày`);
      ok++;
    } catch (e) { console.error(`LỖI mã ${c.id}: ${hideNum(e.message)}`); errs.push(String(e.message).slice(0, 200)); fail++; failedIds.add(c.id); failMsg[c.id] = String(e.message).slice(0, 200); }
  };
  const queue = activeDocs.filter(c => (!ONLY || ONLY.has(c.id)) && (!SUB || SUB.has(c.id)));
  await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await one(queue.shift()); }));
  // Thông tin tài khoản quảng cáo (dư nợ, ngưỡng, thẻ): chỉ kéo ở lượt "tất cả" (1 tiếng một lần), cộng các tài khoản bị lỗi ở lần trước để thử lại
  const accs = {};
  for (const c of activeDocs) for (const a of String(c.data().adAccountId || "").split(/[^0-9]+/).filter(x => x.length >= 5)) (accs[a] = accs[a] || []).push(c.data().name || "");
  const accTodo = ONLY ? [] : Object.keys(accs).filter(a => P.all || accRetryPrev.has(a)), accFailed = new Set();
  let nTk = 0;
  for (const a of accTodo) {
    try { const info = await accountInfo(a); info.customers = accs[a]; await db.collection("fbaccounts").doc(a).set(info, { merge: true }); nTk++; }
    catch (e) { console.error(`LỖI một tài khoản quảng cáo: ${hideNum(e.message)}`); errs.push(String(e.message).slice(0, 200)); accFailed.add(a); accMsg[a] = String(e.message).slice(0, 200); }
  }
  if (accTodo.length) console.log(`Đã cập nhật thông tin ${nTk} tài khoản quảng cáo.`);
  // Cập nhật luôn link chia sẻ của khách (trang khách xem), để link luôn mới dù bạn không mở web
  let ns = 0, nchk = 0, nerr = "";
  try {
    for (const c of activeDocs) {
      if (ONLY && !ONLY.has(c.id)) continue;
      const d = c.data(); if (!d.shareToken) continue; // khách không bật link thì bỏ qua hoàn toàn
      if (!String(d.adAccountId || "").replace(/\D/g, "")) { if (ONLY) await db.collection("shares").doc(d.shareToken).set({ refreshedAt: Date.now() }, { merge: true }); continue; } // khách không nối Facebook: số chỉ đổi khi bạn sửa tay (web tự cập nhật link lúc đó)
      // link chia sẻ chỉ gồm các chiến dịch đang chạy (theo từ khóa của khách) trong 7 ngày gần nhất: không đọc bảng chi tiêu
      const days = Array.from({ length: 7 }, (_, i) => ymd(VN(Date.now() - i * 864e5)));
      const got = [];
      for (const day of days) { const fb = await db.collection("fbspend").where("customerId", "==", c.id).where("date", "==", day).limit(1).get(); fb.docs.forEach(x => got.push(x.data())); }
      nchk++;
      const out = { name: d.name };
      const cols = colsOf(d.shareCols), camps = shareCamps(got, cols);
      if (camps.length) { out.camps = camps; out.cols = cols; }
      // syncAt: giờ máy chủ kiểm tra link theo lịch (15 phút/lần), trang của khách dùng để đếm ngược tới lần làm mới kế tiếp
      const ref = db.collection("shares").doc(d.shareToken), cur = await ref.get(), oldSync = cur.exists ? cur.data().syncAt : undefined;
      const stamp = ONLY ? Object.assign({ refreshedAt: Date.now() }, oldSync ? { syncAt: oldSync } : {}) : { syncAt: Date.now() };
      if (cur.exists) { const o = cur.data(); delete o.updatedAt; delete o.refreshedAt; delete o.syncAt; if (stable(o) === stable(out)) { await ref.set(stamp, { merge: true }); continue; } }
      await ref.set(Object.assign({}, out, { updatedAt: Date.now() }, stamp)); ns++;
    }
    console.log(`Link chia sẻ: cập nhật ${ns} link.`);
  } catch (e) { if (e.message !== "__skip") { nerr = e.message; console.error("LỖI cập nhật link chia sẻ: " + hideNum(e.message)); } }
  // ghi dấu mốc để web hiện "máy chủ đã kiểm tra lúc nào" (1 lần ghi mỗi lượt chạy)
  // slot/fullAt: khung 1 tiếng và giờ của lượt "tất cả" gần nhất; retry/accRetry: khách và tài khoản lỗi, lượt sau kéo lại (không chờ hết giờ)
  // ledgerDay: bảng chi tiêu hôm qua chỉ được coi là chốt xong khi lượt "tất cả" sau 10h không lỗi khách nào, hoặc lượt thử lại sau lỗi đã hết lỗi.
  // Lượt "link chia sẻ" thường không tự đánh dấu (nó chỉ kéo một phần khách); chưa đánh dấu thì lượt "tất cả" kế tiếp chốt lại cho đủ.
  const ledgerOk = pastTen && fail === 0 && (P.all || retryPrev.size > 0);
  if (!ONLY) try {
    await db.collection("fbaccounts").doc("__sync").set({
      at: Date.now(), ok, fail, linksChecked: nchk, linksUpdated: ns, linkError: nerr, errors: Array.from(new Set(errs)).slice(0, 3),
      // tokenBad chỉ khi chính token hỏng (hết hạn, bị thu hồi, đổi mật khẩu). Lỗi "(#200) ... NOT grant ... permission" là MỘT tài khoản quảng cáo chưa cấp quyền, token vẫn dùng được.
      tokenBad: errs.some(isTokenErr), failMsg, accMsg, ledgerDay: ledgerDone || ledgerOk ? yesterday : (prevMark.ledgerDay || ""),
      slot: P.slot, fullAt: P.all ? Date.now() : (prevMark.fullAt || 0), retry: Array.from(failedIds), accRetry: Array.from(accFailed),
      startAt: T0, fullDur: P.all ? Date.now() - T0 : (prevMark.fullDur || 0) // giờ bắt đầu lượt này và thời gian chạy lượt "tất cả" gần nhất (cho bộ đếm trên web)
    });
  } catch (e) { console.error("Không ghi được mốc đồng bộ: " + e.message); }
  console.log(`Xong. Thành công ${ok}, lỗi ${fail}.`);
  if (fail && !ok) throw new Error("Tất cả khách đều lỗi");
  return { ok, fail };
}

return main();
}

module.exports = runSync;
module.exports.plan = plan; // để kiểm tra lịch (không dùng ở chỗ khác)
