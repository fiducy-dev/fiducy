export function createBackgroundWriteTracker() {
  const pendingWrites = new Set<Promise<void>>();

  const trackWrite = (write: Promise<void>) => {
    pendingWrites.add(write);
    const forgetWrite = () => pendingWrites.delete(write);
    write.then(forgetWrite, forgetWrite);
    return write;
  };

  const flushWrites = async () => {
    while (pendingWrites.size > 0) await Promise.allSettled([...pendingWrites]);
  };

  return { trackWrite, flushWrites };
}
