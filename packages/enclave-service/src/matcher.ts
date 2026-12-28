import { refuse, refuseBoth } from './failures.ts';
import type { Answers, HalfMatcher, Halves, WaitingHalf } from './types.ts';

export function createHalfMatcher(
  answerCall: (requestID: string, halves: Halves) => Promise<Answers>,
  matchMilliseconds: number
): HalfMatcher {
  const waitingHalves = new Map<string, WaitingHalf>();

  const waitForOther = (requestID: string, waiting: Omit<WaitingHalf, 'answer'>) =>
    new Promise<Answers>((resolve) => {
      const forget = () => {
        clearTimeout(timer);
        waiting.signal.removeEventListener('abort', giveUp);
        waitingHalves.delete(requestID);
      };
      const answer = (answers: Answers) => {
        forget();
        resolve(answers);
      };
      const giveUp = () => {
        wipeUserShare(waiting.half);
        answer(refuseBoth('half-missing'));
      };
      const timer = setTimeout(giveUp, matchMilliseconds);
      waiting.signal.addEventListener('abort', giveUp);
      waitingHalves.set(requestID, { ...waiting, answer });
    });

  const answerSafely = async (requestID: string, halves: Halves) => {
    try {
      return await answerCall(requestID, halves);
    } catch (error) {
      console.error(`A call failed: ${error instanceof Error ? error.name : 'unknown error'}`);
      return refuseBoth('call-failed');
    }
  };

  return {
    submit: async (requestID, side, half, signal) => {
      const waiting = waitingHalves.get(requestID);
      if (waiting?.side === side) return refuse('request-id-used');
      if (!waiting && 'ok' in half && !half.ok) {
        waitForOther(requestID, { side, half, signal: new AbortController().signal });
        return refuse(half.error);
      }
      if (!waiting) return (await waitForOther(requestID, { side, half, signal }))[side];

      waitingHalves.delete(requestID);
      const halves = { [side]: half, [waiting.side]: waiting.half } as unknown as Halves;
      const answers = await answerSafely(requestID, halves);
      waiting.answer(answers);
      return answers[side];
    }
  };
}

function wipeUserShare(half: WaitingHalf['half']) {
  if ('ok' in half && half.ok) half.value.ticket.userShare.fill(0);
}
