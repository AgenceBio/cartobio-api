ALTER TABLE "cartobio"."parcellaires" ALTER COLUMN "numero_bio" SET DATA TYPE varchar USING "numero_bio"::varchar;--> statement-breakpoint
ALTER TABLE "cartobio"."operateurs_consultes" ALTER COLUMN "numero_bio" SET DATA TYPE varchar USING "numero_bio"::varchar;--> statement-breakpoint
ALTER TABLE "cartobio"."operateurs_epingles" ALTER COLUMN "numero_bio" SET DATA TYPE varchar USING "numero_bio"::varchar;--> statement-breakpoint
ALTER TABLE "cartobio"."empreintes_pdf" ALTER COLUMN "numero_bio" SET DATA TYPE varchar USING "numero_bio"::varchar;