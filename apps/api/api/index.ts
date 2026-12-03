import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { Request, Response } from 'express';
import { AppModule } from '../src/main';

let cachedHandler: ((req: Request, res: Response) => void) | null = null;

async function getHandler() {
  if (cachedHandler) return cachedHandler;
  const app = await NestFactory.create(AppModule, { bodyParser: true });
  await app.init();
  cachedHandler = app.getHttpAdapter().getInstance();
  return cachedHandler!;
}

export default async function handler(req: Request, res: Response) {
  const fn = await getHandler();
  return fn(req, res);
}
