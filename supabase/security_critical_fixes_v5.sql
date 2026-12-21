-- =====================================================================
-- Manafeth v5.0 — critical security fixes (apply manually in Supabase SQL
-- editor AFTER reviewing; see SECURITY_FIXES.md for the rollout order).
--
-- Fixes C2: manafeth_upsert_account previously accepted a missing session
-- token and treated the caller as a full admin, and created new accounts
-- with a hard-coded default password. This version FAILS CLOSED:
--   * a valid server session token (p_token) is mandatory;
--   * the default is "not an admin";
--   * creating an account without an explicit password is rejected;
--   * a non-admin may only change their own username/password and cannot
--     change their own account status;
--   * new passwords must be at least 8 characters (bcrypt cost 12).
-- Idempotent: safe to run more than once. Requires evaluations_v3.sql and
-- hardening_diagnostics_v4.sql (for _eval_me / _ops_emp_* helpers).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create or replace function public.manafeth_upsert_account(
  p_employee_id text,
  p_username text,
  p_password text default null,
  p_status text default 'نشط',
  p_actor text default 'system',
  p_token text default null
)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_me public.manafeth_eval_access;
  v_clean_user text := trim(coalesce(p_username, ''));
  v_existing public.manafeth_ops_accounts%rowtype;
  v_conflict text;
  v_is_admin boolean := false;
  v_is_self boolean := false;
  v_status text;
begin
  -- Fail closed: no token, no account management. Ever.
  if p_token is null or trim(p_token) = '' then
    return jsonb_build_object('ok', false, 'message', 'يلزم تسجيل الدخول لإدارة الحسابات.');
  end if;

  -- Raises on an invalid/expired/revoked session or a disabled account.
  v_me := public._eval_me(p_token);
  v_is_admin := v_me.can_manage or public._ops_emp_is_full_admin(v_me.employee_id);
  v_is_self := (v_me.employee_id = p_employee_id);

  if not (v_is_admin
          or v_is_self
          or public._ops_emp_has_perm(v_me.employee_id, 'edit_employees')
          or public._ops_emp_has_perm(v_me.employee_id, 'create_employee')
          or public._ops_emp_has_perm(v_me.employee_id, 'manage_permissions')) then
    return jsonb_build_object('ok', false, 'message', 'ليست لديك صلاحية إدارة حسابات الموظفين.');
  end if;
  if (not v_is_admin) and (not v_is_self) and public._ops_emp_is_full_admin(p_employee_id) then
    return jsonb_build_object('ok', false, 'message', 'لا يمكن تعديل حساب مدير النظام إلا من مدير النظام نفسه.');
  end if;

  if v_clean_user = '' then
    return jsonb_build_object('ok', false, 'message', 'اسم المستخدم مطلوب.');
  end if;
  if p_password is not null and trim(p_password) <> '' and length(p_password) < 8 then
    return jsonb_build_object('ok', false, 'message', 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.');
  end if;

  select employee_id into v_conflict from public.manafeth_ops_accounts
   where lower(username) = lower(v_clean_user) and employee_id <> p_employee_id limit 1;
  if v_conflict is not null then
    return jsonb_build_object('ok', false, 'message', 'اسم المستخدم مسجل مسبقًا لموظف آخر.');
  end if;

  select * into v_existing from public.manafeth_ops_accounts where employee_id = p_employee_id;
  if found then
    -- Self-service cannot change account status; only managers can.
    v_status := case when v_is_self and not v_is_admin
                     then v_existing.account_status
                     else coalesce(p_status, v_existing.account_status) end;
    update public.manafeth_ops_accounts set
      username = v_clean_user,
      password_secret = case when p_password is not null and trim(p_password) <> ''
                             then extensions.crypt(p_password, extensions.gen_salt('bf', 12))
                             else v_existing.password_secret end,
      account_status = v_status,
      updated_by = coalesce(v_me.full_name, v_me.employee_id), updated_at = now()
    where employee_id = p_employee_id;
  else
    -- No default password: creating an account requires an explicit one,
    -- and only a manager (not self-service) may create accounts.
    if v_is_self and not v_is_admin then
      return jsonb_build_object('ok', false, 'message', 'إنشاء الحسابات متاح لمدير النظام فقط.');
    end if;
    if p_password is null or trim(p_password) = '' then
      return jsonb_build_object('ok', false, 'message', 'يلزم تعيين كلمة مرور صريحة عند إنشاء حساب جديد.');
    end if;
    v_status := coalesce(p_status, 'نشط');
    insert into public.manafeth_ops_accounts(employee_id, username, password_secret, account_status, updated_by, updated_at)
    values (p_employee_id, v_clean_user, extensions.crypt(p_password, extensions.gen_salt('bf', 12)),
            v_status, coalesce(v_me.full_name, v_me.employee_id), now());
  end if;

  if v_status <> 'نشط' then
    update public.manafeth_ops_sessions set revoked = true where employee_id = p_employee_id;
  end if;
  return jsonb_build_object('ok', true, 'employeeId', p_employee_id, 'username', v_clean_user,
                            'accountStatus', v_status);
end $$;

-- The client connects with the anon key and passes the session token as a
-- parameter, so EXECUTE stays granted; the token check above is the gate.
grant execute on function public.manafeth_upsert_account(text, text, text, text, text, text) to anon, authenticated;
revoke all on public.manafeth_ops_accounts from anon, authenticated;

-- Safe numeric cast in diagnostics ingestion (one bad event must not fail
-- the whole batch).
create or replace function public.manafeth_diag_log(p_events jsonb, p_token text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_el jsonb; v_n int := 0; v_emp text := null; v_role text := null; v_verified boolean := false;
  v_me public.manafeth_eval_access;
begin
  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    return jsonb_build_object('ok', false);
  end if;
  if (select count(*) from public.manafeth_diag_events where created_at > now() - interval '10 minutes') > 600 then
    return jsonb_build_object('ok', false, 'throttled', true);
  end if;
  if p_token is not null then
    begin
      v_me := public._eval_me(p_token);
      v_emp := v_me.employee_id; v_role := v_me.role_key; v_verified := true;
    exception when others then v_emp := null;
    end;
  end if;
  for v_el in select * from jsonb_array_elements(p_events) loop
    exit when v_n >= 20;
    insert into public.manafeth_diag_events(kind, route, message, stack, component, employee_id, role_key, verified,
                                            app_version, user_agent, viewport, occurrences)
    values (left(coalesce(v_el->>'kind','error'), 40), left(v_el->>'route', 80), left(v_el->>'message', 400),
            left(v_el->>'stack', 2500), left(v_el->>'component', 1200),
            coalesce(v_emp, left(v_el->>'employeeId', 40)), coalesce(v_role, left(v_el->>'role', 40)), v_verified,
            left(v_el->>'appVersion', 20), left(v_el->>'userAgent', 200), left(v_el->>'viewport', 20),
            greatest(1, least(case when (v_el->>'count') ~ '^[0-9]+$'
                                   then (v_el->>'count')::int else 1 end, 1000)));
    v_n := v_n + 1;
  end loop;
  delete from public.manafeth_diag_events where created_at < now() - interval '45 days';
  return jsonb_build_object('ok', true, 'stored', v_n);
end $$;

grant execute on function public.manafeth_diag_log(jsonb, text) to anon, authenticated;
