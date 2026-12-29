import { REDACTED_TEXT, SECRET_PATTERN } from './constants.ts';

export function redactKey(text: string, apiKey: string): string {
  return apiKey ? text.replaceAll(apiKey, REDACTED_TEXT) : text;
}

export function redactKeyInStream(apiKey: string): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const encoder = new TextEncoder();
  let heldText = '';
  return new TransformStream({
    transform: (chunk, controller) => {
      const text = redactKey(heldText + decoder.decode(chunk, { stream: true }), apiKey);
      const heldLength = measureKeyStart(text, apiKey);
      heldText = text.slice(text.length - heldLength);
      const readyText = text.slice(0, text.length - heldLength);
      if (readyText) controller.enqueue(encoder.encode(readyText));
    },
    flush: (controller) => {
      const text = heldText + decoder.decode();
      if (text) controller.enqueue(encoder.encode(text));
    }
  });
}

export function redactSecrets(text: string, apiKey: string): string {
  return redactKey(text, apiKey).replace(SECRET_PATTERN, REDACTED_TEXT);
}

function measureKeyStart(text: string, apiKey: string): number {
  for (let length = Math.min(apiKey.length - 1, text.length); length > 0; length -= 1) {
    if (text.endsWith(apiKey.slice(0, length))) return length;
  }
  return 0;
}
