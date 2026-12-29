import { describe, expect, it } from 'bun:test';

import { SAMPLE_API_KEY } from '@fiducy/testing';

import { relayResponse } from '../src';

const EVENT = `data: {"text":"before ${SAMPLE_API_KEY} after é"}\n\n`;

function relay(
  body: string | ReadableStream<Uint8Array>,
  contentType: string,
  headers: Record<string, string> = {}
) {
  const upstreamResponse = new Response(body, {
    headers: { 'content-type': contentType, ...headers }
  });
  return relayResponse({ upstreamResponse, apiKey: SAMPLE_API_KEY, onUsage: () => {} });
}

function splitIntoStream(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + size));
      offset += size;
    }
  });
}

describe('an answer that repeats the key', () => {
  it('loses the key in a stream, wherever the chunks are cut', async () => {
    const expected = EVENT.replace(SAMPLE_API_KEY, '[redacted]');
    for (const size of [1, 2, 7, 16, 1000]) {
      const answer = await relay(splitIntoStream(EVENT, size), 'text/event-stream');
      expect(await answer.text()).toBe(expected);
    }
  });

  it('loses the key in a plain answer and in the headers', async () => {
    const answer = await relay(JSON.stringify({ key: SAMPLE_API_KEY }), 'application/json', {
      'x-echo': SAMPLE_API_KEY
    });
    expect(answer.headers.get('x-echo')).toBe('[redacted]');
    expect(await answer.text()).not.toContain(SAMPLE_API_KEY);
  });

  it('passes on each event without waiting for the next one', async () => {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const answer = await relay(readable, 'text/event-stream');
    const writer = writable.getWriter();
    writer.write(new TextEncoder().encode('data: {"text":"one"}\n\n'));
    const first = await answer.body?.getReader().read();
    expect(new TextDecoder().decode(first?.value)).toContain('one');
  });
});
