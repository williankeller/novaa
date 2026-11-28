import { config } from './config.js';
import { createApp } from './app.js';
import { createLogger } from './logger.js';
import { ConversationStore } from './memory.js';
import { createOpenAIClient } from './openai.js';

const logger = createLogger(config.debug);

const store = new ConversationStore({
  maxMessages: 20, // 10 exchanges
  ttlMs: config.memoryTtlMinutes * 60_000,
});
setInterval(() => {
  const forgotten = store.sweep();
  if (forgotten) logger.debug(`forgot ${forgotten} idle conversation(s)`);
}, 60_000).unref();

const { server } = createApp({ config, openai: createOpenAIClient(config), logger, store });

logger.info(
  config.openaiApiKey
    ? `OpenAI key loaded (chat: ${config.chatModel}, stt: ${config.transcribeModel}, tts: ${config.ttsModel})`
    : 'No OpenAI key — copy server/.env.example to server/.env and set OPENAI_API_KEY',
);

server.listen(config.port, '0.0.0.0', () => {
  logger.info(`Server running on http://localhost:${config.port}`);
});
