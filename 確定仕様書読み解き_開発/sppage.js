// 確定仕様書の1ページを読む：向きの判定 → 罫線 → ●の行の項目名 → 上の欄（位置の型で切り出して読む）→ 備考
// 縦の様式と横向きの様式（HRB大型など。2026-10-22 追加）の両方を読む。様式は回したあとの紙の縦横で見分ける
(function (G) {
  const R = G.SpReader;
  const N = s => String(s || '').normalize('NFKC').replace(/\s+/g, '');
  function rotate(cv, deg) {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    if (deg % 180) { c.width = cv.height; c.height = cv.width; } else { c.width = cv.width; c.height = cv.height; }
    g.translate(c.width / 2, c.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(cv, -cv.width / 2, -cv.height / 2);
    g.setTransform(1, 0, 0, 1, 0, 0); // 回転の設定を戻す（残すと、あとで描く印が回った位置に出る。2026-10-24）
    return c;
  }
  function analyzeGrid(cv) {
    // 細い列の幅の目安は紙の短い辺から（横向きの様式でも列の幅は縦の様式と同じ。2026-10-22）
    const img = R.binarize(cv, 185), unit = Math.round(Math.min(cv.width, cv.height) / 44);
    const lines = R.findLines(img, Math.round(cv.width * 0.06), Math.round(cv.height * 0.02), 3, 0);
    const all = R.markGroups(lines.V, unit).filter(g => g.y1 - g.y0 > cv.height * 0.15);
    // 同じ位置の組が「長いもの」と「途中からのもの」の2つ見つかることがある → 長い方だけ残す（2026-10-24：HG 22402974 で表の上端を見誤った）
    const len = g => g.y1 - g.y0;
    const groups = all.filter((g, i) => !all.some((o, j) => j !== i && Math.abs(o.kx0 - g.kx0) < 6 && o.y0 <= g.y0 + 2 && o.y1 >= g.y1 - 2 && (len(o) > len(g) || (len(o) === len(g) && j < i))));
    return { img, lines, groups };
  }
  // 確定仕様書の向きとして正しいか：「改訂・確定・販売」の列が左端にあり、「確定」の列に ● があり、上の欄の外枠が見つかる。
  // 横向きのページは回す前でも表の横線が縦線に見えて列の組と間違えることがあり、逆さま（270°）だと列の組が右に来るので、ここで外す（2026-10-22）
  function frameOf(cv, A) {
    if (!A.groups.length) return null;
    const { img, lines, groups } = A, main = groups.slice().sort((a, b) => a.kx0 - b.kx0)[0];
    const dots = R.dotsInColumn(img, main).length;
    if (main.kx0 > cv.width * 0.3 || dots < 3) return null;
    const longV = lines.V.filter(v => v.y1 - v.y0 > cv.height * 0.4), longH = lines.H.filter(h => h.x1 - h.x0 > cv.width * 0.5);
    // 外枠：左右は長い横線の端（右の縦線はかすれて見つからないことがある）
    const fL = Math.min(...longH.map(h => h.x0), ...longV.map(v => v.x)), fR = Math.max(...longH.map(h => h.x1));
    // 上の横線：パンチ穴の跡などで途中が切れている線（2026-11-20：EGB の小型機の (EGB).pdf）は、同じ高さの切れ端を合わせて長さを見る
    const gy = main.y0, topH = [];
    for (const h of lines.H.filter(h => h.y < gy - 50).sort((a, b) => a.y - b.y)) { const o = topH.find(o => Math.abs(o.y - h.y) <= 6); if (o) o.s.push([h.x0, h.x1]); else topH.push({ y: h.y, s: [[h.x0, h.x1]] }); }
    const cover = s => { let n = 0, e = -1; for (const [a, b] of s.slice().sort((p, q) => p[0] - q[0])) { if (b > e) { n += b - Math.max(a, e); e = b; } } return n; };
    // 切れ端を合わせた線は、今までの線より 20px 以上上にあるとき（別の線）だけ使う（同じ線の太さの分だけ上にずれると、HRB の国名の欄がずれた）
    const fT0 = Math.min(...longH.filter(h => h.y < gy - 50).map(h => h.y)), fT = Math.min(fT0, ...topH.filter(o => cover(o.s) > cv.width * 0.5 && !(o.y > fT0 - 20)).map(o => o.y));
    // 外枠（上の欄）が見つからないページは確定仕様書の様式ではない（一覧表など）。そのまま読むと切り出しの大きさがおかしくなる
    if (![fL, fR, fT].every(Number.isFinite) || fR - fL < cv.width * 0.5 || gy - fT < cv.height * 0.08) return null;
    return { main, fL, fR, fT, gy, dots };
  }
  const TEXT_ONLY = { text: true, blocks: false, hocr: false, tsv: false };
  async function ocrText(worker, canvas, psm, white) {
    if (!(canvas.width > 4 && canvas.height > 4)) return { t: '', raw: '', conf: 0 }; // 空の画像を渡すと読み取りが止まる
    await worker.setParameters({ tessedit_pageseg_mode: String(psm), tessedit_char_whitelist: white || '' });
    // 文字だけを受け取る（2026-10-27：標準では文字の位置の細かいデータ〔blocks・hocr・tsv〕も作って時間がかかる。使っていないので作らない）
    const r = await worker.recognize(canvas, {}, TEXT_ONLY); return { t: N(r.data.text), raw: r.data.text, conf: r.data.confidence };
  }
  // 上の欄の型（縦の HRB の様式。基準：外枠の左 60・右 1142、上の横線 75、オプションの表の上 425 のときの位置）
  // 横向きの様式（HRB大型「20_HRB3506国内標準」など。2026-10-22）：基準 外枠の左 100・右 2365、上の横線 146、表の上 556（3倍の画像で 90°回したときの位置）
  const FORMS = {
    portrait: { T: { L: 60, R: 1142, TOP: 75, GY: 425 }, BOX: {
      ym: [538, 80, 755, 108], ser: [1012, 80, 1142, 108], country: [862, 186, 1142, 209],
      contract: [192, 163, 625, 208], dest: [192, 255, 625, 300], model: [138, 395, 545, 425], tok: [930, 410, 1142, 429] } },
    landscape: { T: { L: 100, R: 2365, TOP: 146, GY: 556 }, BOX: {
      // country2：海外向けの HG の様式（「110_HG2204ATC 海外標準仕様」など）は国名が「仕向仕様」の下にある（2026-10-24）
      ym: [868, 146, 1224, 201], ser: [1611, 146, 1794, 201], country: [1886, 274, 2160, 341], country2: [1546, 378, 1778, 440],
      contract: [290, 280, 925, 338], dest: [290, 381, 925, 440], model: [195, 483, 623, 555], tok: [1082, 521, 1326, 555] } },
  };
  // 読まないページ（2026-10-16 ユーザー指示：ラック登録一覧は読み解きしない）：ページの上の帯（見出し）を読んで見分ける
  const RACK = /ラック|登録一覧|STOCKER|ストッカ/i;
  async function titleOf(worker, cv) {
    const h = Math.round(cv.height * 0.09), c = document.createElement('canvas'); c.width = cv.width; c.height = h;
    c.getContext('2d').drawImage(cv, 0, 0, cv.width, h, 0, 0, cv.width, h);
    return (await ocrText(worker, c, 6)).t;
  }
  // 1ページ分（opts.want(head) が false のページは、上の欄の機種名を読んだところで止める＝HRB・SRB 以外を早く飛ばす）
  async function readPage(worker, cv0, opts) {
    opts = opts || {};
    // 向き：そのまま・90°・270° を全部試し、確定仕様書として正しい向き（frameOf）のうち「確定」の列の ● がいちばん多い向きを使う（横向きの様式も読む。2026-10-22）
    // 横向きのページは回す前でも表の横線が縦線に見え、● が3つほどある列の組と間違えることがあるので、最初に通った向きでは決めない（2026-10-24：HG の p8・p14・p15）
    let cv = null, A = null, F = null, anyGroups = false;
    for (const d of [0, 90, 270]) {
      const c = d ? rotate(cv0, d) : cv0, B = analyzeGrid(c), G2 = frameOf(c, B);
      if (B.groups.length) anyGroups = true;
      if (G2 && (!F || G2.dots > F.dots)) { cv = c; A = B; F = G2; }
    }
    if (!F) {
      // ラック登録一覧（2026-10-16 ユーザー指示：読まない）は、そのままの向きか 90°回した向きの見出しで見分ける
      if (RACK.test(await titleOf(worker, cv0)) || RACK.test(await titleOf(worker, rotate(cv0, 90)))) return { skip: 'ラック登録一覧（読まない）' };
      return { skip: anyGroups ? '確定仕様書の様式ではない（上の欄が見つからない）' : '確定仕様書の表が見つからない' };
    }
    const { img, lines, groups } = A, { main, fL, fR, fT, gy } = F;
    const form = cv.width > cv.height ? 'landscape' : 'portrait', { T, BOX } = FORMS[form];
    const box = k => { const [x0, y0, x1, y1] = BOX[k], sx = (fR - fL) / (T.R - T.L), sy = (gy - fT) / (T.GY - T.TOP);
      return [fL + (x0 - T.L) * sx, fT + (y0 - T.TOP) * sy, fL + (x1 - T.L) * sx, fT + (y1 - T.TOP) * sy]; };
    const k1 = Math.min(cv.width, cv.height) / 1190; // 解像度の倍率（基準：紙の短い辺が 1190px）
    const lv = R.findLines(img, Math.round(70 * k1), Math.round(22 * k1), Math.round(2 * k1), 0);
    // k は型の名前か [x0, y0, x1, y1]（name は確認用の名前）
    const crop = (k, sc, name) => { const [x0, y0, x1, y1] = Array.isArray(k) ? k : box(k), c = R.eraseLines(cv, img, lv, Math.max(0, x0 + 2 * k1), Math.max(0, y0 + k1), Math.min(cv.width, x1 - 2 * k1), y1 - k1, (sc || 3) * 2 / Math.max(2, 2 * k1));
      if (opts.debug) (opts.crops = opts.crops || {})[name || k] = c.toDataURL(); return c; }; // opts.debug：切り出した画像を opts.crops に残す（確認用）
    // 横向きの様式の特殊機№：機種名の行の縦線から欄を探す（HRB大型・HG の国内向け・海外向けで位置が違う。2026-10-24）
    // 外枠の幅の 42% より右にある最初の縦線が特殊機№の左端、次の縦線が右端。見つからなければ型の位置
    const tokBox = () => {
      if (form !== 'landscape') return 'tok';
      const xs = lines.V.filter(v => v.y0 <= gy - 25 * k1 && v.y0 >= gy - 120 * k1 && v.y1 >= gy - 8 * k1).map(v => v.x).sort((a, b) => a - b);
      const l = xs.find(x => x > fL + 0.42 * (fR - fL)), r = l === undefined ? undefined : xs.find(x => x > l + 50 * k1);
      if (r === undefined) return 'tok';
      const [, y0, , y1] = box('tok'); return [l, y0, r, y1];
    };
    // シリアルの欄：赤い画素を白にし、罫線（横・縦に長い黒）と字の大きさでないかたまりを外して、字だけを切り出す。大きさを変えて3回読み、多い方を使う
    const serialCanvas = sc => {
      const [bx0, by0, bx1, by1] = box('ser'), hh = by1 - by0, x0 = Math.max(0, Math.round(bx0)), x1 = Math.min(cv.width, Math.round(bx1)), y0 = Math.max(0, Math.round(by0 - hh * 0.45)), y1 = Math.min(cv.height, Math.round(by1 + hh * 0.45)), W = x1 - x0, H = y1 - y0;
      if (W < 20 || H < 10) return null;
      const d = cv.getContext('2d').getImageData(x0, y0, W, H), p = d.data, m = new Uint8Array(W * H);
      for (let i = 0; i < m.length; i++) { const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2], l = r * 0.3 + g * 0.59 + b * 0.11, red = r - (g + b) / 2 > 45 && r > 115; if (red) p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = 255; else p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = l; m[i] = !red && l < 150 ? 1 : 0; }
      for (let y = 0; y < H; y++) { let s = -1; for (let x = 0; x <= W; x++) { const on = x < W && m[y * W + x]; if (on && s < 0) s = x; if (!on && s >= 0) { if (x - s > hh * 1.2) for (let q = s; q < x; q++) m[y * W + q] = 0; s = -1; } } }
      for (let x = 0; x < W; x++) { let s = -1; for (let y = 0; y <= H; y++) { const on = y < H && m[y * W + x]; if (on && s < 0) s = y; if (!on && s >= 0) { if (y - s > hh * 0.8) for (let q = s; q < y; q++) m[q * W + x] = 0; s = -1; } } }
      const lab = new Int32Array(W * H), cs = []; // つながった黒のかたまり
      for (let i = 0; i < m.length; i++) if (m[i] && !lab[i]) {
        const c = { id: cs.length + 1, l: W, r: 0, t: H, b: 0, n: 0 }, st = [i]; lab[i] = c.id;
        while (st.length) { const k = st.pop(), x = k % W, y = (k - x) / W; c.n++; if (x < c.l) c.l = x; if (x > c.r) c.r = x; if (y < c.t) c.t = y; if (y > c.b) c.b = y;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx, v = y + dy; if (u >= 0 && v >= 0 && u < W && v < H && m[v * W + u] && !lab[v * W + u]) { lab[v * W + u] = c.id; st.push(v * W + u); } } }
        cs.push(c);
      }
      const big = cs.filter(c => c.b - c.t + 1 > hh * 0.32 && c.b - c.t + 1 < hh * 0.8 && c.r - c.l < hh * 2.5 && c.r - c.l > 1);
      if (!big.length) return null;
      const mid = c => (c.t + c.b) / 2, my = big.map(mid).sort((a, b) => a - b)[big.length >> 1], keep = big.filter(c => Math.abs(mid(c) - my) < hh * 0.25);
      const T = Math.min(...keep.map(c => c.t)), B = Math.max(...keep.map(c => c.b)), L = Math.min(...keep.map(c => c.l)), Rr = Math.max(...keep.map(c => c.r)), pad = Math.round(hh * 0.25);
      const ok = new Set(cs.filter(c => c.t >= T - 2 && c.b <= B + 2 && c.l >= L && c.r <= Rr).map(c => c.id)), near = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ok.has(lab[y * W + x])) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const u = x + dx, v = y + dy; if (u >= 0 && v >= 0 && u < W && v < H) near[v * W + u] = 1; }
      for (let i = 0; i < near.length; i++) if (!near[i]) p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = 255;
      const a = document.createElement('canvas'); a.width = W; a.height = H; a.getContext('2d').putImageData(d, 0, 0);
      const w = Rr - L + 1, h = B - T + 1, c = document.createElement('canvas'); c.width = Math.round((w + pad * 2) * sc); c.height = Math.round((h + pad * 2) * sc);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(a, L, T, w, h, pad * sc, pad * sc, w * sc, h * sc);
      return c;
    };
    // old：前からの読み方の結果、model：機種名。前の読み方と、大きさを変えた読み（最大3回）を合わせて選ぶ。
    // シリアルの頭はトン数と合う（HRB・SRB・HG の数字8桁は機種名の頭2桁と同じ〔HRB5020→50…〕、KD の ARB・ARC は 1003→1・1303→3・2204→2・8025→8）ので、合うものを優先し、次に同じ読みの多いもの
    // （2026-12-26：新しい読み方だけにすると、2027年2月の 50205229 を「30205229」と読んだ）
    const serialOf = async (old, model) => {
      const RE = /^(\d{8}|AR[A-Z]\d{5})$/, d2 = (String(model || '').match(/^(?:HRBC|HRB|SRB|HG)(\d\d)/) || [])[1], ar = { 10: '1', 13: '3', 22: '2', 80: '8' }[d2];
      const fit = t => !d2 || (t[0] === 'A' ? !ar || t[3] === ar : t.startsWith(d2));
      const cnt = new Map(), add = t => { cnt.set(t, (cnt.get(t) || 0) + 1); return fit(t) && cnt.get(t) > 1; };
      if (RE.test(old)) add(old);
      for (const sc of [2, 3, 1.5]) {
        const c = serialCanvas(sc / Math.max(1, k1 / 1.5)); if (!c) break;
        if (opts.debug) (opts.crops = opts.crops || {})['ser' + sc] = c.toDataURL();
        const t = (await ocrText(worker, c, 7, AN)).t; if (opts.debug) (opts.serTries = opts.serTries || []).push(t);
        if (RE.test(t) && add(t)) return t;
      }
      return [...cnt].sort((a, b) => fit(b[0]) - fit(a[0]) || b[1] - a[1]).map(x => x[0])[0] || '';
    };
    const head = {};
    const AN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    { const r = await ocrText(worker, crop('ym'), 7); const m = r.t.match(/(20)?(\d\d)\D{0,2}(\d{1,2})月/); head.ym = m ? `20${m[2]}年${+m[3]}月` : ''; head.ymRaw = r.t; }
    { const r = await ocrText(worker, crop('ser'), 7, AN); const m = r.t.match(/[A-Z]{0,3}\d{5,8}/); head.ser = m ? m[0] : r.t; }
    // 機種名の頭の H を R・K と読むことがある（2026-11-28：HRBC3504→「RRBC3504」、HG2204→「RG2204」で飛ばしていた）
    { const r = await ocrText(worker, crop('model'), 7, AN + '-._'); const t = r.t.replace(/^[^A-Z]*?[I1LRHK]?RB(?=C?\d)/, 'HRB').replace(/^[^A-Z]*?[RNKB]G(?=\d{4})/, 'HG'), m = t.match(/(HRBC|HRB|SRB|HG|EGB)\d{3,4}[A-Z]*/); head.model = m ? m[0] : r.t; }
    // EGB の機種名の数字4桁を英字に読んだとき（「EGB401OE」＝0 を O。2026-11-26 2027年2月 41077247 を EGB 以外で飛ばしていた）は数字に直す
    head.model = String(head.model || '').replace(/^E[G6]B([0-9OoDIl]{4})(?=[A-Z]|$)/, (x, d) => 'EGB' + d.replace(/[OoD]/g, '0').replace(/[Il]/g, '1'));
    // シリアルに赤い印（「社外秘 AMADA Internal Use Only」）が重なると、印の字と数字がつながって「縦線」に見え、罫線を消す処理で数字が欠けた
    // （2026-12-26：2027年3月の HRB・KD で「22405204」→「222520」、「ARB20437」→「1」など）→ 赤い印を消した画像で読み、正しい形になればそちらを使う
    { const s = await serialOf(head.ser, head.model); if (s) head.ser = s; }
    // EGB（2026-11-20）：1行として読むと機種名の後ろの「AE」を落とすことがある（「EGB1303AE」→「EGB1303」）ので、1語として読み直して長い方を使う。
    // シリアル（数字8桁）は英字に読むことがある（「60299223」→「0UZ9ZZ3」）ので、数字だけで読み直す
    if (/^E[G6]B\d/.test(head.model) || /^E[G6]B\d/.test(N(head.model))) {
      const r2 = (await ocrText(worker, crop('model', 3, 'model2'), 13, AN)).t.replace(/^E6B/, 'EGB'), m2 = r2.match(/EGB\d{4}[A-Z]*/);
      if (m2 && !/^EGBRBT/.test(m2[0]) && m2[0].length > String(head.model).length) head.model = m2[0];
      // 上の横線がかすれて外枠の上を1段下に見誤ると、欄の上が切れる（60299223 は数字の上半分が切れていた）→ 欄を上に広げて読み直す。生産年月も同じ
      const up = (k, f) => { const [x0, y0, x1, y1] = box(k), hh = (y1 - y0) * f; return [x0, Math.max(0, y0 - hh), x1, y1]; };
      if (/^EGB\d{4}/.test(head.model) && !/^\d{8}$/.test(head.ser)) {
        // 罫線を消す処理で数字の上が欠けることがあるので、罫線を消さずにそのまま切り出す
        const plain = (b, sc) => { const [x0, y0, x1, y1] = b, c = document.createElement('canvas'); c.width = Math.round((x1 - x0) * sc); c.height = Math.round((y1 - y0) * sc); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(cv, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height); return c; };
        for (const f of [0, 0.4, 0.8]) { const r3 = (await ocrText(worker, plain(up('ser', f), 2), 7, '0123456789')).t, m3 = r3.match(/\d{8}/); if (m3) { head.ser = m3[0]; break; } }
      }
      // 「2027年0O1月」「2027年01_月」のように読んだときも年月にする
      if (/^EGB\d{4}/.test(head.model) && !head.ym) { const m5 = N(head.ymRaw).replace(/[OoD]/g, '0').match(/(20)?(\d\d)年\D?0*(\d{1,2})\D?月/); if (m5) head.ym = `20${m5[2]}年${+m5[3]}月`; }
      if (/^EGB\d{4}/.test(head.model) && !head.ym) {
        for (const f of [0.6, 1]) { const r4 = await ocrText(worker, crop(up('ym', f), 3, 'ym2'), 7), m4 = r4.t.match(/(20)?(\d\d)\D{0,2}(\d{1,2})月/); if (m4) { head.ym = `20${m4[2]}年${+m4[3]}月`; break; } }
      }
    }
    if (opts.want && !opts.want(head)) return { head, dots: [], notes: '', rotated: cv !== cv0, form, early: true };
    { const r = await ocrText(worker, crop(tokBox(), 3, 'tok'), 7, AN + '-'); const m = r.t.match(/[A-Z]{2,3}\d?-\d{3,5}/); head.tok = m ? m[0] : ''; head.tokRaw = r.t; }
    head.country = (await ocrText(worker, crop('country'), 7)).t;
    // opts.countryW：国名が一覧の国にならないときは、欄を上下に広げて（型の位置が少し上にずれて字の下が切れることがある）、国名に出てくる字だけで読み直す
    // （2026-10-27：2027年1月の「日本」「韓国」「フランス」が、字の下が切れて「目朱」「走国」などになった）
    if (opts.countryW && !opts.countryW.ok(head.country)) {
      const [x0, y0, x1, y1] = box('country'), hh = y1 - y0;
      head.countryW = (await ocrText(worker, crop([x0, y0 - hh * 0.15, x1, Math.min(cv.height, y1 + hh * 0.35)], 3, 'countryW'), 7, opts.countryW.chars)).t;
    }
    if (BOX.country2) head.country2 = (await ocrText(worker, crop('country2'), 7)).t; // どちらの国名を使うかは判定（SpJudge）で決める
    // EGB（2026-11-20）：国名の欄の下の罫線のかけらを「ーー」と読み、「日本」が「目本」「上を」になる → ブロックとして読み直したもの（psm 6）も残す（判定で使う）
    // HRB大型・HG（横向きの様式）も同じ（2026-11-28：35045037 の「日本」を「ーー上邊本」と読み、仕向が EXP になった）
    if (/^EGB\d/.test(head.model) || form === 'landscape') { head.country6 = (await ocrText(worker, crop('country', 3, 'country6'), 6)).t; if (BOX.country2) head.country26 = (await ocrText(worker, crop('country2', 3, 'country26'), 6)).t; }
    // 客先名：日本語の文字の間の空白は消し、英語の単語の間の空白は1つ残す（Amada (India) Pvt. Ltd. など）
    const nameText = r => String(r.raw || '').normalize('NFKC').replace(/\s+/g, ' ').trim().replace(/ (?![!-~])|(?<![!-~]) /g, '');
    head.contract = nameText(await ocrText(worker, crop('contract', 3), 7));
    head.dest = nameText(await ocrText(worker, crop('dest', 3), 7));
    // ●の行の項目名
    const dots = [], dotRows = [];
    for (const g of groups) for (const r of R.rows(img, lines, g)) if (r.dot) dotRows.push(r);
    // 表の線がずれていて、● の位置から行を作った数（読み取りの記録に残す。2026-12-18）
    const rescued = dotRows.filter(r => r.rescued).length;
    // 確定仕様書の ● は多くても40ほど。それより多いのは様式の違うページ（読むと時間がかかりすぎる）
    if (dotRows.length > 80) return { skip: `確定仕様書の様式ではない（●が${dotRows.length}個）`, head, form };
    // オプション名の欄の右端：欄の区切り線は行の上端から下端までつながっている（文字の縦線は上下に余白がある）ので、ほぼ全部が黒い縦の列を区切り線とみなす
    const nameRight = r => { for (let x = Math.round(r.lx0 + 40 * k1); x < r.lx1 - 4; x++) if (R.dark(img, x, r.y0 + 1, x + 1, r.y1 - 1) > 0.95 || R.dark(img, x - 1, r.y0 + 1, x + 2, r.y1 - 1) > 0.9) return x; return r.lx1; };
    // HG の様式（2026-10-24）：行全体を読むと読み違いが多いので、オプション名の欄だけを3倍に拡大して1行として読む（HRB は右の欄に SF1224 などがあるので行全体のまま）
    const hg = /^HG\d/.test(N(head.model).toUpperCase());
    // EGB の様式（2026-11-20）：HG と同じく、オプション名の欄だけを3倍に拡大して読む（行の右の欄は説明。2行の行は複数行として読む）
    const egb = /^EGB\d/.test(N(head.model).toUpperCase()), byName = hg || egb;
    const nameCanvas = (r, sc) => { const x1 = nameRight(r), W = Math.max(4, x1 - r.lx0 - 4), H = Math.max(4, r.y1 - r.y0 - 2), c = document.createElement('canvas');
      c.width = Math.round(W * sc); c.height = Math.round(H * sc); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingEnabled = true;
      g.drawImage(cv, r.lx0 + 2, r.y0 + 1, W, H, 0, 0, c.width, c.height); return c; };
    // 白黒にした名前の欄（th より暗い所を黒、ほかを白。白黒のスキャンで字がつぶれたときの読み直し用。2026-11-20 EGB）
    const nameCanvasBin = (r, sc, th) => { const c = nameCanvas(r, sc), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) { const v = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3 < th ? 0 : 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; }
      g.putImageData(d, 0, 0); return c; };
    // 横向きの様式は行が細く文字が小さいので、大きめに拡大して読む（2026-10-22）
    const dotScale = form === 'landscape' ? 3 : 2;
    const rowKey = r => Math.round(r.lx0) + ':' + Math.round(r.y0), dotText = new Map(); // ● の行の読み取りを「別紙仕様書」探しで使い回す
    const rowH0 = (() => { const hs = dotRows.map(r => r.y1 - r.y0).sort((a, b) => a - b); return hs.length ? hs[hs.length >> 1] : 0; })();
    const rowOcr = async r => byName ? (await ocrText(worker, nameCanvas(r, 3), egb && r.y1 - r.y0 > rowH0 * 1.5 ? 6 : 7)).t : (await ocrText(worker, R.cellCanvas(cv, img, r.lx0, r.y0 + k1, r.lx1, r.y1 - k1, dotScale), 6)).t;
    for (const r of dotRows) {
      let t = await rowOcr(r);
      // EGB：名前の欄が幅の狭いもの（特殊仕様の「①」〜「⑤」だけの欄）は、特殊仕様の行の印を付ける（右の欄の OP 名は特殊仕様の「1」で足りる。懸案3）
      const narrow = egb && nameRight(r) - r.lx0 < 45 * k1;
      // EGB：名前の欄が何も読めなかった行（「モジュラーツーリングシステム（AMTS-Ⅲ）【標準】」など）は、行全体を読み直す（2026-11-20）
      if (egb && N(t).length < 2) t = (await ocrText(worker, R.cellCanvas(cv, img, r.lx0, r.y0 + k1, r.lx1, r.y1 - k1, 3), 6)).t;
      if (egb && N(t).length < 2) t = (await ocrText(worker, nameCanvasBin(r, 3, 170), 6)).t; // それでも読めなければ白黒にして
      // opts.unsure：大事な行なのに中身が決まらないとき（EGB の中間板の A／M、角度センサーの軸数など）は、白黒にして倍率を変えて読み直し、決まった読みを使う
      if (egb && opts.unsure && opts.unsure(t)) for (const [sc, th] of [[3, 170], [4, 170], [2, 150]]) { const t2 = (await ocrText(worker, nameCanvasBin(r, sc, th), 7)).t; if (!opts.unsure(t2)) { t = t2; break; } }
      // opts.known：OP にも、よくある項目にも当たらない行は読み違いの見込みが高いので、項目名の欄だけを3倍にしてもう1回読み、両方の文字で判定する（2026-10-27：「オートクラウニング」→「2ドウララニジグ」）
      if (!byName && opts.known && !opts.known(t)) t += ' ' + (await ocrText(worker, nameCanvas(r, 3), 7)).t;
      if (narrow) t = '①' + t;
      dots.push(t); dotText.set(rowKey(r), t);
    }
    // 備考・製造指示追記情報：表の右側の下半分を読む（横向きの様式は「製造指示追記情報」が表の右の真ん中あたりにあるので、上の 1/4 から）
    const mr = R.rows(img, lines, main);
    // EGB は表が左右2つの様式があり、備考・製造指示追記情報はいちばん右の表のさらに右にある（2026-11-20）
    const tableRight = egb ? Math.max(cv.width / 2, ...groups.map(g => Math.max(0, ...R.rows(img, lines, g).map(r => r.lx1)))) : mr.length ? Math.max(...mr.map(r => r.lx1)) : cv.width / 2;
    const ny = Math.round(gy + (cv.height - gy) * (form === 'landscape' ? 0.25 : 0.4));
    // opts.noNotes：備考を使わない機種（HG の判定は備考を見ない）は読まない（2026-10-27 時間短縮）
    let notes = opts.noNotes ? '' : (await ocrText(worker, R.eraseLines(cv, img, lv, tableRight + 6 * k1, ny, fR - 4 * k1, cv.height - 30 * k1, 2 / k1 * 1.3), 6)).t;
    // EGB：右下の「備考」は字が小さく、大きな欄の中では読み落とす（「サービス手配でSF1548H手配有」）ので、下の部分だけ大きくしてもう1回読む（2026-11-20）
    if (egb && !opts.noNotes) notes += ' ' + (await ocrText(worker, R.eraseLines(cv, img, lv, tableRight + 6 * k1, Math.round(cv.height * 0.72), fR - 4 * k1, Math.round(cv.height * 0.93), 3 / k1 * 1.3), 6)).t;
    // 印を付けるための位置（2026-10-24 ユーザー指示：読み解き済みの PDF に、実装の行を黄色で塗り、条件で付けた OP を赤字で書く）
    // rows：● の行（dots と同じ順）のオプション名の欄（行の中の最初の区切り線まで）／slots：オプションの表の最終行のあとの空いた行
    // 行の記入の量：欄の区切り線（縦にほぼ全部が黒い列）は数えない（空いた行でも区切り線があると「記入あり」に見えていた。2026-10-24）
    // 罫線のかけら（スキャンの傾き）も数えない（R.rowInk。2026-12-26）
    const inkOf = r => R.rowInk(img, r.lx0 + 4 * k1, r.y0 + 3, Math.min(r.lx1, r.lx0 + 600 * k1) - 4 * k1, r.y1 - 2, 27 * k1, Math.round(20 * k1));
    // 記入のある行：罫線を除いた黒が、幅 30px ほどの所に 36 画素より多く集まっている行（実測：空いた行は 34 以下、①〜⑤だけの行は 40〜108、文字のある行は 100 以上。k1=1.5 のとき）
    const inked = r => inkOf(r) > 16 * k1 * k1;
    let lastUsed = -1; mr.forEach((r, i) => { if (inked(r)) lastUsed = i; });
    // 赤字を書く起点（2026-10-24 ユーザー指示）：OP の記載の最後の項目「別紙仕様書」の行。表ごとに最後に記入のある行を読んで探す
    // （ATC の様式は「別紙仕様書」が右の表にある＝左の表の下に書くと枠の外にはみ出していた。見つからない様式はオプションの表の最終行のあと）
    // 赤字を書く場所の候補（areas）：列の組（表）ごとに、項目の最後の行と、その下の空きの下端。
    // 「別紙仕様書」のある表（anchor）では、「別紙仕様書」から下に続く項目（HG の海外向けはスペアパーツ）の最後のあとに書き、次に記入のある行（注意書きの囲みなど）の手前までを使う。
    // 何も書かれていない表（国内のベーシック・Biモデルの右の表など）も候補に入れる（2026-12-26。前は候補から外れ、左の欄外や「提出書類」の上に書いていた）。
    // 時間短縮（2026-10-27 ユーザー指示「70枚で25分 → 3分ほどに」）：探すのは赤字を書くページだけ（locate を呼んだとき）。
    // 表ごとに下から1行ずつ順に読み（縦の様式は「別紙仕様書」が表の最後の行なので4行まで、横向きは後ろに項目が続くので16行まで）、見つかったらやめる。● の行は読み取りを使い回す
    const locate = async () => {
      const tbl = groups.map(g => { const rs = R.rows(img, lines, g), ink = rs.map(inked);
        return { g, rs, ink, cand: rs.map((r, i) => i).filter(i => ink[i]).reverse(), b: -1 }; }).filter(t => t.rs.length);
      const depth = opts.anchorDepth || (form === 'landscape' ? 16 : 4); // anchorDepth：確認用に深さを変える
      search: for (let k = 0; k < depth; k++) for (const t of tbl) {
        const i = t.cand[k]; if (i === undefined) continue;
        // 横向きの様式は文字が小さいので、項目名の欄だけを3倍にして1行として読む（HG の「別紙仕様書」を読み違えていた）
        const r = t.rs[i], s = dotText.has(rowKey(r)) ? dotText.get(rowKey(r)) : form === 'landscape' ? (await ocrText(worker, nameCanvas(r, 3), 7)).t
          : (await ocrText(worker, R.cellCanvas(cv, img, r.lx0, r.y0 + k1, Math.min(r.lx1, r.lx0 + 300 * k1), r.y1 - k1, 2), 6)).t;
        geom.tried.push({ kx: Math.round(t.g.kx0), y0: Math.round(r.y0), y1: Math.round(r.y1), t: s });
        // 縦の様式は字が小さく「別抵中業参無」「別光計稼入多無」のように読むことがある → 頭が「別」で「無・有・部」のある行も「別紙仕様書」とみなす（「別置」「別途」は除く。2026-12-26）
        if (/別紙|紙仕様/.test(s) || (form !== 'landscape' && /^[^一-龠]{0,2}別(?![置途]).{2,}[無有部]/.test(s))) { t.b = i; geom.anchorK = k; break search; }
      }
      for (const { g, rs, ink, b } of tbl) {
        let e = ink.lastIndexOf(true), lim = rs[rs.length - 1].y1;
        if (b >= 0) { e = b; while (e + 1 < rs.length && ink[e + 1]) e++; const nx = ink.indexOf(true, e + 1); if (nx >= 0) lim = rs[nx].y0; }
        // 空いた行の右端（区切り線の無い行なので表の右端）。e が -1 なら何も書かれていない表＝いちばん上から使う
        const free = rs.slice(e + 1).filter(r => r.y1 <= lim + 1), r0 = rs[Math.max(0, e)], y1 = e < 0 ? rs[0].y0 : r0.y1;
        const a = { x0: r0.lx0, y0: r0.y0, x1: free.length ? Math.max(...free.map(r => r.lx1)) : r0.lx1, y1, bottom: lim };
        geom.areas.push(a);
        if (b >= 0 && !geom.anchor) geom.anchor = a;
      }
    };
    // 備考・製造指示追記情報の行：表の右の欄を横に見て、文字のある段を1行ずつ切り出して読む（呼んだときだけ）
    const noteLines = async () => {
      const x0 = Math.round(tableRight + 6 * k1), x1 = Math.round(fR - 4 * k1), y0 = Math.round(gy), y1 = Math.round(cv.height - 30 * k1), W = x1 - x0, out = [];
      const cnt = []; for (let y = y0; y < y1; y++) { let n = 0; for (let x = x0; x < x1; x++) n += img.b[y * img.w + x]; cnt.push(n > W * 0.5 ? 0 : n); } // 罫線（横に長い黒）は数えない
      let st = -1;
      for (let i = 0; i <= cnt.length; i++) {
        const ink = i < cnt.length && cnt[i] > 2;
        if (ink && st < 0) st = i;
        if (!ink && st >= 0) {
          const a = y0 + st, b = y0 + i; st = -1;
          if (b - a < 8 * k1 || b - a > 40 * k1) continue;
          let l = x1, r = x0; for (let x = x0; x < x1; x++) { let n = 0; for (let y = a; y < b; y++) n += img.b[y * img.w + x]; if (n > 0 && n < (b - a) * 0.9) { if (x < l) l = x; r = x; } }
          if (r - l < 20 * k1) continue;
          out.push({ x0: l - 3, y0: a - 2, x1: r + 3, y1: b + 2 });
          if (out.length >= 24) break;
        }
      }
      for (const o of out) o.t = (await ocrText(worker, R.eraseLines(cv, img, lv, o.x0, o.y0, o.x1, o.y1, 2 / k1 * 1.3), 7)).t;
      return out;
    };
    const geom = {
      w: cv.width, h: cv.height,
      rows: dotRows.map(r => ({ x0: r.lx0, y0: r.y0, x1: nameRight(r), y1: r.y1 })),
      slots: mr.slice(lastUsed + 1).map(r => ({ x0: r.lx0, y0: r.y0, x1: r.lx1, y1: r.y1 })),
      rowH: mr.length ? mr.map(r => r.y1 - r.y0).sort((a, b) => a - b)[mr.length >> 1] : 26 * k1,
      bottom: mr.length ? mr[mr.length - 1].y1 : cv.height - 60 * k1, left: mr.length ? mr[0].lx0 : fL,
      anchor: null, areas: [], tried: [], locate, // tried：「別紙仕様書」を探して読んだ行（確認用）。anchor・areas は locate() で決まる
      model: box('model'), // 機種名の欄（EGB の AE の機械は機種名の「AE」の部分をマーキング。2026-11-20）
      noteLines, // 備考・製造指示追記情報の1行ずつの位置と文字（EGB：備考に OP の記載があって ● が無いとき、その行をマーキング。2026-11-20）
    };
    return { head, dots, notes, rescued, rotated: cv !== cv0, form, geom, canvas: opts.keepCanvas ? cv : undefined };
  }
  G.SpPage = { readPage, rotate };
})(window);
