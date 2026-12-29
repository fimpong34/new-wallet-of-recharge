import { createClient } from "npm:@supabase/supabase-js@2.110.5";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const publishableKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const authClient = createClient(supabaseUrl, publishableKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const headers = {
  "Access-Control-Allow-Origin": "http://localhost:3002",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers });
}

function publicUser(row: Record<string, unknown>) {
  return {
    id: row.user_id,
    username: row.username,
    role: row.role,
    isActive: row.enabled,
    durationMinutes: row.duration_minutes,
    createdAt: row.created_at,
    lastLogin: row.last_login_at,
    expiresAt: row.expires_at,
  };
}

async function accountByUsername(username: string) {
  const { data, error } = await admin.from("wallet_accounts").select("*")
    .eq("username", username).maybeSingle();
  if (error) throw error;
  return data;
}

async function validateSession(body: Record<string, unknown>, adminOnly = false) {
  const sessionId = String(body.sessionId || "");
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return { error: "Session expired", status: 401 };
  const { data: account, error } = await admin.from("wallet_accounts").select("*")
    .eq("active_session_id", sessionId).maybeSingle();
  if (error || !account || !account.enabled || account.active_session_id !== sessionId) {
    return { error: "Signed out or replaced by another device", status: 401 };
  }
  if (account.role !== "admin" && account.expires_at && Date.parse(account.expires_at) <= Date.now()) {
    return { error: "Account expired", status: 440 };
  }
  if (adminOnly && account.role !== "admin") return { error: "Admin access required", status: 403 };
  return { account };
}

async function handler(req: Request) {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "POST required" });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "Invalid JSON" });
  }
  const action = String(body.action || "");

  try {
    if (action === "login") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (!/^[a-zA-Z0-9._]{2,24}$/.test(username) || !password) {
        return reply(401, { error: "Invalid username or password" });
      }
      const account = await accountByUsername(username);
      if (!account || !account.enabled) return reply(401, { error: "Invalid username or password" });
      const { data: authUser, error: authLookupError } = await admin.auth.admin.getUserById(account.user_id);
      if (authLookupError || !authUser.user?.email) return reply(401, { error: "Invalid username or password" });
      const { data: auth, error: signInError } = await authClient.auth.signInWithPassword({
        email: authUser.user.email,
        password,
      });
      if (signInError || !auth.session) return reply(401, { error: "Invalid username or password" });

      if (account.role !== "admin" && !account.starts_at) {
        const startsAt = new Date();
        await admin.from("wallet_accounts").update({
          starts_at: startsAt.toISOString(),
          expires_at: new Date(startsAt.getTime() + Number(account.duration_minutes) * 60000).toISOString(),
        }).eq("user_id", account.user_id).is("starts_at", null);
      }
      const { data: current } = await admin.from("wallet_accounts").select("*")
        .eq("user_id", account.user_id).single();
      if (current.role !== "admin" && current.expires_at && Date.parse(current.expires_at) <= Date.now()) {
        return reply(440, { error: "Account expired" });
      }
      const sessionId = crypto.randomUUID();
      const now = new Date().toISOString();
      const { error: updateError } = await admin.from("wallet_accounts").update({
        active_session_id: sessionId,
        last_login_at: now,
      }).eq("user_id", account.user_id);
      if (updateError) throw updateError;
      const sessionUser = { ...current, last_login_at: now };
      return reply(200, {
        success: true,
        user: publicUser(sessionUser),
        sessionId,
      });
    }

    if (action === "status") {
      const result = await validateSession(body);
      if (result.error) return reply(result.status || 401, { authenticated: false, error: result.error });
      return reply(200, { authenticated: true, user: publicUser(result.account!) });
    }

    if (action === "logout") {
      const result = await validateSession(body);
      if (result.account) {
        await admin.from("wallet_accounts").update({ active_session_id: null })
          .eq("user_id", result.account.user_id).eq("active_session_id", String(body.sessionId));
      }
      return reply(200, { success: true });
    }

    const auth = await validateSession(body, true);
    if (auth.error) return reply(auth.status || 401, { error: auth.error });
    const account = auth.account!;

    if (action === "users.list") {
      const { data, error } = await admin.from("wallet_accounts").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return reply(200, { users: (data || []).map(publicUser) });
    }

    if (action === "users.create") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const duration = Number(body.duration || 0);
      if (!/^[a-zA-Z0-9._]{2,24}$/.test(username)) return reply(400, { error: "Username must be 2-24 chars and use only letters, numbers, dot, underscore" });
      if (password.length < 6) return reply(400, { error: "Password must be at least 6 characters" });
      if (!Number.isFinite(duration) || duration <= 0) return reply(400, { error: "A positive duration is required" });
      if (await accountByUsername(username)) return reply(409, { error: "Username already exists" });
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: `${username.toLowerCase()}@wallet.local`,
        password,
        email_confirm: true,
        app_metadata: { role: "user", username },
      });
      if (createError || !created.user) return reply(400, { error: createError?.message || "Could not create user" });
      const { data: row, error: insertError } = await admin.from("wallet_accounts").insert({
        user_id: created.user.id,
        username,
        role: "user",
        enabled: true,
        duration_minutes: Math.round(duration),
      }).select("*").single();
      if (insertError) {
        await admin.auth.admin.deleteUser(created.user.id);
        throw insertError;
      }
      return reply(200, { success: true, user: publicUser(row) });
    }

    if (action === "users.password") {
      const userId = String(body.userId || "");
      const password = String(body.password || "");
      if (password.length < 6) return reply(400, { error: "Password must be at least 6 characters" });
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return reply(404, { error: error.message });
      await admin.from("wallet_accounts").update({ active_session_id: null }).eq("user_id", userId);
      return reply(200, { success: true });
    }

    if (action === "users.delete") {
      const userId = String(body.userId || "");
      if (userId === account.user_id) return reply(400, { error: "Admin user cannot be deleted" });
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) return reply(404, { error: error.message });
      return reply(200, { success: true });
    }

    if (action === "users.delete-expired") {
      const { data, error } = await admin.from("wallet_accounts").select("user_id,username")
        .neq("role", "admin").not("expires_at", "is", null).lte("expires_at", new Date().toISOString());
      if (error) throw error;
      const deleted = [];
      for (const item of data || []) {
        const result = await admin.auth.admin.deleteUser(item.user_id);
        if (!result.error) deleted.push(item.username);
      }
      return reply(200, { success: true, deletedCount: deleted.length, deletedUsers: deleted.map((username) => ({ username })) });
    }

    if (action === "users.adjust") {
      const userId = String(body.userId || "");
      const delta = Number(body.deltaMinutes || 0);
      if (!Number.isFinite(delta) || delta === 0) return reply(400, { error: "A time adjustment is required" });
      const { data: target, error } = await admin.from("wallet_accounts").select("*").eq("user_id", userId).maybeSingle();
      if (error || !target) return reply(404, { error: "User not found" });
      if (target.role === "admin") return reply(400, { error: "Admin duration cannot be changed" });
      let values: Record<string, unknown>;
      if (!target.expires_at) {
        values = { duration_minutes: Math.max(1, Number(target.duration_minutes) + delta) };
      } else {
        const expiry = new Date(Date.parse(target.expires_at) + delta * 60000);
        if (expiry.getTime() <= Date.now()) {
          values = { expires_at: new Date(Date.now() - 1000).toISOString(), enabled: false, active_session_id: null };
        } else {
          values = { expires_at: expiry.toISOString(), enabled: true };
        }
      }
      const { error: updateError } = await admin.from("wallet_accounts").update(values).eq("user_id", userId);
      if (updateError) throw updateError;
      return reply(200, { success: true, message: delta > 0 ? "Time extended successfully" : "Time reduced successfully" });
    }

    return reply(400, { error: "Unknown action" });
  } catch (error) {
    console.error("wallet-auth failure", error);
    return reply(500, { error: "Supabase request failed" });
  }
}

Deno.serve(handler);
