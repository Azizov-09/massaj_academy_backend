-- Execute as the database owner after migrations. Supply the role's password
-- out of band via your secret manager; no literal password belongs in this file.
CREATE ROLE academy_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT CONNECT ON DATABASE academy TO academy_runtime;
GRANT USAGE ON SCHEMA public TO academy_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO academy_runtime;
REVOKE ALL ON TABLE public._prisma_migrations FROM academy_runtime;
REVOKE UPDATE, DELETE ON TABLE public."AuditLog" FROM academy_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO academy_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
