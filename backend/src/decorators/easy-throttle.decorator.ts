import { Throttle } from '@nestjs/throttler';

// ttl is in seconds, @nestjs/throttler expects milliseconds
export const EasyThrottle = (
  limit: number,
  ttl?: number,
): MethodDecorator & ClassDecorator =>
  Throttle({
    default: {
      limit,
      ttl: (ttl ?? 60) * 1000,
    },
  });
