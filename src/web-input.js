// One session per open page. Frames may be skipped, user gestures keep their order.
export function webInput(run) {
  let tail = Promise.resolve();
  let pending = 0;
  let last = null;
  return (action, input = {}) => {
    if (action === 'frame' && pending) return tail;
    const repeatable = ['prev', 'next', 'up', 'down', 'zoom', 'appearance'].includes(action);
    const key = JSON.stringify([action, input]);
    if (!repeatable && last?.key === key) return last.job;
    pending++;
    const entry = {key};
    const job = tail.then(() => run(action, input)).finally(() => {
      pending--;
      if (last === entry) last = null;
    });
    entry.job = job;
    last = entry;
    tail = job.catch(() => {});
    return job;
  };
}
