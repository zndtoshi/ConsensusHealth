/**
 * One cancelable macrotask, queued behind pending input and rendering work
 * (MessageChannel), for time-sliced work that must not wait for the next
 * animation frame. Falls back to requestAnimationFrame where MessageChannel is
 * unavailable. `cancel()` guarantees the callback never runs.
 */
export type YieldedTask = { cancel(): void };

export type YieldedTaskEnv = {
  MessageChannel?: typeof MessageChannel;
  requestAnimationFrame?: (cb: FrameRequestCallback) => number;
  cancelAnimationFrame?: (id: number) => void;
};

export function scheduleYieldedTask(fn: () => void, env: YieldedTaskEnv = globalThis as YieldedTaskEnv): YieldedTask {
  const MC = env.MessageChannel;
  if (typeof MC !== "function") {
    const id = env.requestAnimationFrame!(() => fn());
    return { cancel: () => env.cancelAnimationFrame!(id) };
  }
  const channel = new MC();
  let live = true;
  const close = () => {
    channel.port1.onmessage = null;
    channel.port1.close();
    channel.port2.close();
  };
  channel.port1.onmessage = () => {
    close();
    if (!live) return;
    live = false;
    fn();
  };
  channel.port2.postMessage(null);
  return {
    cancel() {
      if (!live) return;
      live = false;
      close();
    },
  };
}
