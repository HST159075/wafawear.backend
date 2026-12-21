import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryArea } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class AddCartItemDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity?: number;
}

export class UpdateCartItemDto {
  @ApiProperty({ minimum: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quantity!: number;
}

export class ApplyCartCouponDto {
  @ApiProperty({ example: 'TREASURE10' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  code!: string;
}

export class MergeCartDto {
  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(120)
  guestToken!: string;
}

export class QueryCartDto {
  @ApiPropertyOptional({ enum: DeliveryArea, default: DeliveryArea.INSIDE_DHAKA })
  @IsOptional()
  @IsEnum(DeliveryArea)
  deliveryArea?: DeliveryArea;
}
