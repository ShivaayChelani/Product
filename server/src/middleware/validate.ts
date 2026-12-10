import { Request, Response, NextFunction } from 'express';
import { ZodSchema } from 'zod';
import { ApiError } from '../shared/utils/ApiError';
import {
  findPrototypePollutionPath,
  findUnexpectedPrivilegedFields,
} from '../shared/security/fieldSecurity';

export const validate = (
  schema: ZodSchema,
  source: 'body' | 'query' | 'params' = 'body',
  options?: { stripPrivilegedFields?: boolean },
) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      const payload = req[source];
      const prototypeKey = findPrototypePollutionPath(payload);
      if (prototypeKey) {
        throw new ApiError(400, `Forbidden property "${prototypeKey}" in request ${source}.`);
      }

      if (source === 'body' && payload && typeof payload === 'object' && !options?.stripPrivilegedFields) {
        const privilegedFields = findUnexpectedPrivilegedFields(payload, schema);
        if (privilegedFields.length > 0) {
          throw new ApiError(
            400,
            `Unexpected protected field(s) in request body: ${privilegedFields.join(', ')}`,
          );
        }
      }

      const data = schema.parse(payload);
      try {
        req[source] = data;
      } catch {
        Object.assign(req[source] as object, data);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
};
