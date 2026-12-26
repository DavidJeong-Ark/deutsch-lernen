/* DEUTSCH LERNEN — Unified Shadowing Audio Player, Read-Aloud & SRS Deck Engine */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayDay = () => { const d = new Date(); return Math.floor((d - d.getTimezoneOffset() * 6e4) / 864e5); };
  const fmtNum = n => Number(n || 0).toLocaleString('ko-KR');

  /* ── Persistent State ── */
  const STORE_KEY = 'deutsch-lernen-v1';
  const DEF_STATE = {
    v: 2,
    theme: 'auto',
    rate: 1.00,
    cnt: 0,       // 0=무한, 1/3/5/10
    gap: 'len',   // '0'|'0.5'|'1'|'2'|'len'
    rep: 3,       // 전체 따라 읽기 시 문장당 반복
    vread: 'both',// 'both' | 'hw'
    hide: [],     // ['ph','ko','sl','st','vko','veko']
    pat: {},      // { P01: 0..5 }
    vchk: {},     // { 'vocab-a1:1': 0..3 }
    srs: {},      // { 'vocab-a1:1': [box, dueDay] }
    log: {},      // { dayNum: spokenCount }
  };
  let S = { ...DEF_STATE };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    S = {
      ...DEF_STATE,
      ...raw,
      hide: Array.isArray(raw.hide) ? raw.hide : [],
      pat: raw.pat || {},
      vchk: raw.vchk || {},
      srs: raw.srs || {},
      log: raw.log || {},
    };
    // One-time migration: ElevenLabs v4 MP3s are natively recorded at learner speed (0.85x),
    // so reset old saved 0.85 rate to pristine 1.00x (zero browser time-stretching distortion)
    if (!raw.v || raw.v < 2) {
      S.v = 2;
      S.rate = 1.00;
      localStorage.setItem(STORE_KEY, JSON.stringify(S));
    }
  } catch {}
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch {} };
  const addSpoken = (n = 1) => { const d = String(todayDay()); S.log[d] = (S.log[d] || 0) + n; save(); };

  /* ── Theme Toggle ── */
  function applyTheme() {
    const root = document.documentElement;
    if (S.theme === 'dark') root.setAttribute('data-theme', 'dark');
    else if (S.theme === 'light') root.setAttribute('data-theme', 'light');
    else root.removeAttribute('data-theme');
    const tb = $('#theme-btn');
    if (tb) tb.textContent = S.theme === 'dark' ? '밝게' : S.theme === 'light' ? '어둡게' : '야간';
  }
  function cycleTheme() {
    const isDark = S.theme === 'dark' || (S.theme === 'auto' && matchMedia('(prefers-color-scheme:dark)').matches);
    S.theme = isDark ? 'light' : 'dark';
    save();
    applyTheme();
  }

  /* ── Gender Formatting Helpers ── */
  const cleanSpeak = s => String(s || '')
    .replace(/[„“”"«»]/g, '')
    .replace(/\s*[=→↔].*$/, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s*\/\s*/g, ', ')
    .replace(/…/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  function genderSpan(art, core, gender) {
    const cls = gender === 'm' || gender === 'mf' ? 'g-m' : gender === 'f' ? 'g-f' : gender === 'n' ? 'g-n' : gender === 'pl' ? 'g-pl' : '';
    const artHtml = art ? `<span class="${cls}">${esc(art)}</span> ` : '';
    const coreCls = cls ? `v-core ${cls}` : 'v-core';
    return `${artHtml}<span class="${coreCls}">${esc(core)}</span>`;
  }

  function genderArticleWord(str) {
    const m = /^(der|die|das)\s+(.+)$/.exec(str.trim());
    if (!m) return esc(str);
    const cls = m[1] === 'der' ? 'g-m' : m[1] === 'die' ? 'g-f' : 'g-n';
    return `<span class="${cls}">${esc(m[1])} ${esc(m[2])}</span>`;
  }

  /* ── Dual Audio Engine (Studio MP3 + German Web Speech TTS) ── */
  const au = new Audio();
  au.preload = 'auto';
  const tts = window.speechSynthesis || null;
  let deVoice = null;
  let warnedNoVoice = false;

  function pickVoice() {
    if (!tts) return null;
    try {
      const vs = tts.getVoices().filter(v => /^de/i.test(v.lang));
      deVoice =
        vs.find(v => /natural|online/i.test(v.name) && /de-DE/i.test(v.lang)) ||
        vs.find(v => /google/i.test(v.name) && /de-DE/i.test(v.lang)) ||
        vs.find(v => /anna|helena|katja|conrad|martin|petra/i.test(v.name)) ||
        vs.find(v => /de-DE/i.test(v.lang)) ||
        vs[0] ||
        null;
    } catch {}
    return deVoice;
  }
  if (tts) {
    pickVoice();
    try { tts.addEventListener('voiceschanged', pickVoice); } catch {}
  }

  function showNoVoiceHint() {
    if (warnedNoVoice) return;
    warnedNoVoice = true;
    if ($('#novoice-warn')) return;
    const p = document.createElement('p');
    p.id = 'novoice-warn';
    p.className = 'warn-banner';
    p.textContent = '이 브라우저에는 독일어 TTS 음성이 기본 설치되어 있지 않습니다. 초록 점(●)이 붙은 원어민 MP3 문장은 그대로 재생되며, 단어장 음성까지 들으시려면 Edge · Chrome · Safari를 이용해 주세요.';
    const main = $('#main');
    if (main) main.prepend(p);
  }

  let tok = 0;
  let gapTimer = 0;
  let gapRaf = 0;

  function setBar(ratio) {
    const b = $('#p-bar');
    if (b) b.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio))})`;
  }

  function hush() {
    tok++;
    clearTimeout(gapTimer);
    cancelAnimationFrame(gapRaf);
    setBar(0);
    try { au.pause(); au.onended = null; au.onerror = null; } catch {}
    try { tts?.cancel(); } catch {}
  }

  function playOneSpeech(text, mp3, rate) {
    const myTok = tok;
    const t0 = performance.now();
    return new Promise(resolve => {
      const done = ok => {
        const dur = Math.max(0.5, (performance.now() - t0) / 1000);
        resolve({ ok: ok && myTok === tok, dur });
      };
      if (mp3) {
        const tryPlay = (src, retried) => {
          au.src = src;
          au.defaultPlaybackRate = rate;
          au.playbackRate = rate;
          au.preservesPitch = true;
          au.webkitPreservesPitch = true;
          au.onended = () => done(true);
          au.onerror = () => {
            if (!retried && /\/(hw|ex)\//.test(src)) {
              return tryPlay(src.replace(/\/(hw|ex)\//, '/$1_'), true);
            }
            done(false);
          };
          const pr = au.play();
          if (pr && pr.catch) pr.catch(() => done(false));
        };
        tryPlay(mp3, false);
        return;
      }
      const sp = cleanSpeak(text);
      if (!sp) return done(false);
      const v = deVoice || pickVoice();
      if (!tts) { showNoVoiceHint(); return done(false); }
      try { tts.cancel(); } catch {}
      const u = new SpeechSynthesisUtterance(sp);
      u.lang = 'de-DE';
      if (v) u.voice = v;
      u.rate = Math.max(0.5, Math.min(1.5, rate));
      let finished = false;
      const maxMs = Math.max(6000, Math.min(24000, sp.length * 160 / Math.max(0.5, rate)));
      const safeTo = setTimeout(() => finish(true), maxMs);
      const finish = ok => { if (!finished) { finished = true; clearTimeout(safeTo); done(ok); } };
      u.onend = () => finish(true);
      u.onerror = () => { if (!v) showNoVoiceHint(); finish(false); };
      tts.speak(u);
    });
  }

  // Quick 1-shot pronunciation (clicking any word, pronunciation chip, or flashcard)
  async function speakNow(text, mp3 = '') {
    if (PL && PL.on) stopPlayer();
    hush();
    const res = await playOneSpeech(text, mp3, S.rate);
    if (res.ok) addSpoken(1);
    return res.ok;
  }

  /* ── Sticky Bottom Shadowing Player ── */
  const ICON_PLAY = 'M7 4.5v15l13-7.5z';
  const ICON_PAUSE = 'M6 5h4v14H6zM14 5h4v14h-4z';

  // PL = { tracks: [{id, label, text, text2?, mp3, rowId?}], i, mode: 'one'|'all', on, round, repPer }
  let PL = null;

  function ensurePlayerShell() {
    if ($('#player')) return;
    const isVocab = document.body.dataset.page === 'vocab';
    const el = document.createElement('div');
    el.id = 'player';
    el.hidden = true;
    el.innerHTML = `
      <div class="prow">
        <button id="p-prev" aria-label="앞 문장"><svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM19 5v14l-10-7z"/></svg></button>
        <button id="p-play" aria-label="재생"><svg viewBox="0 0 24 24"><path d="${ICON_PLAY}"/></svg></button>
        <button id="p-next" aria-label="다음 문장"><svg viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM5 5v14l10-7z"/></svg></button>
        <div id="p-now" aria-live="polite"><b>재생 대기</b><span>번호 버튼을 누르면 그 문장만 반복합니다.</span><i id="p-bar"></i></div>
        <button id="p-more" aria-expanded="false">설정</button>
      </div>
      <div class="sp-row">
        <button class="adj" id="p-slow" aria-label="느리게">−</button>
        <input id="p-rate" type="range" min="0.50" max="1.50" step="0.05" value="${S.rate.toFixed(2)}" aria-label="재생 속도">
        <button class="adj" id="p-fast" aria-label="빠르게">+</button>
        <span id="p-rv">${S.rate.toFixed(2)}배</span>
        <div class="sp-presets">
          <button data-sp="0.85">0.85×</button>
          <button data-sp="1.00">1.00×</button>
          <button data-sp="1.15">1.15×</button>
        </div>
      </div>
      <div id="p-opt" hidden>
        <label>한 문장 반복 횟수
          <select id="p-cnt">
            <option value="0">계속 반복</option>
            <option value="1">1번</option>
            <option value="3">3번</option>
            <option value="5">5번</option>
            <option value="10">10번</option>
          </select>
        </label>
        <label>문장 뒤 따라 하기 간격
          <select id="p-gap">
            <option value="0">없음</option>
            <option value="0.5">0.5초</option>
            <option value="1">1초</option>
            <option value="2">2초</option>
            <option value="len">문장 길이만큼</option>
          </select>
        </label>
        <label>전체 따라 읽기 반복
          <select id="p-rep">
            <option value="1">문장당 1번씩</option>
            <option value="2">문장당 2번씩</option>
            <option value="3">문장당 3번씩</option>
            <option value="5">문장당 5번씩</option>
          </select>
        </label>
        ${isVocab ? `
        <label>단어장 읽기 방식
          <select id="p-vread">
            <option value="both">표제어 + 예문 함께</option>
            <option value="hw">표제어만 읽기</option>
          </select>
        </label>` : ''}
      </div>
    `;
    document.body.appendChild(el);

    $('#p-cnt').value = String(S.cnt);
    $('#p-gap').value = String(S.gap);
    $('#p-rep').value = String(S.rep);
    if ($('#p-vread')) $('#p-vread').value = S.vread;
    syncRateUI();

    $('#p-play').onclick = () => {
      if (!PL || !PL.tracks.length) return;
      if (PL.on) stopPlayer();
      else runPlayer();
    };
    $('#p-prev').onclick = () => stepTrack(-1);
    $('#p-next').onclick = () => stepTrack(1);
    $('#p-slow').onclick = () => setRate(S.rate - 0.05);
    $('#p-fast').onclick = () => setRate(S.rate + 0.05);
    $('#p-rate').oninput = e => setRate(parseFloat(e.target.value));
    $$('.sp-presets button').forEach(b => b.onclick = () => setRate(parseFloat(b.dataset.sp)));
    $('#p-more').onclick = () => {
      const opt = $('#p-opt');
      const open = opt.hidden;
      opt.hidden = !open;
      $('#p-more').setAttribute('aria-expanded', String(open));
    };
    $('#p-cnt').onchange = e => { S.cnt = +e.target.value; save(); paintPlayer(); };
    $('#p-gap').onchange = e => { S.gap = e.target.value; save(); };
    $('#p-rep').onchange = e => { S.rep = +e.target.value; save(); if (PL) PL.repPer = S.rep; paintPlayer(); };
    if ($('#p-vread')) $('#p-vread').onchange = e => { S.vread = e.target.value; save(); };
  }

  function syncRateUI() {
    const r = Math.min(1.5, Math.max(0.5, Math.round(S.rate * 20) / 20));
    S.rate = r;
    if ($('#p-rate')) $('#p-rate').value = r.toFixed(2);
    if ($('#p-rv')) $('#p-rv').textContent = r.toFixed(2) + '배';
    $$('.sp-presets button').forEach(b => b.classList.toggle('act', Math.abs(parseFloat(b.dataset.sp) - r) < 0.01));
    try { au.playbackRate = r; } catch {}
  }

  function setRate(v) {
    S.rate = Math.min(1.5, Math.max(0.5, Math.round(v * 20) / 20));
    save();
    syncRateUI();
  }

  function setPlaylist(tracks, startIndex = 0, mode = 'all', autoPlay = false) {
    ensurePlayerShell();
    stopPlayer();
    if (!tracks || !tracks.length) {
      PL = null;
      $('#player').hidden = true;
      document.body.classList.remove('has-player');
      return;
    }
    PL = { tracks, i: Math.max(0, Math.min(startIndex, tracks.length - 1)), mode, on: false, round: 1, repPer: S.rep };
    $('#player').hidden = false;
    document.body.classList.add('has-player');
    paintPlayer();
    if (autoPlay) runPlayer();
  }

  function clearRowHighlights() {
    $$('.drill-row.on, .qa-row.on, .v-row.on, .v-line.on, .rsent.on').forEach(el => el.classList.remove('on'));
    $$('.num[aria-pressed="true"], .v-rep[aria-pressed="true"]').forEach(b => b.setAttribute('aria-pressed', 'false'));
  }

  function paintPlayer(customTitle = null) {
    if (!PL || !PL.tracks.length) return;
    const cur = PL.tracks[PL.i];
    $('#p-play path').setAttribute('d', PL.on ? ICON_PAUSE : ICON_PLAY);
    $('#p-play').setAttribute('aria-label', PL.on ? '멈춤' : '재생');

    clearRowHighlights();
    if (cur && cur.lineId) {
      const le = document.getElementById(cur.lineId);
      if (le) {
        if (PL.on || PL.mode === 'one') le.classList.add('on');
        const rb = le.querySelector('.v-rep');
        if (rb) rb.setAttribute('aria-pressed', String(PL.on && PL.mode === 'one'));
      }
    } else if (cur && cur.rowId) {
      const el = document.getElementById(cur.rowId);
      if (el) {
        if (PL.on || PL.mode === 'one') el.classList.add('on');
        const nb = el.querySelector('.num');
        if (nb) nb.setAttribute('aria-pressed', String(PL.on && PL.mode === 'one'));
      }
    }

    const head = customTitle || (
      PL.mode === 'one'
        ? `${cur.label} 반복${PL.on ? ` · ${PL.round}${S.cnt ? '/' + S.cnt : ''}번째` : ''}`
        : `따라 읽기 · ${PL.i + 1}/${PL.tracks.length}${PL.on && PL.repPer > 1 ? ` · ${PL.round}/${PL.repPer}번째` : ''}`
    );
    $('#p-now b').textContent = head;
    $('#p-now span').textContent = cur.text + (cur.text2 && S.vread === 'both' ? ' — ' + cur.text2 : '');
  }

  function stopPlayer() {
    hush();
    if (PL) {
      PL.on = false;
      paintPlayer();
    } else {
      clearRowHighlights();
    }
  }

  function stepTrack(delta) {
    if (!PL || !PL.tracks.length) return;
    const wasOn = PL.on;
    hush();
    PL.i = (PL.i + delta + PL.tracks.length) % PL.tracks.length;
    PL.round = 1;
    if (wasOn) runPlayer();
    else paintPlayer();
    scrollActiveIntoView();
  }

  function scrollActiveIntoView() {
    if (!PL) return;
    const cur = PL.tracks[PL.i];
    if (!cur || !cur.rowId) return;
    const el = document.getElementById(cur.rowId);
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 72 || r.bottom > window.innerHeight - 190) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function waitGap(sec, myTok) {
    if (sec <= 0.05) return Promise.resolve(true);
    return new Promise(resolve => {
      const t0 = performance.now();
      const ms = sec * 1000;
      paintPlayer(`지금 따라 하세요 (${sec.toFixed(1)}초)`);
      function tick(now) {
        if (myTok !== tok) { setBar(0); return resolve(false); }
        const ratio = Math.min(1, (now - t0) / ms);
        setBar(ratio);
        if (ratio < 1) gapRaf = requestAnimationFrame(tick);
      }
      gapRaf = requestAnimationFrame(tick);
      gapTimer = setTimeout(() => {
        cancelAnimationFrame(gapRaf);
        setBar(0);
        resolve(myTok === tok);
      }, ms);
    });
  }

  async function runPlayer() {
    if (!PL || !PL.tracks.length) return;
    hush();
    const p = PL;
    const myTok = tok;
    p.on = true;
    paintPlayer();
    scrollActiveIntoView();

    while (p.on && p === PL && myTok === tok) {
      const cur = p.tracks[p.i];
      paintPlayer();
      const r1 = await playOneSpeech(cur.text, cur.mp3, S.rate);
      if (myTok !== tok || !p.on || p !== PL) return;
      if (!r1.ok) { p.on = false; paintPlayer(); return; }

      let totalDur = r1.dur;
      if (cur.text2 && S.vread === 'both') {
        await new Promise(r => { gapTimer = setTimeout(r, 380); });
        if (myTok !== tok || !p.on || p !== PL) return;
        const r2 = await playOneSpeech(cur.text2, cur.mp3_2 || '', S.rate);
        if (myTok !== tok || !p.on || p !== PL) return;
        totalDur += r2.dur;
      }

      const gapSec = S.gap === 'len'
        ? Math.max(1.2, Math.min(7.5, totalDur * 1.1))
        : parseFloat(S.gap || '0');

      if (gapSec >= 0.4) {
        const okGap = await waitGap(gapSec, myTok);
        if (!okGap || !p.on || p !== PL) return;
      }
      addSpoken(1);

      if (p.mode === 'one') {
        if (S.cnt > 0 && p.round >= S.cnt) {
          p.round = 1;
          return stopPlayer();
        }
        p.round++;
      } else {
        const repLim = p.repPer || 1;
        if (p.round < repLim) {
          p.round++;
        } else if (p.i < p.tracks.length - 1) {
          p.i++;
          p.round = 1;
          scrollActiveIntoView();
        } else {
          p.i = 0;
          p.round = 1;
          return stopPlayer();
        }
      }
    }
  }

  function loopSingleTrack(tracks, idx) {
    if (PL && PL.on && PL.mode === 'one' && PL.tracks[PL.i]?.id === tracks[idx]?.id) {
      return stopPlayer();
    }
    setPlaylist(tracks, idx, 'one', true);
  }

  /* ── Keyboard Shortcuts (Desktop) ── */
  document.addEventListener('keydown', e => {
    if (!PL || $('#player')?.hidden) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); PL.on ? stopPlayer() : runPlayer(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepTrack(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepTrack(1); }
    else if (e.key === '[') { setRate(S.rate - 0.05); }
    else if (e.key === ']') { setRate(S.rate + 0.05); }
  });

  /* ── Microphone Shadowing Comparison Recorder ── */
  const CAN_REC = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  const recBlobs = {};
  let activeRec = null;
  let recStream = null;
  const mineAudio = new Audio();

  async function toggleRecord(key, btn, msgEl, afterRefresh) {
    if (activeRec && activeRec.key === key) {
      activeRec.mr.stop();
      return;
    }
    if (activeRec) activeRec.mr.stop();
    stopPlayer();
    mineAudio.pause();

    try {
      if (!recStream || !recStream.active) {
        recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch (err) {
      msgEl.textContent = err.name === 'NotFoundError'
        ? '연결된 마이크가 없습니다.'
        : '브라우저 주소창에서 마이크 권한을 허용해 주세요 (HTTPS 환경 필요).';
      return;
    }

    const chunks = [];
    const mr = new MediaRecorder(recStream);
    mr.ondataavailable = ev => { if (ev.data.size > 0) chunks.push(ev.data); };
    mr.onstop = () => {
      activeRec = null;
      const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
      if (recBlobs[key]) URL.revokeObjectURL(recBlobs[key]);
      recBlobs[key] = URL.createObjectURL(blob);
      afterRefresh();
    };
    activeRec = { key, mr };
    mr.start();
    btn.classList.add('live');
    btn.textContent = '녹음 멈추기';
    msgEl.textContent = '녹음 중… 소리 내어 읽고 끝나면 버튼을 누르세요.';
  }

  const VERB_ROLE_RE = /동사|분사|원형|전철|명령형/;
  function renderSynInner(syn) {
    if (!syn || !syn.c || !syn.c.length) return '';
    const chunks = syn.c.map(ch => `
      <div class="syn-c">
        <span class="syn-r">${esc(ch[0])}</span>
        <button class="syn-de ${VERB_ROLE_RE.test(ch[0]) ? 'is-v' : ''}" data-synsay="${esc(ch[1])}" title="클릭해서 이 구문 듣기">${esc(ch[1])}</button>
        <span class="syn-ko">${esc(ch[2])}</span>
        ${ch[3] ? `<span class="syn-voc">${esc(ch[3])}</span>` : ''}
      </div>
    `).join('');
    const note = syn.n ? `<div class="syn-note"><b>구문 포인트</b> · ${esc(syn.n)}</div>` : '';
    return `<div class="syn-chunks">${chunks}</div>${note}`;
  }

  /* ── Visibility Toggle Helper ── */
  function applyHides() {
    const m = $('#main');
    if (!m) return;
    ['ph', 'ipa', 'ko', 'sl', 'st', 'vko', 'veko'].forEach(k => {
      const on = S.hide.includes(k);
      const cls = k === 'vko' ? 'mask-ko' : k === 'veko' ? 'mask-eko' : 'hide-' + k;
      m.classList.toggle(cls, on);
    });
    $$('.tg button[data-h]').forEach(b => {
      b.setAttribute('aria-pressed', String(!S.hide.includes(b.dataset.h)));
    });
  }

  function bindToggles(root = document) {
    $$('.tg button[data-h]', root).forEach(b => {
      b.onclick = () => {
        const k = b.dataset.h;
        if (S.hide.includes(k)) S.hide = S.hide.filter(x => x !== k);
        else S.hide.push(k);
        save();
        applyHides();
      };
    });
    applyHides();
  }

  /* ========================================================================
   * 1. HOME LIBRARY & DASHBOARD PAGE
   * ======================================================================== */
  function renderHome() {
    const CAT = window.CATALOG;
    if (!CAT) return;
    const todayCnt = S.log[String(todayDay())] || 0;
    const patDone = Object.values(S.pat).filter(v => v >= 1).length;
    const vocDone = Object.values(S.vchk).filter(v => v >= 1).length;
    const dueCnt = Object.values(S.srs).filter(v => v && v[1] <= todayDay()).length;

    const patRows = CAT.patterns.map(b => {
      const start = b.key === 'vol0' ? 1 : b.key === 'vol1' ? 11 : b.key === 'vol2' ? 31 : 51;
      let done = 0;
      for (let n = start; n < start + b.count; n++) {
        if ((S.pat[`P${String(n).padStart(2, '0')}`] || 0) >= 1) done++;
      }
      return `<li><a href="${b.href}">
        <span class="bno">${esc(b.vol_no)}</span>
        <div>
          <div class="btitle">${esc(b.title_ko)}</div>
          <div class="bsub">${esc(b.subtitle_de)}</div>
        </div>
        <div class="bmeta">${b.count}패턴 · MP3 ${b.mp3_count}곡<span class="bprog">${done}/${b.count} 완료</span></div>
      </a></li>`;
    }).join('');

    const vCls = k => k.includes('a1') ? 'v-a1' : k.includes('a2') ? 'v-a2' : k.includes('b1') ? 'v-b1' : k.includes('pflege') ? 'v-pf' : 'v-b2';
    const vocRows = CAT.vocabs.map(b => {
      const pref = b.key + ':';
      const done = Object.entries(S.vchk).filter(([k, v]) => k.startsWith(pref) && v >= 1).length;
      return `<li><a href="${b.href}">
        <span class="bno ${vCls(b.key)}">${esc(b.vol_no)}</span>
        <div>
          <div class="btitle">${esc(b.title_ko)}</div>
          <div class="bsub">${esc(b.subtitle_de)}</div>
        </div>
        <div class="bmeta">${fmtNum(b.count)}단어 · ${b.mp3_count ? `원어민 MP3 ${fmtNum(b.mp3_count)}곡` : `${b.themes}주제`}<span class="bprog">${fmtNum(done)}/${fmtNum(b.count)} 체크</span></div>
      </a></li>`;
    }).join('');

    $('#main').innerHTML = `
      <div class="stats-strip">
        <div class="s1"><b>${fmtNum(todayCnt)}</b><span>오늘 소리 낸 횟수</span></div>
        <div class="s2"><b>${patDone} / ${CAT.totals.patterns}</b><span>낭독 패턴 진행</span></div>
        <div class="s3"><b>${fmtNum(vocDone)} / ${fmtNum(CAT.totals.words)}</b><span>단어장 체크</span></div>
        <div class="s4"><b>${fmtNum(dueCnt)}</b><span>오늘 SRS 복습 카드</span></div>
      </div>

      <h2>첫걸음 문법 <small style="font-size:14px;color:var(--mu);font-weight:400">· 완전 초급 24과 · 음원 1,074개</small></h2>
      <p class="lead">알파벳 소리부터 기초 문법까지. 설명, 표, 낱말, 문장을 눌러 듣고 따라 말한 뒤 빈칸을 채웁니다.</p>
      <ul class="book-list"><li><a href="erste-grammatik.html">
        <span class="bno">첫</span>
        <div>
          <div class="btitle">독일어 첫 문법</div>
          <div class="bsub">Erste Grammatik · Laute &amp; 24 Lektionen</div>
        </div>
        <div class="bmeta">소리 4과 · 문법 24과 · 음원 1,074개</div>
      </a></li></ul>

      <h2>낭독 패턴 시리즈 <small style="font-size:14px;color:var(--mu);font-weight:400">· 4권 70패턴 · 원어민 MP3 ${fmtNum(CAT.patterns.reduce((s, b) => s + (b.mp3_count || 0), 0))}곡</small></h2>
      <p class="lead">번호 버튼을 누르면 그 문장만 원하는 속도(0.50~1.50배)와 간격으로 무한 반복합니다. 입에 붙을 때까지 듣고 따라 읽으세요.</p>
      <div class="btns"><a class="btn go" href="roadmap.html">70패턴 전체 로드맵 · 체크표 보기</a><a class="btn" href="vol0-starter.html">0권 발음 · 첫 10패턴 시작</a></div>
      <ul class="book-list">${patRows}</ul>

      <h2>괴테 에디토리얼 단어장 시리즈 <small style="font-size:14px;color:var(--mu);font-weight:400">· 7권 5,836단어 · SRS 카드 덱 내장</small></h2>
      <p class="lead">괴테 인스티투트 공식 어휘(A1·A2·B1·B2) + Sicher! B2 + 독일 간호 실무 B2. 모든 권에 성별 3색 코딩, 뜻 가림막, 연속 섀도잉 듣기, 플래시카드 덱, Anki 내보내기가 내장되어 있습니다.</p>
      <ul class="book-list">${vocRows}</ul>

      <details class="sec" style="margin-top:26px">
        <summary><span>다른 기기로 진도 옮기기 (PC ↔ 스마트폰)</span><em>백업 · 복원</em></summary>
        <div class="in">
          <p class="lead" style="padding-top:0">학습 진도는 이 브라우저에 자동 저장됩니다. 아래 텍스트를 복사해 다른 기기에 붙여 넣고 '불러오기'를 누르면 진도가 그대로 이어집니다.</p>
          <textarea class="bk" id="bk-txt" aria-label="진도 백업 데이터">${esc(JSON.stringify(S))}</textarea>
          <div class="btns">
            <button class="btn" id="bk-copy">복사하기</button>
            <button class="btn go" id="bk-load">불러오기</button>
            <span id="bk-msg" style="font-size:13.5px;color:var(--mu)"></span>
          </div>
        </div>
      </details>
    `;

    $('#bk-copy').onclick = async () => {
      try { await navigator.clipboard.writeText($('#bk-txt').value); $('#bk-msg').textContent = '복사되었습니다.'; }
      catch { $('#bk-txt').select(); document.execCommand('copy'); $('#bk-msg').textContent = '복사되었습니다.'; }
    };
    $('#bk-load').onclick = () => {
      try {
        const parsed = JSON.parse($('#bk-txt').value);
        if (!parsed || typeof parsed !== 'object') throw new Error();
        S = { ...DEF_STATE, ...parsed };
        save();
        applyTheme();
        renderHome();
        $('#bk-msg').textContent = '진도를 불러왔습니다.';
      } catch {
        $('#bk-msg').textContent = '올바른 백업 형식이 아닙니다.';
      }
    };
  }

  /* ========================================================================
   * 2. ROADMAP PAGE
   * ======================================================================== */
  function renderRoadmap() {
    const D = window.BOOK_DATA;
    const groups = [
      { key: 'vol0', title: '제0권 · 발음 입문 & 첫 10패턴 (P01–P10)' },
      { key: 'vol1', title: '제1권 (A1) · 기초 생존 & 병동 규칙 20패턴 (P11–P30)' },
      { key: 'vol2', title: '제2권 (A2) · 문장 연결 & 공손 실무 20패턴 (P31–P50)' },
      { key: 'vol3', title: '제3권 (B1) · 시험 · 면접 · 실전 20패턴 (P51–P70)' },
    ];
    const doneTotal = D.items.filter(it => (S.pat[it.id] || 0) >= 1).length;

    const sections = groups.map(g => {
      const items = D.items.filter(it => it.vol === g.key);
      const done = items.filter(it => (S.pat[it.id] || 0) >= 1).length;
      const rows = items.map(it => {
        const r = S.pat[it.id] || 0;
        return `<li>
          <button class="rm-ck" data-pid="${it.id}" aria-pressed="${r >= 1}" aria-label="${it.id} 완료 표시">${r >= 1 ? '✓' : ''}</button>
          <span class="rm-pid">${it.id}</span>
          <div><div class="rm-f">${esc(it.formula)}</div><span class="rm-ko">${esc(it.title_ko)}${r > 0 ? ` · ${r}회독` : ''}</span></div>
          <a class="btn sm" href="${it.href}">열기</a>
        </li>`;
      }).join('');
      return `<div class="ch-banner"><h2>${esc(g.title)}</h2><span>${done} / ${items.length}</span></div><ul class="rm-list">${rows}</ul>`;
    }).join('');

    $('#main').innerHTML = `
      <p class="lead">전체 70개 핵심 문형 중 <b>${doneTotal}개</b> 완료. 각 패턴을 누르면 해당 권의 음성 낭독 페이지로 바로 이동합니다.</p>
      <div class="pat-hint">${D.tips.map(t => `<p style="padding:3px 0">· ${esc(t)}</p>`).join('')}</div>
      ${sections}
    `;

    $$('.rm-ck').forEach(b => {
      b.onclick = () => {
        const pid = b.dataset.pid;
        S.pat[pid] = (S.pat[pid] || 0) >= 1 ? 0 : 1;
        save();
        renderRoadmap();
      };
    });
  }

  /* ========================================================================
   * 3. PATTERN TEXTBOOK PAGE (Vol 0 ~ Vol 3, 486 Trimmed Studio MP3s!)
   * ======================================================================== */
  function renderPatternBook() {
    const D = window.BOOK_DATA;
    const allBookTracks = [];
    const patTrackStart = {};
    const patTracksMap = {};

    // Build unified track registry for this volume
    D.patterns.forEach(p => {
      const list = [];
      patTrackStart[p.id] = allBookTracks.length;
      p.drills.forEach(d => {
        const tr = { id: d.id, label: `${p.id} · ${d.n}번`, text: d.spoken, mp3: d.mp3, rowId: `row-${d.id}` };
        list.push(tr);
        allBookTracks.push(tr);
      });
      if (p.reading_de_html) {
        const rtr = {
          id: `${p.id}-R`,
          label: `${p.id} · 미니 독해`,
          text: p.reading_sents.map(s => s.spoken).join(' '),
          mp3: p.reading_mp3,
          rowId: `read-${p.id}`,
        };
        list.push(rtr);
        allBookTracks.push(rtr);
      }
      patTracksMap[p.id] = list;
    });

    // Jump navigation bar
    let jumpHtml = '';
    if (D.pronunciation) {
      jumpHtml += `<a href="#sec-sound">발음 한눈에</a><a href="#sec-gender">명사의 성</a>`;
    }
    jumpHtml += D.patterns.map(p => `<a href="#${p.id}">${p.id}</a>`).join('');
    if (D.grad_questions?.length) jumpHtml += `<a href="#sec-grad">졸업 테스트</a>`;

    // Global display toggles
    const hasPatSyn = D.patterns.some(p => p.drills.some(d => d.syn && d.syn.c && d.syn.c.length));
    let patSynAllOpen = false;
    const toggleHtml = `
      <div class="tg">
        <button data-h="ko">한국어 해석</button>
        ${D.has_phonetics ? '<button data-h="ipa">IPA 발음기호</button><button data-h="ph">한글 발음</button>' : ''}
        <button data-h="sl">끊어읽기 /</button>
        <button data-h="st">강세 굵게</button>
        ${hasPatSyn ? '<button id="p-syn-all" aria-pressed="false">구문 모두 펼치기</button>' : ''}
      </div>
    `;

    // Vol 0 Pronunciation & Gender Reference Blocks
    let refHtml = '';
    if (D.pronunciation) {
      const pronItems = D.pronunciation.map(r => `
        <li>
          <div><div class="pron-g">${esc(r.g)}</div>${r.ipa ? `<div class="pron-ipa-tag">${esc(r.ipa)}</div>` : ''}<div class="pron-ko">${esc(r.ko)}</div></div>
          <div>
            <p class="pron-tip">${esc(r.tip)}</p>
            <div class="pron-exs">${r.ex.map(e => { const pm = D.pron_mp3?.[e[0]] || ''; return `
              <span>
                <button class="say-chip" data-say="${esc(e[0])}" data-mp3="${esc(pm)}">${genderArticleWord(e[0])}${pm ? '<i class="mp3-dot" title="ElevenLabs v4 MP3"></i>' : ''}</button>
                ${e[3] ? `<span class="pron-ipa">${esc(e[3])}</span>` : ''}
                <span class="pron-ph">${esc(e[1])}</span>
                <span class="pron-m">${esc(e[2])}</span>
              </span>
            `; }).join('')}</div>
          </div>
        </li>
      `).join('');

      const timeItems = D.times.map(t => { const pm = D.pron_mp3?.[t[0]] || ''; return `
        <div>
          <button class="say-chip" data-say="${esc(t[0])}" data-mp3="${esc(pm)}">${genderArticleWord(t[0])}${pm ? '<i class="mp3-dot" title="ElevenLabs v4 MP3"></i>' : ''}</button><br>
          ${t[3] ? `<span class="pron-ipa">${esc(t[3])}</span><br>` : ''}<span class="pron-ph">${esc(t[1])}</span> <span class="pron-m">${esc(t[2])}</span>
        </div>
      `; }).join('');

      const genSec = (cls, title, arr) => `
        <div class="gen-sec ${cls}">
          <h3>${title}</h3>
          ${arr.map(g => `<div class="gen-row">
            <div class="gr-top"><span>${esc(g.rule)}</span><span class="gr-prob">${esc(g.prob)}</span></div>
            <div class="gr-ex">${g.ex.split(', ').map(w => `<button class="say-chip" data-say="${esc(w)}">${genderArticleWord(w)}</button>`).join(', ')}</div>
            ${g.exc ? `<div class="gr-exc">${esc(g.exc)}</div>` : ''}
          </div>`).join('')}
        </div>
      `;

      refHtml = `
        <section id="sec-sound">
          <h2>발음 한눈에 보기</h2>
          <p class="lead">독일어는 철자 그대로 읽는 정직한 언어입니다. 낱말을 누르면 바로 소리가 납니다.</p>
          <div class="ipa-bar">
            <span><code>ˈ</code> 뒤 음절 강세</span>
            <span><code>ː</code> 모음 길게</span>
            <span><code>[ç]</code> 입천장 ch (ich)</span>
            <span><code>[x]</code> 목 안쪽 ch (Nacht)</span>
            <span><code>[ʃ]</code> sch·sp·st</span>
            <span><code>[ə]</code> 끝 -e</span>
            <span><code>[ɐ]</code> 끝 -er</span>
            <span><code>[øː/œ]</code> ö</span>
            <span><code>[yː/ʏ]</code> ü</span>
          </div>
          <ul class="pron-grid">${pronItems}</ul>
          <h3>하루의 시간</h3>
          <div class="time-grid">${timeItems}</div>
        </section>
        <section id="sec-gender">
          <details class="sec">
            <summary><span>명사의 성(der · die · das) & 격 · 복수형 한눈에 보기</span><em>펼쳐서 보기</em></summary>
            <div class="in">
              <p class="lead" style="padding-top:0">성은 관사와 함께 소리 내어 익히는 것이 원칙이며, 아래 끝모양 신호를 알면 처음 보는 명사도 빠르게 짐작할 수 있습니다.</p>
              ${genSec('gm', '남성 der (파랑 실선)', D.gender_guide.der)}
              ${genSec('gf', '여성 die (빨강 겹줄)', D.gender_guide.die)}
              ${genSec('gn', '중성 das (초록 점선)', D.gender_guide.das)}
              <h3>격 변화표 (1격~4격)</h3>
              <div class="scroll-x"><table class="ref-tbl">
                <thead><tr>${D.cases[0].map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
                <tbody>${D.cases.slice(1).map(row => `<tr>${row.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
              </table></div>
              <h3>복수 어미 5가지</h3>
              <div class="scroll-x"><table class="ref-tbl">
                <tbody>${D.plurals.map(row => `<tr><td style="width:120px;font-weight:600">${esc(row[0])}</td><td>${esc(row[1])}</td></tr>`).join('')}</tbody>
              </table></div>
            </div>
          </details>
        </section>
      `;
    }

    // Pattern Chapters & Entries
    let lastCh = -1;
    const patsHtml = D.patterns.map(p => {
      let chHdr = '';
      if (p.chapter_no !== lastCh) {
        lastCh = p.chapter_no;
        const ch = D.chapters.find(c => c.no === p.chapter_no);
        const rng = ch && ch.patterns.length ? `P${String(ch.patterns[0]).padStart(2, '0')}–P${String(ch.patterns[ch.patterns.length - 1]).padStart(2, '0')}` : '';
        chHdr = `<div class="ch-banner"><h2>${esc(p.chapter_title)}</h2><span>${rng}</span></div>`;
      }

      const curRound = S.pat[p.id] || 0;
      const roundBtns = [1, 2, 3, 4, 5].map(r =>
        `<button data-pat="${p.id}" data-r="${r}" aria-pressed="${curRound >= r}" aria-label="${p.id} ${r}회독">${r}</button>`
      ).join('');

      const drillRows = p.drills.map((d, idx) => `
        <div class="drill-row" id="row-${d.id}">
          <button class="num" data-pat-loop="${p.id}" data-idx="${idx}" aria-pressed="false" aria-label="${d.n}번 문장 반복">${d.n}</button>
          <div>
            <div class="drill-top">
              <div class="drill-de" data-say="${esc(d.spoken)}" data-mp3="${esc(d.mp3)}">${d.de_html}${d.mp3 ? '<i class="mp3-dot" title="원어민 MP3"></i>' : ''}</div>
              ${d.syn ? `<button class="v-syn-btn" data-psyn="${d.id}" aria-expanded="false" aria-controls="psyn-${d.id}">구문</button>` : ''}
            </div>
            <div class="drill-sub">
              ${d.ko ? `<span class="drill-ko">${esc(d.ko)}</span>` : ''}
              ${d.ph ? `<span class="drill-ph">[${esc(d.ph)}]</span>` : ''}
            </div>
          </div>
          ${d.syn ? `<div class="v-syn" id="psyn-${d.id}" hidden>${renderSynInner(d.syn)}</div>` : ''}
        </div>
      `).join('');

      const qaHtml = p.qas.length ? `
        <div class="sec-lbl"><span>2) 1인 2역 Q&amp;A 낭독</span><button class="btn sm" data-qa-all="${p.id}">대화 연속 듣기</button></div>
        <div class="qa-box">${p.qas.map((q, qi) => `
          <div class="qa-row" id="qa-${p.id}-${qi}">
            <button class="num" data-qa-loop="${p.id}" data-qi="${qi}" aria-pressed="false" aria-label="대화 ${qi + 1}번 반복">${q.spk}</button>
            <div>
              <div class="qa-de" data-say="${esc(q.spoken)}" data-mp3="${esc(q.mp3 || '')}"><span class="qa-spk ${q.spk === 'B' ? 'b' : ''}">${q.spk}</span>${q.de_html}${q.mp3 ? '<i class="mp3-dot" title="ElevenLabs v4 MP3"></i>' : ''}</div>
              ${q.ko ? `<span class="qa-ko">${esc(q.ko)}${q.ph ? `<span class="qa-ph">[${esc(q.ph)}]</span>` : ''}</span>` : ''}
            </div>
          </div>
        `).join('')}</div>
      ` : '';

      const readHtml = p.reading_de_html ? `
        <div class="sec-lbl"><span>3) ${esc(p.reading_title)}</span><span>문장을 누르면 그 문장만 반복합니다</span></div>
        <div class="reading-box" id="read-${p.id}">
          <div class="btns" style="padding-top:0">
            <button class="btn go sm" data-read-full="${p.id}">지문 전체 듣기${p.reading_mp3 ? ' (MP3)' : ''}</button>
            <button class="btn sm" data-read-echo="${p.id}">문장별 따라 읽기</button>
          </div>
          <div class="reading-flow">${p.reading_sents.map((rs, si) =>
            `<span class="rsent" id="rs-${p.id}-${si}" data-rs-pat="${p.id}" data-rs-i="${si}">${rs.de_html}</span>`
          ).join(' ')}</div>
          ${p.reading_ko ? `<div class="read-ko">${esc(p.reading_ko)}</div>` : ''}
          ${CAN_REC ? `<div class="rec-row" data-rec-box="${p.id}">
            <button class="btn sm" data-rec-btn="${p.id}">내 목소리 녹음</button>
            <span class="rec-msg" data-rec-msg="${p.id}">녹음 후 원어민 소리와 바로 비교할 수 있습니다.</span>
          </div>` : ''}
        </div>
      ` : '';

      return `${chHdr}<article class="pat-block" id="${p.id}">
        <div class="pat-head">
          <div class="pat-title-wrap">
            <div><span class="pat-id">${p.id}</span><span class="pat-formula">${esc(p.formula)}</span></div>
            <div class="pat-ko">${esc(p.title_ko)}</div>
          </div>
          <div class="rounds" aria-label="5회독 체크"><span>회독</span>${roundBtns}</div>
        </div>
        ${p.hint_html ? `<div class="pat-hint">${p.hint_html}</div>` : ''}
        <div class="btns" style="padding:4px 0 6px">
          <button class="btn go sm" data-pat-all="${p.id}">이 패턴 전체 따라 읽기</button>
          <span style="font-size:13px;color:var(--mu)">번호(1~6)를 누르면 그 문장만 반복 · 다시 누르면 멈춤</span>
        </div>
        <div>${drillRows}</div>
        ${qaHtml}
        ${readHtml}
      </article>`;
    }).join('');

    // Graduation Test Section
    const gradHtml = D.grad_questions?.length ? `
      <section id="sec-grad" style="padding-top:20px">
        <h2>완주 졸업 즉답 테스트</h2>
        <p class="lead">정답을 열지 말고 아래 10문항을 3초 안에 독일어로 소리 내어 답해 보세요.</p>
        <ol style="padding-left:20px;line-height:1.9">${D.grad_questions.map(q => `<li>${esc(q)}</li>`).join('')}</ol>
        <details class="sec">
          <summary><span>모범 답안 보기 (클릭해서 듣기 가능)</span><em>10문항 정답</em></summary>
          <div class="in">
            <ol style="padding-left:20px;line-height:1.9">${D.grad_answers.map(a =>
              `<li><button class="say-chip" data-say="${esc(a)}" style="text-align:left">${esc(a)}</button></li>`
            ).join('')}</ol>
          </div>
        </details>
      </section>
    ` : '';

    $('#main').innerHTML = `
      <div class="jump-bar">${jumpHtml}</div>
      ${toggleHtml}
      <div class="btns" style="padding-top:0">
        <button class="btn go" id="book-play-all">이 권 전체 연속 섀도잉 (${allBookTracks.length}트랙)</button>
      </div>
      ${refHtml}
      ${patsHtml}
      ${gradHtml}
    `;

    bindToggles();

    // Initialize bottom player ready with first pattern so speed/repeat/gap controls are immediately visible!
    setPlaylist(allBookTracks, 0, 'all', false);

    $('#book-play-all').onclick = () => setPlaylist(allBookTracks, 0, 'all', true);

    // 5-round checkboxes
    $$('.rounds button').forEach(b => {
      b.onclick = () => {
        const pid = b.dataset.pat, r = +b.dataset.r;
        S.pat[pid] = (S.pat[pid] || 0) === r ? r - 1 : r;
        save();
        $$(`.rounds button[data-pat="${pid}"]`).forEach(x => {
          x.setAttribute('aria-pressed', String((S.pat[pid] || 0) >= +x.dataset.r));
        });
      };
    });

    // Click any drill/QA/pronunciation text for 1-shot listen
    $$('[data-say]').forEach(el => {
      el.onclick = () => speakNow(el.dataset.say, el.dataset.mp3 || '');
    });
    $$('[data-psyn]').forEach(b => {
      b.onclick = () => {
        const panel = $(`#psyn-${b.dataset.psyn}`);
        if (!panel) return;
        const open = panel.hidden;
        panel.hidden = !open;
        b.setAttribute('aria-expanded', String(open));
      };
    });
    $$('[data-synsay]').forEach(b => {
      b.onclick = () => speakNow(b.dataset.synsay);
    });
    if ($('#p-syn-all')) {
      $('#p-syn-all').onclick = () => {
        patSynAllOpen = !patSynAllOpen;
        $('#p-syn-all').setAttribute('aria-pressed', String(patSynAllOpen));
        $('#p-syn-all').textContent = patSynAllOpen ? '구문 모두 접기' : '구문 모두 펼치기';
        $$('[data-psyn]').forEach(b => {
          const panel = $(`#psyn-${b.dataset.psyn}`);
          b.setAttribute('aria-expanded', String(patSynAllOpen));
          if (panel) panel.hidden = !patSynAllOpen;
        });
      };
    }

    // Click numbered drill button -> loop THAT exact sentence!
    $$('[data-pat-loop]').forEach(b => {
      b.onclick = () => {
        const pid = b.dataset.patLoop;
        const idx = +b.dataset.idx;
        loopSingleTrack(patTracksMap[pid], idx);
      };
    });

    // Pattern-wide sequential shadowing
    $$('[data-pat-all]').forEach(b => {
      b.onclick = () => setPlaylist(patTracksMap[b.dataset.patAll], 0, 'all', true);
    });

    // Q&A single loop & full dialogue play
    const qaTracksFor = pid => {
      const p = D.patterns.find(x => x.id === pid);
      return p.qas.map((q, qi) => ({
        id: `qa-${pid}-${qi}`,
        label: `${pid} Q&A · ${q.spk}`,
        text: q.spoken,
        mp3: q.mp3 || '',
        rowId: `qa-${pid}-${qi}`,
      }));
    };
    $$('[data-qa-loop]').forEach(b => {
      b.onclick = () => loopSingleTrack(qaTracksFor(b.dataset.qaLoop), +b.dataset.qi);
    });
    $$('[data-qa-all]').forEach(b => {
      b.onclick = () => setPlaylist(qaTracksFor(b.dataset.qaAll), 0, 'all', true);
    });

    // Mini-Reading: full MP3, sentence-by-sentence echo, or tap individual sentence to loop!
    const rsTracksFor = pid => {
      const p = D.patterns.find(x => x.id === pid);
      return p.reading_sents.map((s, si) => ({
        id: `rs-${pid}-${si}`,
        label: `${pid} 독해 · ${si + 1}/${p.reading_sents.length}`,
        text: s.spoken,
        mp3: '',
        rowId: `rs-${pid}-${si}`,
      }));
    };
    $$('[data-read-full]').forEach(b => {
      b.onclick = () => {
        const pid = b.dataset.readFull;
        const list = patTracksMap[pid];
        loopSingleTrack(list, list.length - 1);
      };
    });
    $$('[data-read-echo]').forEach(b => {
      b.onclick = () => setPlaylist(rsTracksFor(b.dataset.readEcho), 0, 'all', true);
    });
    $$('[data-rs-pat]').forEach(sp => {
      sp.onclick = () => loopSingleTrack(rsTracksFor(sp.dataset.rsPat), +sp.dataset.rsI);
    });

    // Mic comparison recorder inside Mini-Reading
    function refreshRecBox(pid) {
      const box = $(`[data-rec-box="${pid}"]`);
      if (!box) return;
      const p = D.patterns.find(x => x.id === pid);
      const url = recBlobs[pid];
      box.innerHTML = `
        <button class="btn sm" data-rec-btn="${pid}">${url ? '다시 녹음' : '내 목소리 녹음'}</button>
        ${url ? `<button class="btn sm" data-mine-play="${pid}">내 소리</button>
                 <button class="btn sm go" data-ab-play="${pid}">원어민 → 내 소리 이어 듣기</button>` : ''}
        <span class="rec-msg" data-rec-msg="${pid}">${url ? '녹음 완료! 바로 비교해 보세요.' : '녹음 후 원어민 소리와 바로 비교할 수 있습니다.'}</span>
      `;
      const rBtn = $(`[data-rec-btn="${pid}"]`, box);
      const rMsg = $(`[data-rec-msg="${pid}"]`, box);
      rBtn.onclick = () => toggleRecord(pid, rBtn, rMsg, () => refreshRecBox(pid));
      const mBtn = $(`[data-mine-play="${pid}"]`, box);
      if (mBtn) mBtn.onclick = () => { stopPlayer(); mineAudio.src = url; mineAudio.play(); };
      const abBtn = $(`[data-ab-play="${pid}"]`, box);
      if (abBtn) abBtn.onclick = async () => {
        stopPlayer();
        const rText = p.reading_sents.map(s => s.spoken).join(' ');
        await speakNow(rText, p.reading_mp3 || '');
        mineAudio.src = url;
        mineAudio.play();
      };
    }
    if (CAN_REC) D.patterns.forEach(p => { if (p.reading_de_html) refreshRecBox(p.id); });
  }

  /* ========================================================================
   * 4. VOCABULARY BOOK PAGE (List + Cover Recall + Shadowing + SRS Deck + Anki)
   * ======================================================================== */
  const SRS_DAYS = [0, 1, 2, 4, 8, 16, 35];

  function renderVocabBook() {
    const D = window.BOOK_DATA;
    const state = {
      view: 'list',    // 'list' | 'deck'
      theme: 'all',    // 'all' | 'az' | 0..9
      filter: 'all',   // 'all' | 'm' | 'f' | 'n' | 'pl' | 'v' | 'un'
      q: '',
      page: 0,
      perPage: 80,
      deckDir: 'dk',   // 'dk' | 'kd'
      deckDueOnly: false,
      deckQueue: [],
      deckIdx: 0,
      deckShown: false,
      deckSynOpen: false,
      allSynOpen: false,
    };
    const hasSyn = D.entries.some(e => e.syn && e.syn.c && e.syn.c.length);

    function getFiltered() {
      let arr = D.entries;
      if (typeof state.theme === 'number') {
        arr = arr.filter(e => e.t === state.theme);
      }
      if (state.filter === 'm') arr = arr.filter(e => e.g === 'm' || e.g === 'mf');
      else if (state.filter === 'f') arr = arr.filter(e => e.g === 'f');
      else if (state.filter === 'n') arr = arr.filter(e => e.g === 'n');
      else if (state.filter === 'pl') arr = arr.filter(e => e.g === 'pl');
      else if (state.filter === 'v') arr = arr.filter(e => e.pos === 'Verb');
      else if (state.filter === 'un') arr = arr.filter(e => (S.vchk[e.id] || 0) < 3);

      const q = state.q.trim().toLowerCase();
      if (q) {
        arr = arr.filter(e =>
          e.hw.toLowerCase().includes(q) ||
          e.ko.toLowerCase().includes(q) ||
          e.ex.toLowerCase().includes(q) ||
          e.eko.toLowerCase().includes(q)
        );
      }
      if (state.theme === 'az') {
        arr = [...arr].sort((a, b) => a.sk.localeCompare(b.sk));
      }
      return arr;
    }

    function exportAnkiTSV(arr) {
      const lines = arr.map(e => {
        const gLabel = e.g === 'm' ? 'der (남성)' : e.g === 'f' ? 'die (여성)' : e.g === 'n' ? 'das (중성)' : e.g === 'pl' ? 'Pl. (복수)' : e.pos;
        const front = `${e.hw}<br><small>${e.ex}</small>`;
        const back = `<b>${e.ko}</b><br><small>${e.eko}</small><br><i>${gLabel} · ${D.themes[e.t]?.full || ''}</i>`;
        const tag = `${D.vol_tag.replace(/\s+/g, '_')}`;
        return [front, back, tag].map(x => String(x).replace(/\t/g, ' ').replace(/\r?\n/g, ' ')).join('\t');
      });
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/tab-separated-values;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${D.key}_${arr.length}words_Anki.tsv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    }

    function buildShell() {
      const themeTabs = `
        <button data-th="all" aria-pressed="${state.theme === 'all'}">전체 (${fmtNum(D.entries.length)})</button>
        ${D.themes.map(t => `<button data-th="${t.idx}" aria-pressed="${state.theme === t.idx}">${t.no} ${esc(t.ko.split('·')[0].trim())} (${t.count})</button>`).join('')}
        <button data-th="az" aria-pressed="${state.theme === 'az'}">A–Z 사전순</button>
      `;

      $('#main').innerHTML = `
        <div class="btns" style="padding-bottom:4px">
          <button class="btn ${state.view === 'list' ? 'go' : ''}" id="vm-list">단어장 목록 · 섀도잉</button>
          <button class="btn ${state.view === 'deck' ? 'go' : ''}" id="vm-deck">SRS 플래시카드 덱</button>
          <button class="btn sm" id="vm-anki">Anki 덱 (.tsv) 내보내기</button>
        </div>
        <div class="jump-bar" id="v-themes">${themeTabs}</div>
        <div class="v-toolbar">
          <div class="v-search-row">
            <input type="search" id="v-q" placeholder="독일어 표제어 · 한국어 뜻 · 예문 검색…" value="${esc(state.q)}">
            <select id="v-flt" aria-label="성별 및 품사 필터">
              <option value="all">전체 품사·성별</option>
              <option value="m">der 남성 명사</option>
              <option value="f">die 여성 명사</option>
              <option value="n">das 중성 명사</option>
              <option value="pl">Pl. 복수 명사</option>
              <option value="v">Verb 동사</option>
              <option value="un">3회독 미완료만</option>
            </select>
          </div>
          ${state.view === 'list' ? `
          <div class="tg" style="padding:0">
            <button data-h="vko">뜻 보이기 (끄면 가림막)</button>
            <button data-h="veko">예문 해석</button>
            ${hasSyn ? `<button id="v-syn-all" aria-pressed="${state.allSynOpen}">구문 모두 펼치기</button>` : ''}
            <button class="btn go sm" id="v-play-cur" style="margin-left:auto">현재 화면 연속 따라 읽기</button>
          </div>` : ''}
        </div>
        <div id="v-body"></div>
      `;

      $('#v-flt').value = state.filter;
      $('#vm-list').onclick = () => { state.view = 'list'; buildShell(); };
      $('#vm-deck').onclick = () => { state.view = 'deck'; initDeck(); buildShell(); };
      $('#vm-anki').onclick = () => exportAnkiTSV(getFiltered());
      $$('#v-themes button').forEach(b => {
        b.onclick = () => {
          const v = b.dataset.th;
          state.theme = v === 'all' || v === 'az' ? v : +v;
          state.page = 0;
          if (state.view === 'deck') initDeck();
          buildShell();
        };
      });
      $('#v-q').oninput = e => { state.q = e.target.value; state.page = 0; renderBody(); };
      $('#v-flt').onchange = e => { state.filter = e.target.value; state.page = 0; if (state.view === 'deck') initDeck(); renderBody(); };
      if ($('#v-syn-all')) {
        $('#v-syn-all').onclick = () => {
          state.allSynOpen = !state.allSynOpen;
          $('#v-syn-all').setAttribute('aria-pressed', String(state.allSynOpen));
          $('#v-syn-all').textContent = state.allSynOpen ? '구문 모두 접기' : '구문 모두 펼치기';
          $$('.v-syn-btn', $('#v-body')).forEach(b => {
            const panel = $(`#vsyn-${b.dataset.synidx}`);
            b.setAttribute('aria-expanded', String(state.allSynOpen));
            if (panel) panel.hidden = !state.allSynOpen;
          });
        };
      }

      bindToggles();
      renderBody();
    }

    function initDeck() {
      const base = getFiltered();
      const t = todayDay();
      let pool = state.deckDueOnly
        ? base.filter(e => { const s = S.srs[e.id]; return !s || s[1] <= t; })
        : [...base];
      // Shuffle lightly while prioritizing due cards first
      const due = pool.filter(e => S.srs[e.id] && S.srs[e.id][1] <= t);
      const fresh = pool.filter(e => !S.srs[e.id]);
      const later = pool.filter(e => S.srs[e.id] && S.srs[e.id][1] > t);
      const shuf = a => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
      state.deckQueue = [...shuf(due), ...shuf(fresh), ...shuf(later)];
      state.deckIdx = 0;
      state.deckShown = false;
    }

    function renderBody() {
      const arr = getFiltered();
      if (state.view === 'deck') return renderDeck(arr);

      const totalPages = Math.max(1, Math.ceil(arr.length / state.perPage));
      if (state.page >= totalPages) state.page = totalPages - 1;
      const slice = arr.slice(state.page * state.perPage, (state.page + 1) * state.perPage);
      const checkedCount = arr.filter(e => (S.vchk[e.id] || 0) >= 1).length;

      const tracks = slice.map((e, idx) => ({
        id: `${e.id}:both`,
        label: `#${e.seq} 세트`,
        text: e.shw,
        text2: e.ex || '',
        mp3: e.hm || '',
        mp3_2: e.em || '',
        rowId: `vrow-${idx}`,
      }));
      const wordTracks = slice.map((e, idx) => ({
        id: `${e.id}:hw`,
        label: `#${e.seq} 단어`,
        text: e.shw,
        text2: '',
        mp3: e.hm || '',
        rowId: `vrow-${idx}`,
        lineId: `vhw-${idx}`,
      }));
      const exTracks = slice.map((e, idx) => ({
        id: `${e.id}:ex`,
        label: `#${e.seq} 예문`,
        text: e.ex || e.shw,
        text2: '',
        mp3: e.em || e.hm || '',
        rowId: `vrow-${idx}`,
        lineId: `vex-${idx}`,
      }));

      let lastT = -1;
      const rowsHtml = slice.map((e, idx) => {
        let hdr = '';
        if (state.theme === 'all' && e.t !== lastT) {
          lastT = e.t;
          const th = D.themes[e.t];
          if (th) hdr = `<div class="v-theme-hdr"><span class="vt-de">${esc(th.full)}</span><span class="vt-ko">${esc(th.ko)} (${th.count})</span></div>`;
        }
        const barCls = e.g === 'm' || e.g === 'mf' ? 'bar-m' : e.g === 'f' ? 'bar-f' : e.g === 'n' ? 'bar-n' : e.g === 'pl' ? 'bar-pl' : e.pos === 'Verb' ? 'bar-v' : '';
        const c = S.vchk[e.id] || 0;
        const seqStr = e.seq >= 1000 ? String(e.seq).padStart(4, '0') : String(e.seq).padStart(3, '0');
        return `${hdr}<div class="v-row ${barCls}" id="vrow-${idx}">
          <button class="num" data-vloop="${idx}" aria-pressed="false" aria-label="${esc(e.shw)} 단어와 예문 함께 반복">${idx + 1}</button>
          <div class="v-left">
            <div class="v-line" id="vhw-${idx}">
              <button class="v-rep" data-hwloop="${idx}" aria-pressed="false" aria-label="${esc(e.shw)} 단어만 반복">단어</button>
              <div class="v-head" data-hwloop="${idx}"><span class="v-seq">${seqStr}</span>${genderSpan(e.art, e.core, e.g)}${e.tail ? `<span class="v-tail">${esc(e.tail)}</span>` : ''}${e.hm ? '<i class="mp3-dot" title="ElevenLabs v4 MP3"></i>' : ''}</div>
            </div>
            ${e.ex ? `<div class="v-line" id="vex-${idx}">
              <button class="v-rep" data-exloop="${idx}" aria-pressed="false" aria-label="예문만 반복">예문</button>
              <div class="v-ex-de" data-exloop="${idx}">${esc(e.ex)}${e.em ? '<i class="mp3-dot" title="ElevenLabs v4 MP3"></i>' : ''}</div>
              ${e.syn ? `<button class="v-syn-btn" data-synidx="${idx}" aria-expanded="${state.allSynOpen}" aria-controls="vsyn-${idx}">구문</button>` : ''}
            </div>` : ''}
          </div>
          <div class="v-right">
            <div class="v-rtop">
              <div class="v-ko" data-peek="${idx}">${esc(e.ko)}</div>
              <div class="v-chks">${[1, 2, 3].map(r => `<button class="v-chk" data-vid="${e.id}" data-r="${r}" aria-pressed="${c >= r}" aria-label="${r}회독">✓</button>`).join('')}</div>
            </div>
            ${e.eko ? `<div class="v-ex-ko">${esc(e.eko)}</div>` : ''}
          </div>
          ${e.syn ? `<div class="v-syn" id="vsyn-${idx}"${state.allSynOpen ? '' : ' hidden'}>${renderSynInner(e.syn)}</div>` : ''}
        </div>`;
      }).join('');

      const pagerHtml = totalPages > 1 ? `
        <div class="pager">
          <button class="btn sm" id="pg-prev" ${state.page === 0 ? 'disabled' : ''}>이전</button>
          <span style="font-size:14px;color:var(--mu)">${state.page + 1} / ${totalPages} 페이지 (${fmtNum(arr.length)}단어)</span>
          <button class="btn sm" id="pg-next" ${state.page >= totalPages - 1 ? 'disabled' : ''}>다음</button>
        </div>
      ` : '';

      $('#v-body').innerHTML = `
        <div class="v-count-bar">
          <span>표시 중 <b>${fmtNum(arr.length)}</b>단어 · 체크 완료 <b>${fmtNum(checkedCount)}</b></span>
          <span><b>단어</b>·<b>예문</b> 클릭=각각 따로 반복 · <b>번호</b>=세트 반복 (다시 누르면 정지)</span>
        </div>
        ${rowsHtml || '<p class="lead">조건에 맞는 단어가 없습니다.</p>'}
        ${pagerHtml}
      `;

      // Bind audio player to current slice (without auto-playing until clicked)
      setPlaylist(tracks, 0, 'all', false);
      const playCurBtn = $('#v-play-cur');
      if (playCurBtn) playCurBtn.onclick = () => setPlaylist(tracks, 0, 'all', true);

      $$('[data-vloop]', $('#v-body')).forEach(b => {
        b.onclick = () => loopSingleTrack(tracks, +b.dataset.vloop);
      });
      $$('[data-hwloop]', $('#v-body')).forEach(el => {
        el.onclick = () => loopSingleTrack(wordTracks, +el.dataset.hwloop);
      });
      $$('[data-exloop]', $('#v-body')).forEach(el => {
        el.onclick = () => loopSingleTrack(exTracks, +el.dataset.exloop);
      });
      $$('.v-syn-btn', $('#v-body')).forEach(b => {
        b.onclick = () => {
          const panel = $(`#vsyn-${b.dataset.synidx}`);
          if (!panel) return;
          const open = panel.hidden;
          panel.hidden = !open;
          b.setAttribute('aria-expanded', String(open));
        };
      });
      $$('[data-synsay]', $('#v-body')).forEach(b => {
        b.onclick = () => speakNow(b.dataset.synsay);
      });
      $$('[data-peek]', $('#v-body')).forEach(el => {
        el.onclick = () => {
          const row = $(`#vrow-${el.dataset.peek}`);
          if (row) row.classList.toggle('peek');
        };
      });
      $$('.v-chk', $('#v-body')).forEach(b => {
        b.onclick = () => {
          const vid = b.dataset.vid, r = +b.dataset.r;
          S.vchk[vid] = (S.vchk[vid] || 0) === r ? r - 1 : r;
          save();
          $$(`.v-chk[data-vid="${vid}"]`, $('#v-body')).forEach(x => {
            x.setAttribute('aria-pressed', String((S.vchk[vid] || 0) >= +x.dataset.r));
          });
        };
      });
      if ($('#pg-prev')) $('#pg-prev').onclick = () => { state.page--; renderBody(); window.scrollTo({ top: 180, behavior: 'smooth' }); };
      if ($('#pg-next')) $('#pg-next').onclick = () => { state.page++; renderBody(); window.scrollTo({ top: 180, behavior: 'smooth' }); };
    }

    function renderDeck() {
      stopPlayer();
      if (!state.deckQueue.length) initDeck();
      const q = state.deckQueue;
      if (!q.length) {
        $('#v-body').innerHTML = `<p class="lead">현재 필터 조건에 해당하는 카드가 없습니다. 필터를 '전체'로 바꿔 보세요.</p>`;
        return;
      }
      if (state.deckIdx >= q.length) state.deckIdx = 0;
      const cur = q[state.deckIdx];
      const th = D.themes[cur.t];
      const srsInfo = S.srs[cur.id];
      const boxLbl = srsInfo ? `복습 단계 ${srsInfo[0]}/6` : '새 카드';

      const cleanTail = (cur.tail || '').replace(/^,\s*/, '');
      const frontHtml = state.deckDir === 'dk'
        ? `<div class="deck-q">${genderSpan(cur.art, cur.core, cur.g)}</div>${cleanTail ? `<div class="deck-tail">${esc(cleanTail)}</div>` : ''}`
        : `<div class="deck-q ko-front">${esc(cur.ko)}</div>`;

      const backHtml = state.deckShown ? `
        <div class="deck-ans">${state.deckDir === 'dk' ? esc(cur.ko) : `${genderSpan(cur.art, cur.core, cur.g)}${cur.tail ? ` <span class="deck-tail">${esc(cur.tail)}</span>` : ''}`}</div>
        ${cur.ex ? `<div class="deck-ex">${esc(cur.ex)}</div>` : ''}
        ${cur.eko ? `<div class="deck-eko">${esc(cur.eko)}</div>` : ''}
        ${cur.syn ? `<div class="btns" style="padding:4px 0 0"><button class="btn sm" id="dk-syn-btn" aria-expanded="${state.deckSynOpen}">${state.deckSynOpen ? '구문 분석 접기' : '예문 구문 분석 보기'}</button></div><div class="deck-syn" id="dk-syn-box"${state.deckSynOpen ? '' : ' hidden'}>${renderSynInner(cur.syn)}</div>` : ''}
      ` : '';

      $('#v-body').innerHTML = `
        <div class="btns" style="padding:4px 0 8px">
          <button class="btn sm ${state.deckDir === 'dk' ? 'go' : ''}" id="dd-dk">독일어 → 한국어</button>
          <button class="btn sm ${state.deckDir === 'kd' ? 'go' : ''}" id="dd-kd">한국어 → 독일어</button>
          <button class="btn sm ${state.deckDueOnly ? 'go' : ''}" id="dd-due">오늘 복습·새 카드만</button>
          <button class="btn sm" id="dd-shuf">셔플</button>
        </div>
        <div class="deck-box">
          <div class="deck-meta">${state.deckIdx + 1} / ${q.length} · ${esc(th ? th.full : '')} · ${boxLbl}</div>
          ${frontHtml}
          <div class="btns" style="padding:6px 0 0">
            <button class="btn sm" id="dk-say-hw">표제어 반복</button>
            ${cur.ex ? '<button class="btn sm" id="dk-say-ex">예문 반복</button>' : ''}
          </div>
          ${backHtml}
          ${!state.deckShown ? '<div class="btns"><button class="btn go" id="dk-show">뜻 · 예문 보기</button></div>' : ''}
        </div>
        ${state.deckShown ? `
        <div class="grade-bar">
          <button class="g0" data-gr="0">다시<small>오늘 다시 보기</small></button>
          <button class="g1" data-gr="1">애매함<small>내일 복습</small></button>
          <button class="g2" data-gr="2">완벽함<small>${SRS_DAYS[Math.min(6, (srsInfo?.[0] || 0) + 1)]}일 뒤 복습</small></button>
        </div>` : ''}
      `;

      $('#dd-dk').onclick = () => { state.deckDir = 'dk'; state.deckShown = false; renderDeck(); };
      $('#dd-kd').onclick = () => { state.deckDir = 'kd'; state.deckShown = false; renderDeck(); };
      $('#dd-due').onclick = () => { state.deckDueOnly = !state.deckDueOnly; initDeck(); renderDeck(); };
      $('#dd-shuf').onclick = () => { initDeck(); renderDeck(); };
      const deckTracks = [
        { id: `dk:${cur.id}:hw`, label: '카드 표제어', text: cur.shw, text2: '', mp3: cur.hm || '' },
        ...(cur.ex ? [{ id: `dk:${cur.id}:ex`, label: '카드 예문', text: cur.ex, text2: '', mp3: cur.em || '' }] : []),
      ];
      $('#dk-say-hw').onclick = () => loopSingleTrack(deckTracks, 0);
      if ($('#dk-say-ex')) $('#dk-say-ex').onclick = () => loopSingleTrack(deckTracks, 1);
      if ($('#dk-show')) {
        $('#dk-show').onclick = () => {
          state.deckShown = true;
          state.deckSynOpen = false;
          renderDeck();
          if (state.deckDir === 'kd') speakNow(cur.shw, cur.hm || '');
        };
      }
      if ($('#dk-syn-btn')) {
        $('#dk-syn-btn').onclick = () => {
          state.deckSynOpen = !state.deckSynOpen;
          const box = $('#dk-syn-box');
          if (box) box.hidden = !state.deckSynOpen;
          $('#dk-syn-btn').setAttribute('aria-expanded', String(state.deckSynOpen));
          $('#dk-syn-btn').textContent = state.deckSynOpen ? '구문 분석 접기' : '예문 구문 분석 보기';
        };
        $$('[data-synsay]', $('#dk-syn-box')).forEach(b => { b.onclick = () => speakNow(b.dataset.synsay); });
      }
      $$('[data-gr]').forEach(b => {
        b.onclick = () => {
          const g = +b.dataset.gr;
          const prev = S.srs[cur.id] || [0, 0];
          const t = todayDay();
          if (g === 0) {
            S.srs[cur.id] = [0, t];
            // Re-queue a few cards later for immediate reinforcement
            const pos = Math.min(state.deckQueue.length, state.deckIdx + 4);
            state.deckQueue.splice(pos, 0, cur);
          } else if (g === 1) {
            S.srs[cur.id] = [Math.max(1, prev[0]), t + 1];
            S.vchk[cur.id] = Math.max(S.vchk[cur.id] || 0, 1);
          } else {
            const box = Math.min(6, prev[0] + 1);
            S.srs[cur.id] = [box, t + SRS_DAYS[box]];
            S.vchk[cur.id] = Math.min(3, Math.max(S.vchk[cur.id] || 0, box >= 2 ? 3 : 1));
          }
          save();
          state.deckIdx++;
          state.deckShown = false;
          state.deckSynOpen = false;
          renderDeck();
          if (state.deckDir === 'dk' && state.deckQueue[state.deckIdx]) {
            const nxt = state.deckQueue[state.deckIdx];
            speakNow(nxt.shw, nxt.hm || '');
          }
        };
      });
    }

    buildShell();
  }

  /* ── Bootstrap ── */
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    const tb = $('#theme-btn');
    if (tb) tb.onclick = cycleTheme;
    const curNav = $('.site-nav a[aria-current="page"]');
    if (curNav && curNav.scrollIntoView) {
      try { curNav.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch {}
    }

    const page = document.body.dataset.page;
    if (page === 'home') renderHome();
    else if (page === 'roadmap') renderRoadmap();
    else if (page === 'pattern') renderPatternBook();
    else if (page === 'vocab') renderVocabBook();
  });
})();
