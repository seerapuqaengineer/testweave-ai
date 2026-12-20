-- ============================================================================
-- TestWeave AI — Real Supabase Demo Admin Account Seed
-- Run this ONCE in Supabase Dashboard -> SQL Editor -> New Query
-- (AFTER running supabase/schema.sql).
--
-- Creates/updates a real Supabase Auth user:
--   Username (typed on /login): admin
--   Mapped Supabase Email:      admin@testweave.ai
--   Password:                   admin
--
-- On first login as admin / admin, TestWeave AI automatically creates and
-- populates the SauceDemo E-Commerce (Demo) project (https://www.saucedemo.com)
-- inside your real Supabase database tables.
-- ============================================================================

create extension if not exists "pgcrypto";

do $$
declare
  v_email constant text := 'admin@testweave.ai';
  v_password constant text := 'admin';
  v_user_id uuid;
  v_encrypted_password text;
begin
  -- bcrypt hash compatible with Supabase Auth (GoTrue).
  -- Note: Inserting via SQL lets us use the 5-character demo password "admin";
  -- GoTrue signInWithPassword verifies existing hashes without blocking login.
  v_encrypted_password := crypt(v_password, gen_salt('bf'));

  select id into v_user_id
  from auth.users
  where lower(email) = lower(v_email)
  limit 1;

  if v_user_id is null then
    v_user_id := gen_random_uuid();

    insert into auth.users (
      instance_id,
      id,
      aud,
      role,
      email,
      encrypted_password,
      email_confirmed_at,
      last_sign_in_at,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at,
      confirmation_token,
      recovery_token,
      email_change_token_new,
      email_change
    ) values (
      '00000000-0000-0000-0000-000000000000',
      v_user_id,
      'authenticated',
      'authenticated',
      v_email,
      v_encrypted_password,
      now(),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"full_name":"Demo Admin","username":"admin","is_demo_admin":true}'::jsonb,
      now(),
      now(),
      '',
      '',
      '',
      ''
    );
  else
    update auth.users
    set
      encrypted_password = v_encrypted_password,
      email_confirmed_at = coalesce(email_confirmed_at, now()),
      raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"provider":"email","providers":["email"]}'::jsonb,
      raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"full_name":"Demo Admin","username":"admin","is_demo_admin":true}'::jsonb,
      confirmation_token = coalesce(confirmation_token, ''),
      recovery_token = coalesce(recovery_token, ''),
      email_change_token_new = coalesce(email_change_token_new, ''),
      email_change = coalesce(email_change, ''),
      updated_at = now()
    where id = v_user_id;
  end if;

  -- Ensure companion email identity exists (required by GoTrue signInWithPassword)
  if not exists (
    select 1
    from auth.identities
    where user_id = v_user_id
      and provider = 'email'
  ) then
    insert into auth.identities (
      id,
      user_id,
      provider_id,
      identity_data,
      provider,
      last_sign_in_at,
      created_at,
      updated_at
    ) values (
      v_user_id,
      v_user_id,
      v_user_id::text,
      jsonb_build_object('sub', v_user_id::text, 'email', v_email, 'email_verified', true),
      'email',
      now(),
      now(),
      now()
    );
  end if;

  -- Ensure profile row exists in public.profiles
  insert into public.profiles (id, full_name, email)
  values (v_user_id, 'Demo Admin', lower(v_email))
  on conflict (id) do update
    set full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
        email = excluded.email,
        updated_at = now();

  raise notice 'Demo admin ready: email=% (login username: admin, password: admin), id=%', v_email, v_user_id;
end $$;
