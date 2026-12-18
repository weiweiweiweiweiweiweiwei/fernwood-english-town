// Fernwood 英語小鎮：玩家的帳號、AI 轉送、雲端存檔都在這裡。
// 邀請連結（#k=代碼）只用來註冊帳號；之後玩家用帳號名稱＋密碼登入，拿到登入憑證（session）。
// 用量上限算在帳號所屬的連結上；連結停用，底下所有帳號都不能玩；連結刪除，帳號和存檔一起刪掉。
// 金鑰存在 Supabase Vault，只有這裡（service_role）讀得到，不會傳到瀏覽器。
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (s: number, error: string, message = "") => json({ error, message }, s);

let cfgCache = { t: 0, v: {} as Record<string, string> };
async function cfg() {
  if (Date.now() - cfgCache.t < 60_000) return cfgCache.v;
  const { data } = await sb.from("fw_config").select("key,value");
  cfgCache = { t: Date.now(), v: Object.fromEntries((data || []).map((r) => [r.key, r.value])) };
  return cfgCache.v;
}
const secCache: Record<string, { t: number; v: string }> = {};
async function secret(n: string) {
  const c = secCache[n];
  if (c && Date.now() - c.t < 60_000) return c.v;
  const { data, error } = await sb.rpc("fw_get_secret", { p_name: n });
  if (error) throw error;
  secCache[n] = { t: Date.now(), v: (data as string) || "" };
  return secCache[n].v;
}
const norm = (s: unknown) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // 台灣時間的日期
async function codeRow(code: unknown) {
  const c = norm(code);
  if (c.length !== 16) return null;
  const { pepper } = await cfg();
  const { data } = await sb.from("fw_codes").select("*").eq("code_hash", await sha(pepper + ":" + c)).maybeSingle();
  return data;
}
async function usage(id: number) {
  const { data } = await sb.from("fw_usage").select("calls,chars").eq("code_id", id).eq("day", today()).maybeSingle();
  return data || { calls: 0, chars: 0 };
}
const bump = (id: number, calls: number, chars: number, tin = 0, tout = 0) =>
  sb.rpc("fw_bump", { p_code: id, p_calls: calls, p_chars: chars, p_in: tin, p_out: tout });

/* ---------- Gemini ---------- */
const GAPI = "https://generativelanguage.googleapis.com/v1beta";
let autoModel = { t: 0, v: "" };
function rankModel(n: string) {
  const v = parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || "0");
  return v * 10 + (/flash/.test(n) ? 4 : 0) - (/lite/.test(n) ? 3 : 0) - (/pro/.test(n) ? 2 : 0) + (/preview/.test(n) ? 0 : 1);
}
async function pickModel(key: string) {
  const c = await cfg();
  if (c.gem_model) return c.gem_model;
  if (autoModel.v && Date.now() - autoModel.t < 3600_000) return autoModel.v;
  const res = await fetch(GAPI + "/models?pageSize=1000", { headers: { "x-goog-api-key": key } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j.error && j.error.message) || "HTTP " + res.status);
  const ms = (j.models || [])
    .filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m: any) => String(m.name).replace(/^models\//, ""))
    .filter((n: string) => /^gemini/i.test(n) && !/tts|live|image|embed|audio|robotics|computer|learnlm|exp|customtools/i.test(n))
    .sort((a: string, b: string) => rankModel(b) - rankModel(a));
  if (!ms.length) throw new Error("找不到可用的 Gemini 文字模型");
  autoModel = { t: Date.now(), v: ms[0] };
  return ms[0];
}
function thinkingFor(m: string) {
  if (/gemini-2\.5-flash/.test(m)) return { thinkingBudget: 0 };
  if (/gemini-[3-9]/.test(m)) return { thinkingLevel: "low" };
  return null;
}
async function gemini(row: any, body: any) {
  const prompt = String(body.prompt || "");
  if (!prompt || prompt.length > 40_000) return fail(400, "bad_prompt");
  const u = await usage(row.id);
  if (u.calls >= row.daily_calls) return fail(429, "limit_calls", "今天的 AI 對話次數用完了，明天再來玩！");
  const key = await secret("fw_gemini_key");
  if (!key) return fail(503, "no_key", "主辦人還沒設定 Gemini 金鑰");
  const model = await pickModel(key);
  const gen: Record<string, unknown> = {};
  if (body.json !== false) gen.responseMimeType = "application/json";
  const think = thinkingFor(model);
  const call = async (withThink: boolean) => {
    const res = await fetch(GAPI + "/models/" + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { ...gen, ...(withThink && think ? { thinkingConfig: think } : {}) },
      }),
    });
    return { res, j: await res.json().catch(() => ({})) };
  };
  let { res, j } = await call(true);
  if (!res.ok && think && res.status === 400 && /think/i.test(JSON.stringify(j))) ({ res, j } = await call(false));
  if (!res.ok) {
    if (res.status === 404) autoModel = { t: 0, v: "" };
    return fail(502, "gemini_" + res.status, (j.error && j.error.message) || "");
  }
  const um = j.usageMetadata || {};
  await bump(row.id, 1, 0, um.promptTokenCount || 0, (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0));
  const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
  const text = parts.filter((p: any) => !p.thought && typeof p.text === "string").map((p: any) => p.text).join("").trim();
  return json({ text, model });
}

/* ---------- ElevenLabs ---------- */
const clamp = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
async function tts(row: any, body: any) {
  const text = String(body.text || "").slice(0, 600);
  const voice = String(body.voice || "");
  if (!text || !/^[A-Za-z0-9]{8,40}$/.test(voice)) return fail(400, "bad_request");
  const u = await usage(row.id);
  if (u.chars + text.length > row.daily_chars) return fail(429, "limit_chars", "今天的角色語音額度用完了，先用電腦內建語音。");
  const key = await secret("fw_eleven_key");
  if (!key) return fail(503, "no_key", "主辦人還沒設定 ElevenLabs 金鑰");
  const c = await cfg();
  const vs = body.vs || {};
  const voice_settings: Record<string, unknown> = {
    stability: clamp(vs.stability, 0, 1, 0.5),
    similarity_boost: clamp(vs.similarity, 0, 1, 0.75),
    style: clamp(vs.style, 0, 1, 0),
    use_speaker_boost: true,
  };
  const rate = clamp(body.rate, 0.7, 1.2, 1);
  if (Math.abs(rate - 1) > 0.01) voice_settings.speed = rate;
  const res = await fetch(
    "https://api.elevenlabs.io/v1/text-to-speech/" + voice + "/stream?output_format=pcm_24000",
    {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: c.el_model || "eleven_flash_v2_5", voice_settings }),
    },
  );
  if (!res.ok || !res.body) {
    let m = "";
    try { const j = await res.json(); m = (j.detail && (j.detail.message || j.detail.status)) || ""; } catch { /* */ }
    return fail(res.status === 404 ? 404 : 502, "eleven_" + res.status, m);
  }
  await bump(row.id, 0, text.length);
  return new Response(res.body, { headers: { ...CORS, "Content-Type": "application/octet-stream" } });
}

/* ---------- 帳號 ---------- */
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));
const ITER = 100_000;
async function pbkdf2(pass: string, salt: Uint8Array, iter: number) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, k, 256));
}
async function hashPass(pass: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `p1$${ITER}$${hex(salt)}$${await pbkdf2(pass, salt, ITER)}`;
}
async function checkPass(pass: string, stored: string) {
  const [v, it, salt, h] = String(stored).split("$");
  if (v !== "p1" || !h) return false;
  const got = await pbkdf2(pass, unhex(salt), Number(it));
  let d = got.length ^ h.length;
  for (let i = 0; i < Math.min(got.length, h.length); i++) d |= got.charCodeAt(i) ^ h.charCodeAt(i);
  return d === 0;
}
const NAME = /^[a-z0-9]{3,12}$/;
const cleanName = (s: unknown) => String(s || "").trim().toLowerCase();
const passOk = (p: unknown) => typeof p === "string" && p.length >= 8 && p.length <= 72;
async function newSession(acct: number) {
  const tok = hex(crypto.getRandomValues(new Uint8Array(32)));
  const { error } = await sb.from("fw_sessions").insert({ token_hash: await sha(tok), account_id: acct });
  if (error) throw error;
  await sb.from("fw_accounts").update({ last_seen_at: new Date().toISOString() }).eq("id", acct);
  return tok;
}
const SESSION_DAYS = 180;
async function sessionOf(tok: unknown) {
  const t = String(tok || "");
  if (!/^[0-9a-f]{64}$/.test(t)) return null;
  const h = await sha(t);
  const { data } = await sb.from("fw_sessions").select("seen_at, fw_accounts(id, name, code_id, fw_codes(*))").eq("token_hash", h).maybeSingle();
  const acct: any = data && data.fw_accounts;
  if (!acct || !acct.fw_codes) return null;
  const seen = new Date(data!.seen_at).getTime();
  if (Date.now() - seen > SESSION_DAYS * 864e5) {
    await sb.from("fw_sessions").delete().eq("token_hash", h);
    return null;
  }
  if (Date.now() - seen > 3600e3) {
    const now = new Date().toISOString();
    await Promise.all([
      sb.from("fw_sessions").update({ seen_at: now }).eq("token_hash", h),
      sb.from("fw_accounts").update({ last_seen_at: now }).eq("id", acct.id),
    ]);
  }
  return { hash: h, acct: { id: acct.id as number, name: acct.name as string }, row: acct.fw_codes };
}
async function countAccounts(code: number) {
  const { count } = await sb.from("fw_accounts").select("id", { count: "exact", head: true }).eq("code_id", code);
  return count || 0;
}
async function account(a: string, b: any) {
  /* 一個表單搞定：名稱已經存在就登入，不存在就在這條邀請連結下建立新帳號 */
  if (a === "enter") {
    const name = cleanName(b.name);
    if (!NAME.test(name)) return fail(400, "bad_name", "帳號名稱要 3 到 12 個英文字母或數字。");
    const { data: ex } = await sb.from("fw_accounts").select("id").eq("name", name).maybeSingle();
    if (ex) {
      const r = await account("login", b);
      if (r && r.status === 401) return fail(401, "bad_login", "密碼不對。如果這不是你的帳號，換一個名稱就會建立新帳號。");
      return r;
    }
    if (!b.code) return fail(404, "no_account", "找不到這個帳號。第一次玩請從主辦人給的連結進來，就能直接建立帳號。");
    if (!passOk(b.pass)) return fail(400, "bad_pass", "新帳號的密碼至少要 8 個字。");
    return account("register", b);
  }
  if (a === "link_info" || a === "register") {
    const row = await codeRow(b.code);
    if (!row) return fail(403, "invalid", "這個邀請連結不對，或已經換成新連結了。");
    if (!row.active) return fail(403, "revoked", "這個邀請連結已經停用了。");
    if (a === "link_info") {
      const n = await countAccounts(row.id);
      return json({ label: row.label, full: row.max_accounts != null && n >= row.max_accounts });
    }
    const name = cleanName(b.name);
    if (!NAME.test(name)) return fail(400, "bad_name", "帳號名稱要 3 到 12 個英文字母或數字。");
    if (!passOk(b.pass)) return fail(400, "bad_pass", "密碼要 8 到 72 個字。");
    const { data: id, error } = await sb.rpc("fw_register", { p_code: row.id, p_name: name, p_hash: await hashPass(b.pass) });
    if (error) {
      const m = error.message || "";
      if (/taken|duplicate|unique/.test(m)) return fail(409, "taken", "這個帳號名稱已經有人用了，換一個試試。");
      if (/full/.test(m)) return fail(403, "full", "這個邀請連結的帳號名額已經滿了，請跟主辦人聯絡。");
      if (/inactive/.test(m)) return fail(403, "revoked", "這個邀請連結已經停用了。");
      return fail(500, "db", m);
    }
    return json({ token: await newSession(Number(id)), name, label: row.label, created: true });
  }
  if (a === "login") {
    const name = cleanName(b.name);
    const bad = () => fail(401, "bad_login", "帳號名稱或密碼不對。");
    if (!NAME.test(name) || typeof b.pass !== "string" || b.pass.length > 200) return bad();
    const { data: ac } = await sb.from("fw_accounts").select("id, pass_hash, fails, lock_until, fw_codes(active, label)").eq("name", name).maybeSingle();
    if (!ac) {
      await pbkdf2(b.pass, new Uint8Array(16), ITER); // 讓「沒有這個帳號」和「密碼錯」花一樣久
      return bad();
    }
    if (ac.lock_until && new Date(ac.lock_until).getTime() > Date.now()) return fail(429, "locked", "密碼錯太多次了，請 5 分鐘後再試。");
    if (!(await checkPass(b.pass, ac.pass_hash))) {
      const f = (ac.fails || 0) + 1;
      await sb.from("fw_accounts").update(f >= 5 ? { fails: 0, lock_until: new Date(Date.now() + 5 * 60e3).toISOString() } : { fails: f }).eq("id", ac.id);
      return bad();
    }
    if (ac.fails || ac.lock_until) await sb.from("fw_accounts").update({ fails: 0, lock_until: null }).eq("id", ac.id);
    const c: any = ac.fw_codes;
    if (!c || !c.active) return fail(403, "revoked", "這個帳號所屬的邀請連結已經停用了，請跟主辦人聯絡。");
    return json({ token: await newSession(ac.id), name, label: c.label });
  }
  return null;
}

/* ---------- 雲端存檔 ---------- */
const NPC = /^[a-z0-9_-]{1,32}$/;
const big = (o: unknown, n: number) => JSON.stringify(o ?? null).length > n;
async function saves(id: number, a: string, b: any) {
  if (a === "life_get") {
    const { data } = await sb.from("fw_acct_saves").select("data").eq("account_id", id).maybeSingle();
    return json({ data: data ? data.data : null });
  }
  if (a === "life_set") {
    if (!b.data || typeof b.data !== "object" || big(b.data, 800_000)) return fail(400, "bad_data");
    const { error } = await sb.from("fw_acct_saves").upsert({ account_id: id, data: b.data, updated_at: new Date().toISOString() });
    return error ? fail(500, "db", error.message) : json({ ok: true });
  }
  if (a === "chats_query") {
    if (!NPC.test(String(b.npc))) return fail(400, "bad_npc");
    let q = sb.from("fw_acct_chats").select("at,data").eq("account_id", id).eq("npc", b.npc);
    if (b.before != null) q = q.lt("at", Number(b.before));
    const { data, error } = await q.order("at", { ascending: !b.desc }).limit(clamp(b.limit, 1, 100, 50));
    return error ? fail(500, "db", error.message) : json({ rows: data || [] });
  }
  if (a === "chat_get") {
    const { data } = await sb.from("fw_acct_chats").select("data").eq("account_id", id).eq("npc", String(b.npc)).eq("at", Number(b.at)).maybeSingle();
    return json({ data: data ? data.data : null });
  }
  if (a === "chat_set") {
    if (!NPC.test(String(b.npc)) || !Number.isFinite(Number(b.at)) || big(b.data, 200_000)) return fail(400, "bad_data");
    const { error } = await sb.from("fw_acct_chats").upsert({ account_id: id, npc: b.npc, at: Number(b.at), data: b.data, updated_at: new Date().toISOString() });
    return error ? fail(500, "db", error.message) : json({ ok: true });
  }
  if (a === "import") {
    const chats = Array.isArray(b.chats) ? b.chats : [];
    if (!b.life || typeof b.life !== "object" || chats.length > 3000 || big(b, 6_000_000)) return fail(400, "bad_data");
    const now = new Date().toISOString();
    const rows = chats
      .filter((c: any) => c && NPC.test(String(c.npc)) && Number.isFinite(Number(c.at)) && c.data)
      .map((c: any) => ({ account_id: id, npc: c.npc, at: Number(c.at), data: c.data, updated_at: now }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await sb.from("fw_acct_chats").upsert(rows.slice(i, i + 200));
      if (error) return fail(500, "db", error.message);
    }
    const { error } = await sb.from("fw_acct_saves").upsert({ account_id: id, data: b.life, updated_at: now });
    return error ? fail(500, "db", error.message) : json({ ok: true, chats: rows.length });
  }
  if (a === "export") {
    const { data: life } = await sb.from("fw_acct_saves").select("data").eq("account_id", id).maybeSingle();
    const { data: chats } = await sb.from("fw_acct_chats").select("npc,at,data").eq("account_id", id).order("at").limit(5000);
    return json({ life: life ? life.data : null, chats: chats || [] });
  }
  return null;
}

/* 舊版代碼存檔（過渡期用） */
async function legacySaves(id: number, a: string, b: any) {
  if (a === "life_get") {
    const { data } = await sb.from("fw_saves").select("data").eq("code_id", id).maybeSingle();
    return json({ data: data ? data.data : null });
  }
  if (a === "life_set") {
    if (!b.data || typeof b.data !== "object" || big(b.data, 800_000)) return fail(400, "bad_data");
    const { error } = await sb.from("fw_saves").upsert({ code_id: id, data: b.data, updated_at: new Date().toISOString() });
    return error ? fail(500, "db", error.message) : json({ ok: true });
  }
  if (a === "chats_query") {
    if (!NPC.test(String(b.npc))) return fail(400, "bad_npc");
    let q = sb.from("fw_chats").select("at,data").eq("code_id", id).eq("npc", b.npc);
    if (b.before != null) q = q.lt("at", Number(b.before));
    const { data, error } = await q.order("at", { ascending: !b.desc }).limit(clamp(b.limit, 1, 100, 50));
    return error ? fail(500, "db", error.message) : json({ rows: data || [] });
  }
  if (a === "chat_get") {
    const { data } = await sb.from("fw_chats").select("data").eq("code_id", id).eq("npc", String(b.npc)).eq("at", Number(b.at)).maybeSingle();
    return json({ data: data ? data.data : null });
  }
  if (a === "chat_set") {
    if (!NPC.test(String(b.npc)) || !Number.isFinite(Number(b.at)) || big(b.data, 200_000)) return fail(400, "bad_data");
    const { error } = await sb.from("fw_chats").upsert({ code_id: id, npc: b.npc, at: Number(b.at), data: b.data, updated_at: new Date().toISOString() });
    return error ? fail(500, "db", error.message) : json({ ok: true });
  }
  if (a === "import") {
    const chats = Array.isArray(b.chats) ? b.chats : [];
    if (!b.life || typeof b.life !== "object" || chats.length > 3000 || big(b, 6_000_000)) return fail(400, "bad_data");
    const now = new Date().toISOString();
    const rows = chats
      .filter((c: any) => c && NPC.test(String(c.npc)) && Number.isFinite(Number(c.at)) && c.data)
      .map((c: any) => ({ code_id: id, npc: c.npc, at: Number(c.at), data: c.data, updated_at: now }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await sb.from("fw_chats").upsert(rows.slice(i, i + 200));
      if (error) return fail(500, "db", error.message);
    }
    const { error } = await sb.from("fw_saves").upsert({ code_id: id, data: b.life, updated_at: now });
    return error ? fail(500, "db", error.message) : json({ ok: true, chats: rows.length });
  }
  if (a === "export") {
    const { data: life } = await sb.from("fw_saves").select("data").eq("code_id", id).maybeSingle();
    const { data: chats } = await sb.from("fw_chats").select("npc,at,data").eq("code_id", id).order("at").limit(5000);
    return json({ life: life ? life.data : null, chats: chats || [] });
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail(405, "method");
  let b: any;
  try { b = await req.json(); } catch { return fail(400, "bad_json"); }
  try {
    const a = String(b.action || "");
    const pre = await account(a, b);
    if (pre) return pre;
    if (b.session == null && b.code != null) {
      /* 舊版：直接用代碼玩。帳號制上線後把 fw_config.code_play 設成 0 就關掉 */
      const row = await codeRow(b.code);
      if (!row || (await cfg()).code_play !== "1") return fail(403, "invalid", "遊戲改成帳號制了，請重新整理頁面，用邀請連結建立帳號。");
      if (!row.active) return fail(403, "revoked", "這組代碼已經停用了。");
      if (a === "verify") {
        const u = await usage(row.id);
        return json({ ok: true, label: row.label, tail: row.tail, used: u, limits: { calls: row.daily_calls, chars: row.daily_chars } });
      }
      if (a === "gemini") return await gemini(row, b);
      if (a === "tts") return await tts(row, b);
      return (await legacySaves(row.id, a, b)) || fail(400, "bad_action");
    }
    const s = await sessionOf(b.session);
    if (!s) return fail(401, "need_login", "請重新登入。");
    const row = s.row;
    if (!row.active) return fail(403, "revoked", "這個帳號所屬的邀請連結已經停用了，請跟主辦人聯絡。");
    if (a === "me") {
      const u = await usage(row.id);
      return json({ ok: true, name: s.acct.name, label: row.label, used: u, limits: { calls: row.daily_calls, chars: row.daily_chars } });
    }
    if (a === "logout") {
      await sb.from("fw_sessions").delete().eq("token_hash", s.hash);
      return json({ ok: true });
    }
    if (a === "passwd") {
      if (!passOk(b.new)) return fail(400, "bad_pass", "新密碼要 8 到 72 個字。");
      const { data: ac } = await sb.from("fw_accounts").select("pass_hash").eq("id", s.acct.id).single();
      if (!ac || !(await checkPass(String(b.old || ""), ac.pass_hash))) return fail(400, "bad_old", "目前的密碼不對。");
      await sb.from("fw_accounts").update({ pass_hash: await hashPass(b.new) }).eq("id", s.acct.id);
      await sb.from("fw_sessions").delete().eq("account_id", s.acct.id).neq("token_hash", s.hash);
      return json({ ok: true });
    }
    if (a === "gemini") return await gemini(row, b);
    if (a === "tts") return await tts(row, b);
    const r = await saves(s.acct.id, a, b);
    return r || fail(400, "bad_action");
  } catch (e) {
    return fail(500, "server", String((e as Error)?.message || e));
  }
});
