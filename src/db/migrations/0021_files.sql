CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_path" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"source_version" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_tenant_path_unique" UNIQUE("tenant_id","storage_path"),
	CONSTRAINT "files_entity_type_check" CHECK ("files"."entity_type" in ('request')),
	CONSTRAINT "files_kind_check" CHECK ("files"."kind" in ('pdf','attachment','import')),
	CONSTRAINT "files_storage_path_check" CHECK ("files"."storage_path" ~ '^[a-z0-9][a-z0-9/._-]*$' and position('..' in "files"."storage_path") = 0 and position('//' in "files"."storage_path") = 0 and right("files"."storage_path", 1) <> '/'),
	CONSTRAINT "files_size_bytes_check" CHECK ("files"."size_bytes" > 0),
	CONSTRAINT "files_source_version_check" CHECK ("files"."source_version" is null or "files"."source_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "files_tenant_entity_idx" ON "files" USING btree ("tenant_id","entity_type","entity_id","created_at");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "files" AS PERMISSIVE FOR ALL TO "app_user" USING ("files"."tenant_id" = (select app.current_tenant_id())) WITH CHECK ("files"."tenant_id" = (select app.current_tenant_id()));