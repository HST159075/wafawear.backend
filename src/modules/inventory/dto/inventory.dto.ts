import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InventoryTxType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto.js';

export class QueryInventoryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: ['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK'] })
  @IsOptional()
  @IsString()
  stockStatus?: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
}

export class AdjustInventoryDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({
    description: 'Signed delta (e.g. +20 to restock, -2 for damaged stock)',
    example: 15,
  })
  @Type(() => Number)
  @IsInt()
  quantityDelta!: number;

  @ApiPropertyOptional({
    enum: [
      InventoryTxType.RESTOCK,
      InventoryTxType.ADJUSTMENT,
      InventoryTxType.RETURN_RESTORE,
    ],
    default: InventoryTxType.ADJUSTMENT,
  })
  @IsOptional()
  @IsEnum(InventoryTxType)
  type?: InventoryTxType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;
}
