// Things Novaa can do, beyond talking. Each tool is offered to the model as a
// function it may call; the result goes back to the model so it can reply.
// Add your own: give it a definition and a `run`, then list it in createTools().

import type { MemoryBank } from './memories.js';
import type { ToolCall, ToolDefinition } from './openai.js';

/** Something the browser should do or show (start a timer, flash "saved to memory"…). */
export type ClientAction =
  { type: 'timer'; seconds: number; label: string } | { type: 'memory'; change: 'saved' | 'forgotten'; text: string };

export interface ToolResult {
  /** What the model reads back. */
  output: string;
  action?: ClientAction;
}

export interface Tool {
  definition: ToolDefinition;
  run(args: Record<string, unknown>): Promise<ToolResult> | ToolResult;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function memoryTools(bank: MemoryBank): Tool[] {
  return [
    {
      definition: {
        name: 'remember',
        description:
          'Save a lasting fact about the person to long-term memory, so you still know it in future conversations: their name, preferences, important people, ongoing projects, plans. Write it as a short third-person fact, e.g. "Their dog is called Biscuit". Do not save small talk or things only relevant right now.',
        parameters: {
          type: 'object',
          properties: { fact: { type: 'string', description: 'The fact, in one short sentence.' } },
          required: ['fact'],
        },
      },
      run(args) {
        const fact = str(args.fact);
        if (!fact) return { output: 'Nothing to remember: the fact was empty.' };
        const memory = bank.add(fact);
        return { output: `Saved: ${memory.text}`, action: { type: 'memory', change: 'saved', text: memory.text } };
      },
    },
    {
      definition: {
        name: 'forget',
        description:
          'Delete memories when the person asks you to forget something or says a remembered fact is wrong. Matches every memory containing the given words.',
        parameters: {
          type: 'object',
          properties: { about: { type: 'string', description: 'A word or phrase the memories to delete contain.' } },
          required: ['about'],
        },
      },
      run(args) {
        const forgotten = bank.forget(str(args.about));
        if (!forgotten.length) return { output: 'No memory matched, so nothing was forgotten.' };
        const text = forgotten.map((m) => m.text).join('; ');
        return { output: `Forgot: ${text}`, action: { type: 'memory', change: 'forgotten', text } };
      },
    },
  ];
}

export const timerTool: Tool = {
  definition: {
    name: 'set_timer',
    description: 'Start a countdown timer in the browser. It chimes when it ends.',
    parameters: {
      type: 'object',
      properties: {
        seconds: { type: 'integer', description: 'Length of the timer in seconds (max 24 hours).' },
        label: { type: 'string', description: 'What it is for, e.g. "pasta". Optional.' },
      },
      required: ['seconds'],
    },
  },
  run(args) {
    const seconds = Math.round(Number(args.seconds));
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86_400) {
      return { output: 'Timers must be between 1 second and 24 hours.' };
    }
    const label = str(args.label).slice(0, 60);
    return { output: `Timer started for ${seconds} seconds.`, action: { type: 'timer', seconds, label } };
  },
};

// WMO weather interpretation codes, as used by Open-Meteo
const WEATHER_CODES: Record<number, string> = {
  0: 'clear sky',
  1: 'mainly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'freezing fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  56: 'freezing drizzle',
  57: 'heavy freezing drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  66: 'freezing rain',
  67: 'heavy freezing rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  77: 'snow grains',
  80: 'light showers',
  81: 'showers',
  82: 'violent showers',
  85: 'snow showers',
  86: 'heavy snow showers',
  95: 'thunderstorm',
  96: 'thunderstorm with hail',
  99: 'severe thunderstorm with hail',
};

const fahrenheit = (c: number) => Math.round((c * 9) / 5 + 32);

/** Current weather and today's forecast from Open-Meteo (free, no API key). */
export function weatherTool(fetchImpl: typeof fetch = fetch): Tool {
  return {
    definition: {
      name: 'get_weather',
      description: 'Get the current weather and today’s forecast for a city.',
      parameters: {
        type: 'object',
        properties: { location: { type: 'string', description: 'City name, e.g. "Lisbon" or "Austin, Texas".' } },
        required: ['location'],
      },
    },
    async run(args) {
      const location = str(args.location);
      if (!location) return { output: 'No location given. Ask the person where.' };
      const city = location.split(',')[0].trim();

      const geo = await fetchImpl(
        `https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`,
      ).then((r) => r.json());
      const place = geo?.results?.[0];
      if (!place) return { output: `Couldn't find a place called "${location}".` };

      const params = new URLSearchParams({
        latitude: String(place.latitude),
        longitude: String(place.longitude),
        current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
        daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        timezone: 'auto',
        forecast_days: '1',
      });
      const w = await fetchImpl(`https://api.open-meteo.com/v1/forecast?${params}`).then((r) => r.json());
      const now = w?.current;
      const today = w?.daily;
      if (!now) return { output: 'The weather service did not answer. Try again later.' };

      const name = [place.name, place.admin1, place.country].filter(Boolean).join(', ');
      const t = (c: number) => `${Math.round(c)}°C (${fahrenheit(c)}°F)`;
      const parts = [
        `${name}: ${WEATHER_CODES[now.weather_code] ?? 'unknown conditions'}, ${t(now.temperature_2m)}, feels like ${t(now.apparent_temperature)}, wind ${Math.round(now.wind_speed_10m)} km/h.`,
      ];
      if (today?.temperature_2m_max?.length) {
        parts.push(
          `Today: high ${t(today.temperature_2m_max[0])}, low ${t(today.temperature_2m_min[0])}, ${today.precipitation_probability_max?.[0] ?? 0}% chance of rain.`,
        );
      }
      return { output: parts.join(' ') + ' Use the unit the person is likely to use.' };
    },
  };
}

export interface Toolbox {
  definitions: ToolDefinition[];
  run(call: ToolCall): Promise<ToolResult>;
}

export function createToolbox(tools: Tool[]): Toolbox {
  const byName = new Map(tools.map((t) => [t.definition.name, t]));
  return {
    definitions: tools.map((t) => t.definition),
    async run(call) {
      const tool = byName.get(call.name);
      if (!tool) return { output: `There is no tool called ${call.name}.` };
      let args: Record<string, unknown>;
      try {
        args = call.arguments ? JSON.parse(call.arguments) : {};
      } catch {
        return { output: 'The tool arguments were not valid JSON.' };
      }
      try {
        return await tool.run(args);
      } catch (err) {
        return { output: `The tool failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
  };
}

export const emptyToolbox: Toolbox = createToolbox([]);
