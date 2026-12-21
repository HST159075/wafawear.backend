import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TicketStatus } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto.js';

export class CreateSupportTicketDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @ApiProperty({ example: 'Order Inquiry' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  category!: string;

  @ApiProperty({ example: 'Requesting delivery update' })
  @IsString()
  @MinLength(4)
  @MaxLength(150)
  subject!: string;

  @ApiProperty({ example: 'Could you share expected courier dispatch time?' })
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  message!: string;
}

export class ReplySupportTicketDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  message!: string;
}

export class QuerySupportTicketsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: TicketStatus })
  @IsOptional()
  @IsEnum(TicketStatus)
  status?: TicketStatus;
}

export class UpdateTicketStatusDto {
  @ApiProperty({ enum: TicketStatus })
  @IsEnum(TicketStatus)
  status!: TicketStatus;
}
