import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './module';
import { ZodError } from 'zod';
import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';

@Catch(ZodError)
class ZodFilter implements ExceptionFilter {
  catch(error: ZodError, host: ArgumentsHost) {
    host.switchToHttp().getResponse().status(400).json({ statusCode: 400, message: error.issues.map(x => `${x.path.join('.')}: ${x.message}`).join('; ') });
  }
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: true });
  app.useBodyParser('json', { limit: '512kb' });
  app.enableCors({ origin: process.env.FRONTEND_URL || 'http://localhost:43180', credentials: true });
  app.useGlobalFilters(new ZodFilter());
  app.setGlobalPrefix('v1');
  const document = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Film Studio API').setVersion('1.0').addBearerAuth().build());
  SwaggerModule.setup('v1/openapi', app, document);
  await app.listen(Number(process.env.API_PORT || 43181), '0.0.0.0');
}
bootstrap();
