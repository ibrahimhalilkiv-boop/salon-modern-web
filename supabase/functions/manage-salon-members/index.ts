import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};
const reply = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers });
const normalizeUsername = (value: unknown) => {
  const username = String(value ?? "").trim().toLocaleLowerCase("tr-TR")
    .replace(/[Ã§Ã‡]/g, "c").replace(/[ÄŸÄ]/g, "g").replace(/[Ä±Ä°]/g, "i")
    .replace(/[Ã¶Ã–]/g, "o").replace(/[ÅŸÅ]/g, "s").replace(/[Ã¼Ãœ]/g, "u")
    .replace(/\s+/g, ".").replace(/[^a-z0-9._-]/g, "").replace(/\.{2,}/g, ".");
  return /^[a-z0-9._-]{3,40}$/.test(username) ? username : null;
};
const validRole = (value: unknown) => value === "manager" || value === "employee" ? value : null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ error: "YÃ¶ntem desteklenmiyor." }, 405);
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return reply({ error: "Oturum sÃ¼resi dolmuÅŸ. Yeniden giriÅŸ yapÄ±n." }, 401);
  const { data: manager } = await admin.from("profiles").select("id,role,active").eq("id", authData.user.id).maybeSingle();
  if (!manager || manager.role !== "manager" || !manager.active) return reply({ error: "Bu iÅŸlem iÃ§in yÃ¶netici yetkisi gerekir." }, 403);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply({ error: "GeÃ§ersiz istek." }, 400); }

  if (body.action === "list_emails") {
    const profiles = await admin.from("profiles").select("id,username,full_name,role,active")
      .is("deleted_at", null).neq("username", "salon.modern").order("full_name");
    if (profiles.error) return reply({ error: "Personel listesi yüklenemedi." }, 500);
    const users = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (users.error) return reply({ error: "Giriş adresleri yüklenemedi." }, 500);
    const emailById = new Map((users.data.users || []).map((user) => [user.id, user.email || ""]));
    return reply({ members: (profiles.data || []).map((person) => ({ ...person,
      email: (emailById.get(person.id) || "").endsWith("@salon-modern.local") ? "" : emailById.get(person.id) || "" })) });
  }

  if (body.action === "create") {
    const username = normalizeUsername(body.username);
    const email = String(body.email ?? "").trim().toLowerCase();
    const fullName = String(body.full_name ?? "").trim();
    const password = String(body.password ?? "");
    const role = validRole(body.role);
    const commission = Number(body.commission_pct ?? 0);
    if (!username || (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith("@salon-modern.local"))) || fullName.length < 2 || fullName.length > 100 || password.length < 8 || !role || commission < 0 || commission > 100) {
      return reply({ error: "Ad, kullanÄ±cÄ± adÄ± ve en az 8 karakterlik ÅŸifreyi kontrol edin." }, 400);
    }
    const { data: existing } = await admin.from("profiles").select("id,active,deleted_at").eq("username", username).maybeSingle();
    if (existing?.active) return reply({ error: "Bu kullanÄ±cÄ± adÄ± zaten aktif bir Ã§alÄ±ÅŸana ait." }, 409);
    if (existing && !existing.active && !existing.deleted_at) {
      const authUpdate = await admin.auth.admin.updateUserById(existing.id, {
        password, ...(email ? { email } : {}), email_confirm: true, user_metadata: { username, full_name: fullName },
      });
      if (authUpdate.error) return reply({ error: "Eski Ã§alÄ±ÅŸan hesabÄ± yeniden aÃ§Ä±lamadÄ±." }, 400);
      const restored = await admin.from("profiles").update({ full_name: fullName, role, commission_pct: commission, active: true })
        .eq("id", existing.id).select("id,username,full_name,role,commission_pct,active").single();
      if (restored.error) return reply({ error: "Ã‡alÄ±ÅŸan profili yeniden etkinleÅŸtirilemedi." }, 400);
      return reply({ member: restored.data, restored: true });
    }
    const created = await admin.auth.admin.createUser({
      email: email || `${username}@salon-modern.local`, password, email_confirm: true,
      user_metadata: { username, full_name: fullName },
    });
    if (created.error || !created.data.user) {
      const duplicate = created.error?.message?.toLowerCase().includes("already");
      return reply({ error: duplicate ? "Bu kullanÄ±cÄ± adÄ± daha Ã¶nce kullanÄ±lmÄ±ÅŸ. FarklÄ± bir kullanÄ±cÄ± adÄ± seÃ§in." : created.error?.message ?? "Ã‡alÄ±ÅŸan hesabÄ± oluÅŸturulamadÄ±." }, 400);
    }
    const member = await admin.from("profiles").update({ role, commission_pct: commission, active: true })
      .eq("id", created.data.user.id).select("id,username,full_name,role,commission_pct,active").single();
    if (member.error) {
      await admin.auth.admin.deleteUser(created.data.user.id);
      return reply({ error: "Ã‡alÄ±ÅŸan profili kaydedilemedi." }, 500);
    }
    return reply({ member: member.data }, 201);
  }

  const id = String(body.id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return reply({ error: "GeÃ§ersiz kullanÄ±cÄ±." }, 400);
  const { data: target } = await admin.from("profiles").select("id,username,role,active,deleted_at").eq("id", id).maybeSingle();
  if (target?.deleted_at) return reply({ error: "Bu çalışan zaten kalıcı olarak silinmiş." }, 410);
  if (!target) return reply({ error: "KullanÄ±cÄ± bulunamadÄ±." }, 404);
  if (body.action === "set_email") {
    const email = String(body.email ?? "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith("@salon-modern.local"))
      return reply({ error: "Geçerli ve erişilebilir bir e-posta adresi girin." }, 400);
    const changed = await admin.auth.admin.updateUserById(id, { email, email_confirm: true });
    if (changed.error) return reply({ error: changed.error.message || "E-posta güncellenemedi." }, 409);
    return reply({ updated: true, email });
  }
  if (body.action === "update") {
    const fullName = String(body.full_name ?? "").trim(), role = validRole(body.role);
    const commission = Number(body.commission_pct), active = Boolean(body.active), password = String(body.password ?? "");
    const phone = String(body.contact_phone ?? "").trim(), color = String(body.calendar_color ?? "#9c8062").trim();
    if (fullName.length < 2 || !role || !Number.isFinite(commission) || commission < 0 || commission > 100 || (password && password.length < 8) || phone.length > 30 || !/^#[0-9a-fA-F]{6}$/.test(color)) return reply({ error: "GÃ¼ncelleme bilgilerini kontrol edin." }, 400);
    if (target.role === "manager" && target.active && (!active || role !== "manager")) {
      const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "manager").eq("active", true).neq("id", id);
      if ((count ?? 0) === 0) return reply({ error: "Son aktif yÃ¶netici pasifleÅŸtirilemez." }, 400);
    }
    const updated = await admin.from("profiles").update({ full_name: fullName, role, commission_pct: commission, active, contact_phone: phone, calendar_color: color })
      .eq("id", id).select("id,username,full_name,role,commission_pct,active").single();
    if (updated.error) return reply({ error: "KullanÄ±cÄ± gÃ¼ncellenemedi." }, 400);
    if (password) {
      const passwordResult = await admin.auth.admin.updateUserById(id, { password });
      if (passwordResult.error) return reply({ error: "Profil kaydedildi; ÅŸifre deÄŸiÅŸtirilemedi." }, 500);
    }
    return reply({ member: updated.data });
  }
  if (body.action === "permanent_delete") {
    if (id === authData.user.id) return reply({ error: "Kendi hesabınızı silemezsiniz." }, 400);
    if (target.username === "salon.modern") return reply({ error: "Sistem hesabı silinemez." }, 400);
    if (target.role === "manager" && target.active) {
      const { count, error } = await admin.from("profiles").select("id", { count: "exact", head: true })
        .eq("role", "manager").eq("active", true).is("deleted_at", null).neq("id", id);
      if (error) return reply({ error: "Yönetici sayısı kontrol edilemedi." }, 500);
      if ((count ?? 0) === 0) return reply({ error: "Son aktif yönetici silinemez." }, 400);
    }
    const upcoming = await admin.from("appointments").select("id", { count: "exact", head: true })
      .eq("employee_id", id).gte("scheduled_at", new Date().toISOString()).in("status", ["scheduled", "confirmed"]);
    if (upcoming.error) return reply({ error: "Gelecek randevular kontrol edilemedi." }, 500);
    if ((upcoming.count ?? 0) > 0) return reply({ error: "Bu çalışanın gelecek randevuları var. Önce onları başka bir çalışana aktarın veya iptal edin." }, 409);
    const requests = await admin.from("online_booking_requests").select("id", { count: "exact", head: true })
      .eq("employee_id", id).eq("status", "pending");
    if (requests.error) return reply({ error: "Online randevu talepleri kontrol edilemedi." }, 500);
    if ((requests.count ?? 0) > 0) return reply({ error: "Bu çalışana ait bekleyen online randevu taleplerini önce sonuçlandırın." }, 409);

    const disabled = await admin.from("profiles").update({ active: false }).eq("id", id);
    if (disabled.error) return reply({ error: "Çalışan hesabı kapatılamadı." }, 500);
    const metadata = await admin.auth.admin.updateUserById(id, { user_metadata: {} });
    if (metadata.error) return reply({ error: "Çalışan hesabının kişisel bilgileri temizlenemedi." }, 500);
    // Auth soft deletion is irreversible and retains the id used by historical records.
    const deleted = await admin.auth.admin.deleteUser(id, true);
    if (deleted.error) return reply({ error: `Çalışan hesabı silinemedi: ${deleted.error.message}` }, 500);
    const cleanup = await Promise.all([
      admin.from("staff_work_hours").delete().eq("employee_id", id),
      admin.from("staff_service_assignments").delete().eq("employee_id", id),
      admin.from("closed_time_slots").delete().eq("employee_id", id).gte("starts_at", new Date().toISOString()),
      admin.from("push_devices").delete().eq("user_id", id),
      admin.from("web_push_subscriptions").delete().eq("user_id", id),
    ]);
    if (cleanup.some((result) => result.error)) return reply({ error: "Hesap silindi, ancak çalışan takvimi temizlenemedi. Destek ekibine bildirin." }, 500);
    const anonymized = await admin.from("profiles").update({
      username: `deleted.${id.replaceAll("-", "")}`, full_name: "Silinmiş çalışan", contact_phone: "",
      active: false, commission_pct: 0, can_manage_all_appointments: false,
      calendar_color: null, deleted_at: new Date().toISOString(),
    }).eq("id", id).is("deleted_at", null).select("id").single();
    if (anonymized.error) return reply({ error: "Hesap silindi, ancak profil temizlenemedi. Destek ekibine bildirin." }, 500);
    return reply({ ok: true });
  }
  if (body.action === "deactivate") {
    if (id === authData.user.id) return reply({ error: "Kendi hesabÄ±nÄ±zÄ± pasifleÅŸtiremezsiniz." }, 400);
    if (target.role === "manager" && target.active) {
      const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "manager").eq("active", true).neq("id", id);
      if ((count ?? 0) === 0) return reply({ error: "Son aktif yÃ¶netici pasifleÅŸtirilemez." }, 400);
    }
    const result = await admin.from("profiles").update({ active: false }).eq("id", id);
    if (result.error) return reply({ error: "Ã‡alÄ±ÅŸan pasifleÅŸtirilemedi." }, 400);
    return reply({ ok: true });
  }
  return reply({ error: "Bilinmeyen iÅŸlem." }, 400);
});
