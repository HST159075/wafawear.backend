-- AlterTable
ALTER TABLE "product_images" ADD COLUMN     "asset_id" TEXT,
ADD COLUMN     "bytes" INTEGER,
ADD COLUMN     "format" TEXT,
ADD COLUMN     "height" INTEGER,
ADD COLUMN     "public_id" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "width" INTEGER;

-- CreateIndex
CREATE INDEX "product_images_public_id_idx" ON "product_images"("public_id");
