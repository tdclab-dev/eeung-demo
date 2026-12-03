// 이응 가오픈 상담 채팅 연결부 — 고객 화면(index.html)과 상담사 화면(mate.html)이 같이 쓴다.
// 실제: Supabase(새 프로젝트, supabase/schema.sql) · 시험: 주소에 ?mock=1 → 이 브라우저 안(localStorage)에서만 주고받음
// 설정은 chat-config.js의 window.CHAT_CFG = { url, key } (key는 공개용 anon key)
(function () {
  'use strict';
  const cfg = window.CHAT_CFG || {};
  const MOCK = /[?&]mock=1\b/.test(location.search) || sessionStorage.getItem('ieung_chat_mock') === '1';
  if (MOCK) sessionStorage.setItem('ieung_chat_mock', '1');

  // ---------------- Supabase ----------------
  function supa() {
    const sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, storageKey: 'ieung-preopen-chat' } });
    const ok = r => { if (r.error) throw r.error; return r.data; };
    const uid = async () => (await sb.auth.getSession()).data.session?.user?.id || null;
    const api = {
      mode: 'live',
      // 고객
      async myRoom() { if (!(await uid())) return null; const d = ok(await sb.from('rooms').select('*').eq('customer_id', await uid()).maybeSingle()); return d; },
      async openRoom(label, mate) {
        if (!(await uid())) ok(await sb.auth.signInAnonymously());
        return ok(await sb.rpc('open_room', { p_label: label || null, p_mate: mate || null }));
      },
      // 상담사
      async session() { const s = (await sb.auth.getSession()).data.session; if (!s || s.user.is_anonymous) return null; const m = ok(await sb.from('mates').select('*').eq('user_id', s.user.id).maybeSingle()); return m ? { id: s.user.id, email: s.user.email, name: m.name } : { id: s.user.id, email: s.user.email, notMate: true }; },
      async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); return api.session(); },
      async signOut() { await sb.auth.signOut(); },
      async rooms() { return ok(await sb.from('rooms').select('*').order('last_at', { ascending: false }).limit(300)); },
      // 공통
      async messages(room) { return ok(await sb.from('messages').select('*').eq('room_id', room).order('id').limit(500)); },
      async send(room, body, kind, quote) { return ok(await sb.rpc('send_message', { p_room: room, p_body: body, p_kind: kind || 'text', p_quote: quote || null })); },
      async read(room) { ok(await sb.rpc('mark_read', { p_room: room })); },
      // 실시간: room 생략 = 볼 수 있는 방 전부(상담사)
      listen(room, onMsg, onRoom) {
        const ch = sb.channel('c-' + (room || 'all') + '-' + Math.random().toString(36).slice(2));
        ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', ...(room ? { filter: 'room_id=eq.' + room } : {}) }, p => onMsg(p.new));
        if (onRoom) ch.on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', ...(room ? { filter: 'id=eq.' + room } : {}) }, p => p.new && p.new.id && onRoom(p.new));
        ch.subscribe();
        return () => sb.removeChannel(ch);
      }
    };
    return api;
  }

  // ---------------- 시험용(같은 브라우저 안) ----------------
  function mock() {
    const K = 'ieung_chat_mockdb', bc = 'BroadcastChannel' in window ? new BroadcastChannel('ieung_chat_mock') : null;
    const db = () => JSON.parse(localStorage.getItem(K) || '{"rooms":[],"messages":[],"seq":0}');
    const save = (d, ev) => { localStorage.setItem(K, JSON.stringify(d)); if (bc) bc.postMessage(ev); fire(ev); };
    const subs = new Set(); const fire = ev => subs.forEach(f => f(ev));
    if (bc) bc.onmessage = e => fire(e.data);
    const me = () => sessionStorage.getItem('ieung_mock_mate') ? JSON.parse(sessionStorage.getItem('ieung_mock_mate')) : null;
    const cust = () => localStorage.getItem('ieung_mock_cust');
    const now = () => new Date().toISOString();
    const api = {
      mode: 'mock',
      async myRoom() { return cust() ? db().rooms.find(r => r.customer_id === cust()) || null : null; },
      async openRoom(label, mate) {
        if (!cust()) localStorage.setItem('ieung_mock_cust', 'cust-' + Math.random().toString(36).slice(2, 10));
        const d = db(); let r = d.rooms.find(x => x.customer_id === cust());
        if (!r) { r = { id: 'room-' + Math.random().toString(36).slice(2, 10), customer_id: cust(), customer_label: label || null, mate_name: mate || null, mate_id: null, last_text: null, last_sender: null, last_at: now(), customer_read_at: '1970-01-01T00:00:00Z', mate_read_at: '1970-01-01T00:00:00Z', created_at: now() }; d.rooms.push(r); }
        else { r.customer_label = label || r.customer_label; r.mate_name = mate || r.mate_name; }
        save(d, { t: 'room', r }); return r;
      },
      async session() { return me(); },
      async signIn(email, pw) { if (!email || !pw) throw new Error('Invalid login credentials'); const m = { id: 'mate-' + email, email, name: email.split('@')[0] }; sessionStorage.setItem('ieung_mock_mate', JSON.stringify(m)); return m; },
      async signOut() { sessionStorage.removeItem('ieung_mock_mate'); },
      async rooms() { return db().rooms.sort((a, b) => b.last_at.localeCompare(a.last_at)); },
      async messages(room) { return db().messages.filter(m => m.room_id === room); },
      async send(room, body, kind, quote) {
        const d = db(), r = d.rooms.find(x => x.id === room), mate = location.pathname.endsWith('mate.html') ? me() : null;
        const m = { id: ++d.seq, room_id: room, sender: mate ? 'mate' : 'customer', sender_id: mate ? mate.id : r.customer_id, sender_name: mate ? mate.name : r.customer_label, kind: kind || 'text', body, quote: kind === 'quote' ? quote : null, created_at: now() };
        d.messages.push(m);
        Object.assign(r, { last_text: kind === 'quote' ? '[견적] ' + body.slice(0, 60) : body.slice(0, 80), last_sender: m.sender, last_at: m.created_at });
        if (mate && !r.mate_id) r.mate_id = mate.id;
        r[mate ? 'mate_read_at' : 'customer_read_at'] = m.created_at;
        save(d, { t: 'msg', m, r }); return m;
      },
      async read(room) { const d = db(), r = d.rooms.find(x => x.id === room); if (!r) return; r[location.pathname.endsWith('mate.html') ? 'mate_read_at' : 'customer_read_at'] = now(); save(d, { t: 'room', r }); },
      listen(room, onMsg, onRoom) {
        const f = ev => { if (ev.t === 'msg' && (!room || ev.m.room_id === room)) onMsg(ev.m); if (onRoom && ev.r && (!room || ev.r.id === room)) onRoom(ev.r); };
        subs.add(f); return () => subs.delete(f);
      }
    };
    return api;
  }

  window.IeungChat = MOCK ? mock() : (cfg.url && cfg.key && window.supabase ? supa() : null);
})();
