// 読み解き済みの PDF（2026-10-24 ユーザー指示）：読み解いたページに印を付けて、PDF にまとめる
// ① 帳票で「1」にした OP の根拠の ● の行は、オプション名の欄を黄色の蛍光ペンで塗る
// ② ● ではなく条件で付けた OP（W24・標準ﾌﾞﾚｰｶ・特殊仕様・ATC 装置など）は、オプションの表の最終行のあとの空いた行に、1行に1つずつ赤字で書き、黄色で塗る
//    （空いた行が足りなければ表の下に続ける。文字の大きさは確定仕様書の行の高さに合わせる。備考欄などの枠は使わない）
(function (G) {
  // 赤字で書くときの名前（帳票の列名と変えるもの。2026-10-24 ユーザー指示「LEDケーブルKDのみ は LEDケーブル で OK」）
  const LABEL = { 'LEDｹｰﾌﾞﾙKDのみ': 'LEDｹｰﾌﾞﾙ' };
  // どの行を塗り、どの OP を赤字にするか。judge(p) は帳票の1行（f＝OP の番号 → 実装）を返す関数、ops は [{ no, name }]
  // 条件の OP：● が1つも無くても「1」になる OP。そのほかは、その行だけで「1」になる行と、その行を外すと「1」が消える行を根拠とする
  function plan(p, judge, ops) {
    const row = judge(p); if (!row || row.skip) return null;
    // EGB（2026-11-20）：塗る行と欄外の赤字は判定（judgeEGB）が決める（3点ゲージ・ｸﾗﾝﾌﾟ・TAB などは ● の行を塗ったうえで欄外にも書く）
    if (row.plan) return { hl: row.plan.hl.slice(), cond: row.plan.cond.map(t => LABEL[t] || t), model: row.plan.model || '', modelText: (p.head || {}).model || '', notes: row.plan.notes || [] };
    const dots = p.dots || [], on = Object.keys(row.f).filter(k => row.f[k]).map(Number);
    const bare = judge({ ...p, dots: [] }).f || {}, hl = new Set(), cond = [];
    for (const k of on) {
      if (bare[k]) { cond.push(k); continue; }
      dots.forEach((d, i) => {
        if (judge({ ...p, dots: [d] }).f[k] || !judge({ ...p, dots: dots.filter((_, j) => j !== i) }).f[k]) hl.add(i);
      });
    }
    const name = k => { const n = (ops.find(o => o.no === k) || {}).name || String(k); return LABEL[n] || n; };
    return { hl: [...hl].sort((a, b) => a - b), cond: cond.map(name) };
  }
  const MARK = 'rgb(255,238,40)', RED = '#E00000';
  // 印を描く（cv は読み取りに使ったページの画像。回した向きのまま）
  function draw(cv, geom, pl) {
    const g = cv.getContext('2d'), hh = Math.max(10, geom.rowH);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.save(); g.globalCompositeOperation = 'multiply'; g.fillStyle = MARK; // 文字が透けるように「乗算」で塗る
    for (const i of pl.hl) { const r = geom.rows[i]; if (r) g.fillRect(r.x0 + 2, r.y0 + 2, r.x1 - r.x0 - 4, r.y1 - r.y0 - 3); }
    // 備考・製造指示追記情報の行（EGB：OP の記載があって ● が無い行。後日担当が客先へ確認する）
    for (const r of pl.noteBoxes || []) g.fillRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
    // 機種名の「AE」の部分（EGB の AE の機械は IO。2026-11-20）：機種名の欄の文字の幅から、後ろの記号の分だけ塗る
    if (pl.model && geom.model) {
      const [x0, y0, x1, y1] = geom.model.map(Math.round), d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data, W = x1 - x0, H = y1 - y0;
      // 文字のある列のかたまり（間が字の高さの0.6倍より狭いものはつなぐ）のうち、いちばん左のものを機種名の文字とみなす（欄の右の罫線のかけらなどを外す）
      // 欄の上下の罫線（横に長い黒）は数えない（2026-12-26：罫線まで文字とみなし、「AE」の右の何も無い所を塗っていた）
      const cnt = new Array(W).fill(0);
      for (let y = 0; y < H; y++) for (let x = 0, st = -1; x <= W; x++) {
        const k = (y * W + x) * 4, on = x < W && d[k] + d[k + 1] + d[k + 2] < 300;
        if (on && st < 0) st = x;
        if (!on && st >= 0) { if (x - st < H) for (let i = st; i < x; i++) cnt[i]++; st = -1; }
      }
      const ink = cnt.map(n => n > 1 && n < H * 0.8);
      const runs = []; for (let x = 0; x < W; x++) if (ink[x]) { const q = runs[runs.length - 1]; if (q && x - q[1] < H * 0.6) q[1] = x; else runs.push([x, x]); }
      const big = runs.filter(q => q[1] - q[0] > H * 0.8), [l, r] = big.length ? big[0] : [-1, -1];
      const txt = String(pl.modelText || '').replace(/\s+/g, ''), k = txt.lastIndexOf(pl.model);
      if (l >= 0 && r > l && k > 0) { const cw = (r - l) / txt.length, a = x0 + l + cw * k - 3; g.fillRect(a, y0 + 2, cw * pl.model.length + 6, H - 4); }
    }
    g.restore();
    if (!pl.cond.length) return;
    // 赤字（2026-10-24 ユーザー指示）：「別紙仕様書」のある表の最後の項目から1行あけて、1行に1つずつ。
    // 文字は2行分くらいの大きさ（マス目には合わせない）。黄色の蛍光ペンも塗る
    // 書く場所（2026-12-26 ユーザー指示「スペースの見極め」）：①「別紙仕様書」の下の空き → ②右の表の空き → ③左の表の空き。印刷のある所（「提出書類」など）には重ねない。
    // 入りきらないときは、同じ場所で 1行あけるのをやめる → 右の列に続ける → 文字を小さくする、の順に試してから、次の場所へ移る
    const s0 = geom.slots[0], n = pl.cond.length, areas = (geom.areas || []).slice().sort((p, q) => q.x0 - p.x0);
    const order = [geom.anchor, ...areas.filter(a => a !== geom.anchor)].filter(Boolean);
    const FONT = f => `bold ${f}px "BIZ UDPGothic","Yu Gothic UI","Meiryo",sans-serif`;
    const layout = (a, k, gap) => {
      const lh = hh * 2 * k, fs = Math.round(hh * 1.5 * k); g.font = FONT(fs);
      const x = a.x0 + Math.round(hh * 0.3), top = a.y1 + hh * gap, colW = Math.max(...pl.cond.map(t => g.measureText(t).width)) + hh * 1.5;
      const per = Math.floor((a.bottom - top + 2) / lh), cols = Math.max(1, Math.floor((a.x1 - x + hh) / colW));
      return per >= 1 && x + colW - hh * 1.5 <= a.x1 + 2 && per * cols >= n ? { x, top, lh, fs, per, colW } : null;
    };
    let L = null;
    for (const a of order) { for (const k of [1, 0.8, 0.65, 0.5]) { L = layout(a, k, 1) || layout(a, k, 0.1); if (L) break; } if (L) break; }
    if (!L) { // どの表にも空きが無い：オプションの表の下の欄外
      const lh = hh * 2, fs = Math.round(hh * 1.5), top = (s0 ? s0.y0 : geom.bottom) + hh; g.font = FONT(fs);
      L = { x: (s0 ? s0.x0 : geom.left) + Math.round(hh * 0.3), top, lh, fs, per: Math.max(1, Math.floor((cv.height - 4 - top) / lh)), colW: Math.max(...pl.cond.map(t => g.measureText(t).width)) + hh * 1.5 };
      geom.noSpace = true;
    }
    const { x, top, lh, per, colW } = L; g.font = FONT(L.fs); g.textBaseline = 'middle';
    geom.placed = { x, top, bottom: top + Math.min(per, n) * lh, x1: x + Math.ceil(n / per) * colW - hh * 1.5, scale: lh / (hh * 2) }; // 確認用
    pl.cond.forEach((t, j) => {
      const xx = x + Math.floor(j / per) * colW, y0 = top + (j % per) * lh, y1 = y0 + lh;
      const w = g.measureText(t).width, pad = Math.round(hh * 0.15);
      g.save(); g.globalCompositeOperation = 'multiply'; g.fillStyle = MARK; g.fillRect(xx - pad, y0 + pad, w + pad * 2, lh - pad * 2); g.restore();
      g.fillStyle = RED; g.fillText(t, xx, (y0 + y1) / 2 + 1);
    });
  }
  // 画像（JPEG）のページから PDF を作る。pages：[{ jpg: Uint8Array, w, h（画素）, dpi }]
  function pdf(pages) {
    const enc = new TextEncoder(), parts = [], offs = []; let size = 0;
    const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
    const obj = (n, body) => { offs[n] = size; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
    put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10])); // 2行目は「中身がバイナリ」の印
    const n = pages.length, kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
    obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => put(`<< /Type /Pages /Count ${n} /Kids [${kids}] >>`));
    pages.forEach((pg, i) => {
      const P = 3 + i * 3, C = P + 1, I = P + 2, k = 72 / (pg.dpi || 150), W = (pg.w * k).toFixed(2), H = (pg.h * k).toFixed(2);
      const cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      obj(P, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${I} 0 R >> >> /Contents ${C} 0 R >>`));
      obj(C, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
      obj(I, () => { put(`<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpg.length} >>\nstream\n`); put(pg.jpg); put('\nendstream'); });
    });
    const total = 3 + n * 3, xref = size;
    put(`xref\n0 ${total}\n0000000000 65535 f \n` + offs.slice(1, total).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size); let p = 0; for (const b of parts) { out.set(b, p); p += b.length; } return out;
  }
  // ページの画像を、PDF に入れる大きさ（dpi）に縮めて JPEG にする（ファイルを軽くするため。読み取りは 216dpi＝3倍で行う）
  // 標準は 130dpi・画質 0.6（2026-10-24 ユーザー指示「10MB は重たいので 70% ほどに」：150dpi・0.7 の 311KB/ページ → 219KB/ページ。細かい字も読める）
  const DPI = 130, QUALITY = 0.6;
  async function page(cv, dpi, quality) {
    dpi = dpi || DPI; quality = quality || QUALITY;
    const s = dpi / 216, c = document.createElement('canvas');
    c.width = Math.round(cv.width * s); c.height = Math.round(cv.height * s);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', quality));
    return { jpg: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height, dpi };
  }
  G.SpMark = { plan, draw, pdf, page };
})(window);
