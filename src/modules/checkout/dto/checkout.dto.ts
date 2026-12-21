import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryArea, PaymentMethod } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { IsBdPhone } from '../../../common/utils/phone.util.js';

export class CheckoutItemDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class DeliveryInfoDto {
  @ApiProperty({ example: 'Ayesha Rahman' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName!: string;

  @ApiProperty({ example: '01712345678' })
  @IsBdPhone()
  phone!: string;

  @ApiPropertyOptional({ example: '01812345678' })
  @IsOptional()
  @IsBdPhone()
  altPhone?: string;

  @ApiPropertyOptional({ example: 'ayesha@example.com' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsEmail()
  email?: string;

  @ApiProperty({ example: 'Dhaka' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  division!: string;

  @ApiProperty({ example: 'Dhaka' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  district!: string;

  @ApiProperty({ example: 'Dhanmondi' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  upazila!: string;

  @ApiPropertyOptional({ example: '1209' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string;

  @ApiProperty({ example: 'House 12, Road 6, Dhanmondi, Dhaka' })
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  fullAddress!: string;

  @ApiProperty({ enum: DeliveryArea, default: DeliveryArea.INSIDE_DHAKA })
  @IsEnum(DeliveryArea)
  deliveryArea!: DeliveryArea;
}

export class MobileBankingDto {
  @ApiProperty({ example: '01712345678' })
  @IsBdPhone()
  senderNumber!: string;

  @ApiProperty({ example: 'BK98234109' })
  @IsString()
  @MinLength(4)
  @MaxLength(60)
  transactionId!: string;
}

export class CheckoutSummaryDto {
  @ApiPropertyOptional({ type: [CheckoutItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CheckoutItemDto)
  items?: CheckoutItemDto[];

  @ApiProperty({ enum: DeliveryArea, default: DeliveryArea.INSIDE_DHAKA })
  @IsEnum(DeliveryArea)
  deliveryArea!: DeliveryArea;

  @ApiPropertyOptional({ example: 'Dhaka' })
  @IsOptional()
  @IsString()
  district?: string;

  @ApiPropertyOptional({ example: 'TREASURE10' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  couponCode?: string;
}

export class ConfirmCheckoutDto {
  @ApiPropertyOptional({ type: [CheckoutItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CheckoutItemDto)
  items?: CheckoutItemDto[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  useCart?: boolean;

  @ApiProperty({ type: DeliveryInfoDto })
  @ValidateNested()
  @Type(() => DeliveryInfoDto)
  deliveryInfo!: DeliveryInfoDto;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  saveAddress?: boolean;

  @ApiPropertyOptional({ example: 'Home' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  addressLabel?: string;

  @ApiProperty({ enum: PaymentMethod })
  @IsEnum(PaymentMethod)
  paymentMethod!: PaymentMethod;

  @ApiPropertyOptional({ type: MobileBankingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MobileBankingDto)
  mobileBanking?: MobileBankingDto;

  @ApiPropertyOptional({ example: 'TREASURE10' })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  couponCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  orderNotes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}
