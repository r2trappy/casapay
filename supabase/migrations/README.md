# Migrations: read before running anything

`20261116000000_migrate_auth_to_supabase.sql` is DESTRUCTIVE. It truncates payments, room_requests, withdrawals, rooms, properties, tenants and landlords. It has already been applied to the live database. Never run it again on a database that holds real data, and never replay the whole folder against one.

To build a fresh database from this folder, apply the migrations in order. Everything from `20261116000000` onwards is safe on an empty database, but the file above will wipe any data that exists at that point.

Migrations after it are non-destructive.
