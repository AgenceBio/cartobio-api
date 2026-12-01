CREATE TABLE "cartobio"."empreintes_pdf" (
	"hash" varchar(64) PRIMARY KEY,
	"record_id" uuid NOT NULL,
	"numero_bio" bigint NOT NULL,
	"type" "cartobio"."production_attestation_type" NOT NULL,
	"path" varchar(1024) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "empreintes_pdf_record_id_type_idx" ON "cartobio"."empreintes_pdf" ("record_id","type","created_at");