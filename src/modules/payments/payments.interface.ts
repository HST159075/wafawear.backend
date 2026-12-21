import { PaymentMethod, PaymentStatus } from '@prisma/client';

export interface GatewayInitiationInput {
  paymentId: string;
  orderNumber: string;
  amount: number;
  method: PaymentMethod;
  senderPhone?: string | null;
  transactionId?: string | null;
}

export interface GatewayInitiationResult {
  isSandbox: boolean;
  status: PaymentStatus;
  providerRef: string;
  instructions: string;
  rawPayload: Record<string, unknown>;
}

export interface GatewayVerificationResult {
  isSandbox: boolean;
  verified: boolean;
  status: PaymentStatus;
  message: string;
  rawPayload: Record<string, unknown>;
}

export interface PaymentProviderAdapter {
  readonly method: PaymentMethod;
  isLiveConfigured(): boolean;
  initiate(input: GatewayInitiationInput): Promise<GatewayInitiationResult>;
  verify(input: {
    paymentId: string;
    transactionId?: string | null;
    amount: number;
  }): Promise<GatewayVerificationResult>;
}
