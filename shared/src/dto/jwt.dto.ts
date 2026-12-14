import { z } from 'zod';
import { IsEntityID } from '../validators/entity-id.validator.js';

export const JwtDataSchema = z.object({
  uid: IsEntityID(),
  // Token version, must match the user's current token_version
  tv: z.number().int().min(0),
  iat: z.number().int().optional(),
  exp: z.number().int().optional(),
});
export type JwtData = z.infer<typeof JwtDataSchema>;
