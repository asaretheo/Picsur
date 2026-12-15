import fastifyHelmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import fastifyReplyFrom from '@fastify/reply-from';
import { NestFactory } from '@nestjs/core';
import {
    FastifyAdapter,
    NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import { HostConfigService } from './config/early/host.config.service.js';
import { MainExceptionFilter } from './layers/exception/exception.filter.js';
import { SuccessInterceptor } from './layers/success/success.interceptor.js';
import { PicsurThrottlerGuard } from './layers/throttler/PicsurThrottler.guard.js';
import { ZodValidationPipe } from './layers/validate/zod-validator.pipe.js';
import { PicsurLoggerService } from './logger/logger.service.js';
import { MainAuthGuard } from './managers/auth/guards/main.guard.js';
import { HelmetOptions } from './security.js';

// Only loopback by default. When running behind a reverse proxy (e.g. in
// docker), set PICSUR_TRUSTED_PROXIES to its address, otherwise anyone on a
// private network could fake their IP and dodge rate limits.
const DefaultTrustedProxies = ['127.0.0.1', '::1'];

async function bootstrap() {
  const isProduction = process.env['PICSUR_PRODUCTION'] !== undefined;

  // Only trust X-Forwarded-For from these addresses, set
  // PICSUR_TRUSTED_PROXIES to the exact address of your reverse proxy
  const trustedProxies =
    process.env['PICSUR_TRUSTED_PROXIES']
      ?.split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0) ?? DefaultTrustedProxies;

  // Create fasify
  const fastifyAdapter = new FastifyAdapter({
    trustProxy: trustedProxies,
  });
  // TODO: generic error messages
  await fastifyAdapter.register(multipart as any);
  await fastifyAdapter.register(fastifyHelmet as any, HelmetOptions);
  await fastifyAdapter.register(fastifyReplyFrom as any);

  // Create nest app
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    fastifyAdapter,
    {
      bufferLogs: isProduction,
      autoFlushLogs: true,
    },
  );

  // Configure logger
  app.useLogger(app.get(PicsurLoggerService));
  app.flushLogs();

  app.useGlobalFilters(app.get(MainExceptionFilter));
  app.useGlobalInterceptors(app.get(SuccessInterceptor));
  app.useGlobalPipes(app.get(ZodValidationPipe));

  app.useGlobalGuards(app.get(PicsurThrottlerGuard), app.get(MainAuthGuard));

  // Start app
  const hostConfigService = app.get(HostConfigService);
  await app.listen(hostConfigService.getPort(), hostConfigService.getHost());
}

bootstrap().catch(console.error);
