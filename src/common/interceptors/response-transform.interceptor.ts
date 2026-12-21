import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import type {
  ApiSuccessResponse,
  PaginationMeta,
} from '../interfaces/api-response.interface.js';
import type { RequestWithId } from '../middleware/request-id.middleware.js';

interface PaginatedPayload<T> {
  items: T[];
  meta: PaginationMeta;
  message?: string;
}

function isPaginatedPayload<T>(val: unknown): val is PaginatedPayload<T> {
  return (
    typeof val === 'object' &&
    val !== null &&
    'items' in val &&
    'meta' in val &&
    Array.isArray((val as PaginatedPayload<T>).items)
  );
}

@Injectable()
export class ResponseTransformInterceptor<T> implements NestInterceptor<
  T,
  ApiSuccessResponse<T | T[]>
> {
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessResponse<T | T[]>> {
    const request = context.switchToHttp().getRequest<RequestWithId>();

    return next.handle().pipe(
      map((payload) => {
        if (
          typeof payload === 'object' &&
          payload !== null &&
          'success' in payload
        ) {
          return payload as unknown as ApiSuccessResponse<T | T[]>;
        }

        if (isPaginatedPayload<T>(payload)) {
          return {
            success: true,
            message: payload.message ?? 'Request successful',
            data: payload.items,
            meta: payload.meta,
            requestId: request.requestId,
          };
        }

        return {
          success: true,
          message: 'Request successful',
          data: payload,
          requestId: request.requestId,
        };
      }),
    );
  }
}
