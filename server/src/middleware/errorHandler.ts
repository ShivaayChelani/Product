import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../shared/utils/ApiError';
import { logger } from '../config/logger';
import { isTransientDatabaseError } from '../utils/retry';

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
) => {
  let statusCode = 500;
  const correlationId = req.correlationId;
  const response: Record<string, any> = {
    success: false,
    data: null,
    message: 'Internal server error',
    correlationId,
  };

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    response.message = err.message;
    if (err.code) response.code = err.code;
    if (err.details) response.details = err.details;
  } else if (err instanceof ZodError) {
    statusCode = 400;
    response.message = 'Validation failed';
    response.errors = err.errors.map((e) => ({
      field: e.path.join('.'),
      message: e.message,
    }));
  } else if (err instanceof SyntaxError && 'body' in err) {
    statusCode = 400;
    response.message = 'Invalid JSON payload';
  } else if (err.name === 'MulterError') {
    const multerErr = err as Error & { code?: string };
    if (multerErr.code === 'LIMIT_FILE_SIZE') {
      statusCode = 413;
      const isVideoRoute = /video|reel/i.test(req.path);
      response.message = isVideoRoute
        ? 'Video is too large. Please choose a smaller video.'
        : 'Image is too large. Maximum size is 5MB.';
    } else if (multerErr.code === 'LIMIT_UNEXPECTED_FILE') {
      statusCode = 415;
      response.message = 'Unsupported media type.';
    } else {
      statusCode = 400;
      response.message = err.message;
    }
  } else if (isTransientDatabaseError(err)) {
    statusCode = 503;
    response.message = 'Database service is temporarily unavailable. Please retry in a few moments.';
    response.code = 'DATABASE_UNAVAILABLE';
    res.setHeader('Retry-After', '2');
  } else if ((err as any)?.name === 'PrismaClientKnownRequestError') {
    const prismaErr = err as { code?: string; meta?: Record<string, unknown> };
    if (prismaErr.code === 'P2025') {
      statusCode = 404;
      response.message = 'The requested resource was not found.';
      response.code = 'NOT_FOUND';
    } else if (prismaErr.code === 'P2002') {
      statusCode = 409;
      response.message = 'A record with this information already exists.';
      response.code = 'DUPLICATE_RESOURCE';
    } else if (prismaErr.code === 'P2003') {
      statusCode = 400;
      response.message = 'Invalid reference or related resource not found.';
      response.code = 'INVALID_REFERENCE';
    } else {
      statusCode = 500;
      response.message = 'Internal server error';
    }
  } else if ((err as any)?.name === 'PrismaClientInitializationError') {
    statusCode = 503;
    response.message = 'Database service is starting up. Please retry in a few moments.';
    response.code = 'DATABASE_INITIALIZATION';
    res.setHeader('Retry-After', '3');
  } else {
    response.message = 'Internal server error';
  }

  // Full error details (Prisma/DOM exceptions, stack traces) are logged
  // server-side only and never returned to API clients in any environment.
  logger.error({ err, correlationId, statusCode, path: req.path }, response.message);

  res.status(statusCode).json(response);
};
