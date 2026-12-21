import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DeliveryArea } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsBdPhone } from '../../../common/utils/phone.util.js';

export class CreateAddressDto {
  @ApiProperty({ example: 'Home' })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  label!: string;

  @ApiProperty({ example: 'Elena Rostova' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  recipientName!: string;

  @ApiProperty({ example: '01712345678' })
  @IsBdPhone()
  phone!: string;

  @ApiPropertyOptional({ example: '01812345678' })
  @IsOptional()
  @IsBdPhone()
  altPhone?: string;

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

  @ApiProperty({ example: 'Gulshan' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  upazila!: string;

  @ApiPropertyOptional({ example: '1212' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string;

  @ApiProperty({ example: 'House 24, Road 11, Gulshan 2, Dhaka' })
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  fullAddress!: string;

  @ApiPropertyOptional({ enum: DeliveryArea, default: DeliveryArea.INSIDE_DHAKA })
  @IsOptional()
  @IsEnum(DeliveryArea)
  deliveryArea?: DeliveryArea;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateAddressDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  label?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  recipientName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBdPhone()
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBdPhone()
  altPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  division?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  district?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  upazila?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  fullAddress?: string;

  @ApiPropertyOptional({ enum: DeliveryArea })
  @IsOptional()
  @IsEnum(DeliveryArea)
  deliveryArea?: DeliveryArea;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
