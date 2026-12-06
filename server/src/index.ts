import { config } from './config.js';
import { createApp } from './app.js';
import { createLogger } from './logger.js';
import { ConversationStore } from './memory.js';
import { createOpenAIClient } from './openai.js';
import { createMemoryBank } from './memories.js';
import { createToolbox, memoryTools, timerTool, weatherTool } from './tools.js';

const logger = createLogger(config.debug);

const store = new ConversationStore({
  maxMessages: 20, // 10 exchanges
  ttlMs: config.memoryTtlMinutes * 60_000,
});
setInterval(() => {
  const forgotten = store.sweep();
  if (forgotten) logger.debug(`forgot ${forgotten} idle conversation(s)`);
}, 60_000).unref();

const memories = config.longTermMemory ? createMemoryBank({ file: config.memoryFile }) : undefined;
const toolbox = createToolbox(
  config.tools ? [...(memories ? memoryTools(memories) : []), weatherTool(), timerTool] : [],
);

const { server } = createApp({ config, openai: createOpenAIClient(config), logger, store, memories, toolbox });

logger.info(
  config.openaiApiKey
    ? `OpenAI key loaded (chat: ${config.chatModel}, stt: ${config.transcribeModel}, tts: ${config.ttsModel})`
    : 'No OpenAI key — copy server/.env.example to server/.env and set OPENAI_API_KEY',
);

logger.info(
  [
    memories ? `long-term memory on (${memories.list().length} saved)` : 'long-term memory off',
    config.tools ? `tools: ${toolbox.definitions.map((t) => t.name).join(', ')}` : 'tools off',
  ].join(' · '),
);

server.listen(config.port, '0.0.0.0', () => {
  logger.info(`Server running on http://localhost:${config.port}`);
});
