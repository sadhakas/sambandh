import type { Request, Response } from './engine';

export type WorkerCommand =
  | { type: 'open'; name: string }
  | { type: 'request'; req: Request }
  | { type: 'close' }
  | { type: 'destroy'; name: string };

export type WorkerMessage = { id: number } & WorkerCommand;

export type WorkerReply =
  | { id: number; ok: true; value: Response }
  | { id: number; ok: false; message: string; code?: number };
