import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatClock, formatDuration, logReducer, MAX_ENTRIES, type LogEntry } from '../src/lib/conversationLog';

const entry = (id: string, text = id): LogEntry => ({ id, role: 'user', text, via: 'text' });

test('conversation log adds, updates and removes entries', () => {
  let log = logReducer([], { type: 'add', entry: entry('a') });
  log = logReducer(log, { type: 'add', entry: entry('b') });
  log = logReducer(log, { type: 'update', id: 'a', text: 'hello' });
  assert.deepEqual(
    log.map((e) => e.text),
    ['hello', 'b'],
  );
  log = logReducer(log, { type: 'remove', id: 'b' });
  assert.equal(log.length, 1);
  assert.deepEqual(logReducer(log, { type: 'clear' }), []);
});

test('conversation log keeps only the newest entries', () => {
  let log: LogEntry[] = [];
  for (let i = 0; i < MAX_ENTRIES + 5; i++) log = logReducer(log, { type: 'add', entry: entry(String(i)) });
  assert.equal(log.length, MAX_ENTRIES);
  assert.equal(log[0].id, '5');
});

test('durations read the way people say them', () => {
  assert.equal(formatDuration(300), '5 minutes');
  assert.equal(formatDuration(61), '1 minute 1 second');
  assert.equal(formatDuration(5400), '1 hour 30 minutes');
  assert.equal(formatDuration(45), '45 seconds');
});

test('countdown clock', () => {
  assert.equal(formatClock(245), '4:05');
  assert.equal(formatClock(3729), '1:02:09');
  assert.equal(formatClock(0.2), '0:01', 'rounds up so it never shows 0:00 early');
  assert.equal(formatClock(-3), '0:00');
});
