-- The roles a Supabase project already has.
create role anon nologin;
create role authenticated nologin;
create role authenticator login password 'test-only' noinherit;
grant anon, authenticated to authenticator;
grant usage on schema public to anon, authenticated;
-- And, as on Supabase, every new table is open to them until the schema takes rights back.
alter default privileges in schema public grant all on tables to anon, authenticated;
