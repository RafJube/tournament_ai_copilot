-- seed_accounts.sql — LOCAL / DEV ONLY. Never run against production.
-- Creates the 3 demo accounts (admin, organizer, team manager). Run once; then run seed_tournament.sql.
-- The password of the 3 demo accounts is NOT in this file (the repository is public). Before running it, in the SAME session
-- (same SQL editor run, or the same psql connection), set it with a value of your own, at least 12 characters, never reused elsewhere:
--     select set_config('seed.demo_password', '<your password>', false);
-- The script stops with a clear message if it is missing or too short. Never commit the value.

do $$
declare
  v_pw constant text := current_setting('seed.demo_password', true);
  v_users constant text[][] := array[
    ['00000000-0000-0000-0000-00000000a001', 'admin@demo.test',     'Admin Demo'],
    ['00000000-0000-0000-0000-00000000a002', 'organizer@demo.test', 'Organisateur Demo'],
    ['00000000-0000-0000-0000-00000000a003', 'manager@demo.test',   'Responsable Demo']
  ];
  i int;
begin
  if v_pw is null or length(v_pw) < 12 then
    raise exception 'Mot de passe manquant ou trop court : exécutez d''abord  select set_config(''seed.demo_password'', ''<mot de passe de 12 caractères minimum>'', false);  dans la même session.';
  end if;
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
