import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ERROR_CODES } from '../constants/error-codes.js';
import type { ApiErrorResponse } from '../interfaces/api-response.interface.js';
import type { RequestWithId } from '../middleware/request-id.middleware.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithId>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'An unexpected server error occurred.';
    let errorCode: string = ERROR_CODES.INTERNAL_ERROR;
    let errors: unknown[] | undefined;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const resObj = exceptionResponse as Record<string, unknown>;
        if (Array.isArray(resObj.message)) {
          message = 'Validation failed';
          errors = resObj.message;
          errorCode = ERROR_CODES.VALIDATION_ERROR;
        } else if (typeof resObj.message === 'string') {
          message = resObj.message;
        }
        if (typeof resObj.errorCode === 'string') {
          errorCode = resObj.errorCode;
        }
      }

      if (errorCode === ERROR_CODES.INTERNAL_ERROR) {
        if (statusCode === HttpStatus.BAD_REQUEST) {
          errorCode = ERROR_CODES.BAD_REQUEST;
        } else if (statusCode === HttpStatus.UNAUTHORIZED) {
          errorCode = ERROR_CODES.UNAUTHORIZED;
        } else if (statusCode === HttpStatus.FORBIDDEN) {
          errorCode = ERROR_CODES.FORBIDDEN;
        } else if (statusCode === HttpStatus.NOT_FOUND) {
          errorCode = ERROR_CODES.NOT_FOUND;
        } else if (statusCode === HttpStatus.CONFLICT) {
          errorCode = ERROR_CODES.CONFLICT;
        } else if (statusCode === HttpStatus.TOO_MANY_REQUESTS) {
          errorCode = ERROR_CODES.RATE_LIMITED;
        }
      }
    } else if (
      typeof exception === 'object' &&
      exception !== null &&
      'code' in exception
    ) {
      const prismaErr = exception as { code?: string; meta?: { target?: string[] } };
      if (prismaErr.code === 'P2002') {
        statusCode = HttpStatus.CONFLICT;
        errorCode = ERROR_CODES.CONFLICT;
        message = `Duplicate value violates unique constraint${
          prismaErr.meta?.target?.length
            ? ` (${prismaErr.meta.target.join(', ')})`
            : ''
        }.`;
      } else if (prismaErr.code === 'P2025') {
        statusCode = HttpStatus.NOT_FOUND;
        errorCode = ERROR_CODES.NOT_FOUND;
        message = 'Requested record was not found.';
      } else if (prismaErr.code?.startsWith('P20')) {
        statusCode = HttpStatus.BAD_REQUEST;
        errorCode = ERROR_CODES.DATABASE_ERROR;
        message = 'Database constraint error.';
      }
    }

    if (statusCode >= 500) {
      this.logger.error(
        `[${request.requestId ?? 'no-req-id'}] ${request.method} ${request.url} -> ${statusCode}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body: ApiErrorResponse = {
      success: false,
      message,
      statusCode,
      errorCode,
      ...(errors ? { errors } : {}),
      requestId: request.requestId,
      timestamp: new Date().toISOString(),
    };

    response.status(statusCode).json(body);
  }
}
