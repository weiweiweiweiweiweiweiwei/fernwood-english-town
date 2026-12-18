// Fernwood 英語小鎮：主辦人的連結與帳號管理後台。只有 fw_admins 裡的帳號能用。
// 建立／停用代碼、看用量、設定 Gemini 與 ElevenLabs 金鑰（存進 Supabase Vault，寫進去之後誰都讀不回來）。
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

const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // 去掉 0 O 1 I L，比較不會看錯
function newCode() {
  const out: string[] = [];
  while (out.length < 16) {
    const b = crypto.getRandomValues(new Uint8Array(32));
    for (const x of b) if (x < 248 && out.length < 16) out.push(ALPHA[x % 31]);
  }
  return out.join("");
}
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const intIn = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
/* 帳號名額：null／0／空白 = 不限 */
const maxIn = (v: unknown) => (v == null || v === "" || Number(v) <= 0 ? null : intIn(v, 1, 100000, 1));
async function cfg() {
  const { data } = await sb.from("fw_config").select("key,value");
  return Object.fromEntries((data || []).map((r) => [r.key, r.value])) as Record<string, string>;
}
async function secret(n: string) {
  const { data } = await sb.rpc("fw_get_secret", { p_name: n });
  return (data as string) || "";
}

async function elevenInfo(key: string) {
  if (!key) return { set: false };
  try {
    const r = await fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": key } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const m = (j.detail && (j.detail.message || j.detail.status)) || "HTTP " + r.status;
      return { set: true, error: r.status === 401 ? "這把金鑰沒有「讀取帳號資訊」的權限，或金鑰不對（" + m + "）" : m };
    }
    return {
      set: true,
      tier: j.tier,
      used: j.character_count,
      limit: j.character_limit,
      reset: j.next_character_count_reset_unix,
    };
  } catch (e) {
    return { set: true, error: String((e as Error).message || e) };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail(405, "method");
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await sb.auth.getUser(jwt);
  const user = u && u.user;
  if (!user) return fail(401, "login", "請先登入");
  let b: any;
  try { b = await req.json(); } catch { return fail(400, "bad_json"); }
  const a = String(b.action || "");
  try {
    const { data: adm } = await sb.from("fw_admins").select("user_id").eq("user_id", user.id).maybeSingle();
    if (a === "me" || a === "claim") {
      const { count } = await sb.from("fw_admins").select("user_id", { count: "exact", head: true });
      if (a === "claim" && !adm) {
        if (count) return fail(403, "taken", "已經有主辦人了");
        const { error } = await sb.from("fw_admins").insert({ user_id: user.id });
        if (error) return fail(500, "db", error.message);
        return json({ admin: true });
      }
      return json({ admin: !!adm, canClaim: !adm && !count, email: user.email });
    }
    if (!adm) return fail(403, "not_admin", "這個帳號不是主辦人");

    if (a === "list") {
      const { data: codes, error } = await sb.from("fw_codes")
        .select("id,tail,label,daily_calls,daily_chars,max_accounts,active,created_at,last_used_at").order("created_at", { ascending: false });
      if (error) return fail(500, "db", error.message);
      const { data: use } = await sb.from("fw_usage").select("code_id,calls,chars").eq("day", today());
      const m = new Map((use || []).map((x) => [x.code_id, x]));
      const { data: accts, error: e2 } = await sb.from("fw_accounts").select("id,code_id,name,created_at,last_seen_at").order("created_at");
      if (e2) return fail(500, "db", e2.message);
      const by = new Map<number, any[]>();
      for (const x of accts || []) { const l = by.get(x.code_id) || []; l.push({ id: x.id, name: x.name, created_at: x.created_at, last_seen_at: x.last_seen_at }); by.set(x.code_id, l); }
      return json({ codes: (codes || []).map((c) => ({ ...c, today: m.get(c.id) || { calls: 0, chars: 0 }, accounts: by.get(c.id) || [] })) });
    }
    if (a === "create") {
      const c = await cfg();
      const code = newCode();
      const row = {
        code_hash: await sha(c.pepper + ":" + code),
        tail: code.slice(12),
        label: String(b.label || "").trim().slice(0, 40) || "未命名",
        daily_calls: intIn(b.daily_calls, 0, 100000, 300),
        daily_chars: intIn(b.daily_chars, 0, 10000000, 20000),
        max_accounts: maxIn(b.max_accounts),
      };
      const { data: ins, error } = await sb.from("fw_codes").insert(row).select("id").single();
      if (error) return fail(500, "db", error.message);
      return json({ id: ins.id, code: code.match(/.{4}/g)!.join("-") });
    }
    if (a === "relink") {
      /* 換新連結：同一列換一組新代碼，舊代碼立刻失效；存檔、對話、用量都掛在同一個 id 上，所以會保留 */
      const id = Number(b.id);
      const c = await cfg();
      const code = newCode();
      const { data: up, error } = await sb.from("fw_codes")
        .update({ code_hash: await sha(c.pepper + ":" + code), tail: code.slice(12) })
        .eq("id", id).select("id").maybeSingle();
      if (error) return fail(500, "db", error.message);
      if (!up) return fail(404, "not_found", "找不到這組代碼");
      return json({ id, code: code.match(/.{4}/g)!.join("-") });
    }
    if (a === "update") {
      const p: Record<string, unknown> = {};
      if (typeof b.active === "boolean") p.active = b.active;
      if (b.label != null) p.label = String(b.label).trim().slice(0, 40) || "未命名";
      if (b.daily_calls != null) p.daily_calls = intIn(b.daily_calls, 0, 100000, 300);
      if (b.daily_chars != null) p.daily_chars = intIn(b.daily_chars, 0, 10000000, 20000);
      if ("max_accounts" in b) p.max_accounts = maxIn(b.max_accounts);
      const { error } = await sb.from("fw_codes").update(p).eq("id", Number(b.id));
      return error ? fail(500, "db", error.message) : json({ ok: true });
    }
    if (a === "delete") {
      /* 只能刪已停用的連結；底下的帳號、存檔、對話、用量紀錄會一起刪掉（外鍵 on delete cascade） */
      const id = Number(b.id);
      const { data: row, error: e1 } = await sb.from("fw_codes").select("active").eq("id", id).maybeSingle();
      if (e1) return fail(500, "db", e1.message);
      if (!row) return fail(404, "not_found", "找不到這組代碼");
      if (row.active) return fail(400, "still_active", "請先停用再刪除");
      const { error } = await sb.from("fw_codes").delete().eq("id", id);
      return error ? fail(500, "db", error.message) : json({ ok: true });
    }
    if (a === "delete_account") {
      /* 刪除一個玩家帳號：他的存檔和對話紀錄一起刪掉（外鍵 on delete cascade） */
      const { data: gone, error } = await sb.from("fw_accounts").delete().eq("id", Number(b.id)).select("id").maybeSingle();
      if (error) return fail(500, "db", error.message);
      return gone ? json({ ok: true }) : fail(404, "not_found", "找不到這個帳號");
    }
    if (a === "set_key") {
      const which = b.which === "gemini" ? "fw_gemini_key" : b.which === "eleven" ? "fw_eleven_key" : "";
      const v = String(b.value || "").trim();
      if (!which || v.length < 10 || v.length > 300 || /\s/.test(v)) return fail(400, "bad_key", "金鑰格式不對");
      if (which === "fw_gemini_key") {
        const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=5", { headers: { "x-goog-api-key": v } });
        if (!r.ok) {
          const j = await r.json().catch(() => ({}));
          return fail(400, "bad_key", "Google 不接受這把金鑰：" + ((j.error && j.error.message) || "HTTP " + r.status));
        }
      } else {
        const r = await fetch("https://api.elevenlabs.io/v1/models", { headers: { "xi-api-key": v } });
        if (r.status === 401) {
          const r2 = await fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": v } });
          if (r2.status === 401) return fail(400, "bad_key", "ElevenLabs 不接受這把金鑰");
        }
      }
      const { error } = await sb.rpc("fw_set_secret", { p_name: which, p_value: v });
      return error ? fail(500, "db", error.message) : json({ ok: true, tail: v.slice(-4) });
    }
    if (a === "stats") {
      const [gk, ek, c] = await Promise.all([secret("fw_gemini_key"), secret("fw_eleven_key"), cfg()]);
      const d = today();
      const { data: rows } = await sb.from("fw_usage").select("day,calls,chars,in_tokens,out_tokens").gte("day", d.slice(0, 8) + "01");
      const sum = (f: (r: any) => boolean) => (rows || []).filter(f).reduce(
        (s, r) => ({ calls: s.calls + r.calls, chars: s.chars + r.chars, tin: s.tin + Number(r.in_tokens), tout: s.tout + Number(r.out_tokens) }),
        { calls: 0, chars: 0, tin: 0, tout: 0 },
      );
      const pin = Number(c.price_in) || 0, pout = Number(c.price_out) || 0;
      const cost = (s: any) => (s.tin * pin + s.tout * pout) / 1e6;
      const td = sum((r) => r.day === d), mo = sum(() => true);
      return json({
        gemini: { set: !!gk, tail: gk ? gk.slice(-4) : "", today: { ...td, usd: cost(td) }, month: { ...mo, usd: cost(mo) } },
        eleven: { ...(await elevenInfo(ek)), tail: ek ? ek.slice(-4) : "", today: td.chars, month: mo.chars },
        config: { gem_model: c.gem_model || "", el_model: c.el_model || "", price_in: c.price_in, price_out: c.price_out },
      });
    }
    if (a === "set_config") {
      const ok = ["gem_model", "el_model", "price_in", "price_out"];
      for (const k of ok) {
        if (b[k] == null) continue;
        let v = String(b[k]).trim().slice(0, 80);
        if (k.startsWith("price") && !(Number(v) >= 0)) return fail(400, "bad_price", "價格要是數字");
        if (k.endsWith("_model") && v && !/^[A-Za-z0-9._-]+$/.test(v)) return fail(400, "bad_model", "模型名稱格式不對");
        const { error } = await sb.from("fw_config").upsert({ key: k, value: v });
        if (error) return fail(500, "db", error.message);
      }
      return json({ ok: true });
    }
    return fail(400, "bad_action");
  } catch (e) {
    return fail(500, "server", String((e as Error)?.message || e));
  }
});
