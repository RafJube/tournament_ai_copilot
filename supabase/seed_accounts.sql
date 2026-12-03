-- seed_accounts.sql — LOCAL / DEV ONLY. Never run against production.
-- Creates the 3 demo accounts (admin, organizer, team manager). Run once; then run seed_tournament.sql.
-- The password below is a dev-only value for the 3 demo accounts; do not reuse it anywhere.

do $$
declare
  v_pw constant text := 'gAeiTi8y3c1GOdqEkuNR';
  v_users constant text[][] := array[
    ['00000000-0000-0000-0000-00000000a001', 'admin@demo.test',     'Admin Demo'],
    ['00000000-0000-0000-0000-00000000a002', 'organizer@demo.test', 'Organisateur Demo'],
    ['00000000-0000-0000-0000-00000000a003', 'manager@demo.test',   'Responsable Demo']
  ];
  i int;
begin
  for i in 1 .. array_length(v_users, 1) loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new
    ) values (
      '00000000-0000-0000-0000-000000000000', v_users[i][1]::uuid, 'authenticated', 'authenticated',
      v_users[i][2], extensions.crypt(v_pw, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', jsonb_build_object('display_name', v_users[i][3]),
      now(), now(), '', '', '', ''
    );
    insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
    values (
      gen_random_uuid(), v_users[i][1]::uuid,
      jsonb_build_object('sub', v_users[i][1], 'email', v_users[i][2], 'email_verified', true),
      'email', v_users[i][1], now(), now(), now()
    );
  end loop;
end
$$;

update public.profiles set is_platform_admin = true where id = '00000000-0000-0000-0000-00000000a001';
