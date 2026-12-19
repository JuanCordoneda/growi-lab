export const connection = {
  host: process.env.REDIS_HOST || '127.0.0.1',
  port: Number(process.env.REDIS_PORT || 6379)
};
export const queueName = 'growi-drafts-lab';
export type Draft = { topic: string; tone: 'neutral' | 'cercano' };
export type Result = { draft: string; source: 'demo' | 'ollama' };
