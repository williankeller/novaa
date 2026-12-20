import { config } from './config.js';
import { createApp } from './app.js';
import { createLogger } from './logger.js';
import { ConversationStore } from './memory.js';
import { createOpenAIClient } from './openai.js';
import { createMemoryBank } from './memories.js';
import { createToolbox, memoryTools, timerTool, weatherTool } from './tools.js';
import { SettingsStore } from './settings.js';

const logger = createLogger(config.debug);

const store = new ConversationStore({
  maxMessages: 20, // 10 exchanges
  ttlMs: config.memoryTtlMinutes * 60_000,
});
setInterval(() => {
  const forgotten = store.sweep();
  if (forgotten) logger.debug(`forgot ${forgotten} idle conversation(s)`);
}, 60_000).unref();

const settings = new SettingsStore(config, config.settingsFile);

// On a public site, long-term memory would be shared by every visitor: keep it off.
const memories = config.longTermMemory && !config.public ? createMemoryBank({ file: config.memoryFile }) : undefined;
const toolbox = createToolbox(
  config.tools ? [...(memories ? memoryTools(memories) : []), weatherTool(), timerTool] : [],
);

const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];
const localOnly = LOOPBACK.includes(config.host);

const { server } = createApp({
  settings,
  openai: createOpenAIClient(() => settings.current()),
  logger,
  store,
  memories,
  toolbox,
  corsOrigins: config.corsOrigins,
  // A public site sits behind its own domain; a local one only answers to localhost
  allowedHosts: localOnly && !config.public ? LOOPBACK : undefined,
});

const s = settings.current();
const caps = settings.capabilities();
logger.info(
  caps.chat
    ? `AI: ${s.provider} (${s.chatModel})${caps.audio ? '' : ' · speech recognition runs in the browser'}`
    : `Not connected to an AI yet: ${caps.missing}`,
);

logger.info(
  [
    memories ? `long-term memory on (${memories.list().length} saved)` : 'long-term memory off',
    config.public ? 'public mode (settings locked)' : '',
    config.tools ? `tools: ${toolbox.definitions.map((t) => t.name).join(', ')}` : 'tools off',
  ]
    .filter(Boolean)
    .join(' · '),
);

server.listen(config.port, config.host, () => {
  logger.info(`Server running on http://localhost:${config.port}`);
  if (!localOnly && !config.public) {
    logger.info(
      `Listening on ${config.host}: anyone who can reach this server can talk to Novaa, use your API key, read its memories and change its settings.`,
    );
  }
});
