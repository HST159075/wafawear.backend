import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RequireRecentAuth } from '../../common/decorators/recent-auth.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  AdminUpdatePaymentStatusDto,
  InitiatePaymentDto,
  PaymentWebhookDto,
  VerifyPaymentDto,
} from './dto/payments.dto.js';
import { PaymentsService } from './payments.service.js';

@ApiTags('Payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Public()
  @Get('methods')
  @ApiOperation({ summary: 'List supported payment methods and sandbox flags' })
  methods() {
    return this.paymentsService.getAvailableMethods();
  }

  @ApiBearerAuth()
  @Post('initiate')
  @ApiOperation({ summary: 'Initiate payment for an owned pending order' })
  initiate(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: InitiatePaymentDto,
  ) {
    return this.paymentsService.initiatePayment(user, dto);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('verify')
  @ApiOperation({ summary: 'Submit or verify payment transaction reference' })
  verify(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: VerifyPaymentDto,
  ) {
    return this.paymentsService.verifyCustomerPayment(user, dto);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post(':orderId/retry')
  @ApiOperation({ summary: 'Retry payment for an unpaid order' })
  retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
  ) {
    return this.paymentsService.retryFailedPayment(user, orderId);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('webhook/:provider')
  @ApiOperation({ summary: 'Payment gateway callback / webhook receiver' })
  webhook(
    @Param('provider') provider: string,
    @Body() payload: PaymentWebhookDto,
    @Headers('x-webhook-secret') webhookSecret?: string,
  ) {
    return this.paymentsService.handleWebhook(provider, payload, webhookSecret);
  }
}

@ApiTags('Admin Payments')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/payments')
export class AdminPaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Patch(':paymentId/status')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Mark COD collected or reconcile payment status' })
  updateStatus(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('paymentId', new ParseUUIDPipe()) paymentId: string,
    @Body() dto: AdminUpdatePaymentStatusDto,
  ) {
    return this.paymentsService.adminUpdatePaymentStatus(admin, paymentId, dto);
  }
}
