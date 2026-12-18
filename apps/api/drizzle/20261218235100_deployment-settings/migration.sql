CREATE TABLE "deployment_settings" (
	"singleton" boolean PRIMARY KEY DEFAULT true,
	"users_can_create_organizations" boolean DEFAULT true NOT NULL,
	CONSTRAINT "deployment_settings_singleton" CHECK ("singleton")
);
