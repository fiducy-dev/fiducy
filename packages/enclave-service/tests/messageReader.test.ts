import { describe, expect, it } from 'bun:test';

import type { Result } from '@fiducy/core';

import { createMessageReader } from '../src/messageReader.ts';

const describeMessage = async (message: Result<Uint8Array, string>) =>
  new Response(message.ok ? String(message.value.length) : message.error);

function createRequest(size: number) {
  return new Request('https://gateway.example', { method: 'POST', body: new Uint8Array(size) });
}

function createStreamedRequest(chunks: number) {
  let chunksLeft = chunks;
  const body = new ReadableStream({
    pull: (controller) => {
      if (chunksLeft <= 0) controller.close();
      else controller.enqueue(new Uint8Array(10));
      chunksLeft -= 1;
    }
  });
  const init = { method: 'POST', body, duplex: 'half' };
  return new Request('https://gateway.example', init);
}

async function read(
  readMessage: ReturnType<typeof createMessageReader>,
  request: Request,
  sender = 'first'
) {
  return (await readMessage(request, { maximumBytes: 100, sender }, describeMessage))?.text();
}

describe('reading a message', () => {
  it('accepts a message up to the limit and refuses a longer one', async () => {
    const readMessage = createMessageReader(0, 1000);
    expect(await read(readMessage, createRequest(100))).toBe('100');
    expect(await read(readMessage, createRequest(101))).toBe('message-too-large');
    expect(await read(readMessage, createStreamedRequest(10))).toBe('100');
    expect(await read(readMessage, createStreamedRequest(11))).toBe('message-too-large');
  });

  it('limits what one sender holds at once, without stopping others or small messages', async () => {
    const readMessage = createMessageReader(20, 100);
    let finish = () => {};
    const waiting = readMessage(
      createRequest(100),
      { maximumBytes: 100, sender: 'first' },
      async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return new Response();
      }
    );
    await Bun.sleep(10);
    expect(await read(readMessage, createRequest(100))).toBe('gateway-busy');
    expect(await read(readMessage, createRequest(20))).toBe('20');
    expect(await read(readMessage, createRequest(100), 'second')).toBe('100');
    finish();
    await waiting;
    expect(await read(readMessage, createRequest(100))).toBe('100');
  });
});
