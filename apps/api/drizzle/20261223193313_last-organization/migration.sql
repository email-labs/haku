ALTER TABLE "users" ADD COLUMN "last_organization_id" text;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_last_organization_id_organizations_id_fkey" FOREIGN KEY ("last_organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL;--> statement-breakpoint
UPDATE "users" SET "last_organization_id" = latest."active_organization_id"
FROM (
  SELECT DISTINCT ON ("user_id") "user_id", "active_organization_id"
  FROM "sessions"
  WHERE "active_organization_id" IS NOT NULL
  ORDER BY "user_id", "updated_at" DESC
) AS latest
WHERE latest."user_id" = "users"."id";
--> statement-breakpoint
CREATE FUNCTION public.remember_last_organization() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    UPDATE public.users SET last_organization_id = NEW.active_organization_id
    WHERE id = NEW.user_id;
    RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Without a value, the Organization was deleted, which clears the User's own column too.
CREATE TRIGGER remember_last_organization
AFTER UPDATE OF active_organization_id ON public.sessions
FOR EACH ROW WHEN (NEW.active_organization_id IS NOT NULL)
EXECUTE FUNCTION public.remember_last_organization();
