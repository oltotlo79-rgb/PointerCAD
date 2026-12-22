import { afterEach, describe, expect, it, vi } from 'vitest';
import { MathWorkerClient, type MathWorkRequest } from '@pointercad/expression/math/client';
import { createBrowserMathWorker } from './browserMathWorker.js';
import { createMathWorkerGroup } from './mathWorkerGroup.js';

/** Pinned expected values: the same literals as the product constants, kept independent of them. */
const MATH_WORKER_STARTUP_TIMEOUT_MS = 15_000;

class WorkerEvents extends EventTarget {
  ended = 0;
  readonly sent: unknown[] = [];
  postMessage(value: unknown): void { this.sent.push(value); }
  terminate(): void { this.ended++; }
  reply(data: unknown): void { this.dispatchEvent(new MessageEvent('message', { data })); }
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
function installWorkers(): WorkerEvents[] {
  const workers: WorkerEvents[] = [];
  vi.stubGlobal('Worker', class extends WorkerEvents {
    constructor() { super(); workers.push(this); }
  });
  return workers;
}

describe('ブラウザーの数学初期化を実通信の状態へ接続する', () => {
  it('交換の通知を計算結果と混同せず、共有された呼出し側へ交換指定を渡す', () => {
    const workers = installWorkers(), group = createMathWorkerGroup(createBrowserMathWorker), port = group.createPort();
    const received = vi.fn(); port.onmessage = received; port.postMessage('last');
    workers[0].reply({ kind: 'math-worker-retire' });
    expect(received).not.toHaveBeenCalled(); expect(port.retireAfterReply).toBe(true);
    workers[0].reply({ kind: 'math-result', serial: 32 });
    expect(received).toHaveBeenCalledOnce(); expect(received).toHaveBeenCalledWith({ data: { kind: 'math-result', serial: 32 } });
    group.dispose(); workers[0].reply({ kind: 'math-worker-retire' });
    expect(received).toHaveBeenCalledOnce(); expect(workers[0].ended).toBe(1);
  });
  it('交換通知に余計な内容があれば隠さず通常の返信検査へ渡す', () => {
    const workers = installWorkers(), port = createBrowserMathWorker(), received = vi.fn(); port.onmessage = received;
    const invalid = { kind: 'math-worker-retire', serial: 8 }; workers[0].reply(invalid);
    expect(received).toHaveBeenCalledWith({ data: invalid }); expect(port.retireAfterReply).toBe(false); port.terminate();
  });
  it('初回の返信後は猶予をなくし、終了後のイベントを渡さない', () => {
    const workers = installWorkers(), port = createBrowserMathWorker(), source = workers[0], received: unknown[] = [];
    port.onmessage = event => received.push(event.data);
    expect(port.startupTimeoutMs).toBe(MATH_WORKER_STARTUP_TIMEOUT_MS);
    port.postMessage('first'); source.reply('done');
    expect(port.startupTimeoutMs).toBe(0); expect(received).toEqual(['done']);
    port.terminate(); source.reply('late');
    expect(received).toEqual(['done']); expect(source.ended).toBe(1);
  });

  it('共有先の新しいクライアントは温まった実体を継承し、取消後の再生成だけ初回猶予へ戻る', () => {
    const workers = installWorkers(), group = createMathWorkerGroup(createBrowserMathWorker);
    const first = group.createPort();
    expect(workers).toHaveLength(0); first.postMessage('first');
    expect(first.startupTimeoutMs).toBe(MATH_WORKER_STARTUP_TIMEOUT_MS);
    workers[0].reply('done'); first.terminate();
    const next = group.createPort(); next.postMessage('next');
    expect(next.startupTimeoutMs).toBe(0); expect(workers).toHaveLength(1);
    next.terminate(); expect(workers[0].ended).toBe(1);
    const replaced = group.createPort(); replaced.postMessage('new');
    expect(workers).toHaveLength(2); expect(replaced.startupTimeoutMs).toBe(MATH_WORKER_STARTUP_TIMEOUT_MS);
    group.dispose(); expect(workers[1].ended).toBe(1);
  });

  it('返信済みの実体で実行中の利用者だけに頼み直しを許し、順番待ちの利用者には許さない', () => {
    const workers = installWorkers(), group = createMathWorkerGroup(createBrowserMathWorker);
    const running = group.createPort(), waiting = group.createPort();
    running.postMessage('first'); expect(running.restartable).toBe(false);
    workers[0].reply('done'); expect(running.restartable).toBe(false);
    running.postMessage('second'); waiting.postMessage('third');
    expect(running.restartable).toBe(true); expect(waiting.restartable).toBe(false);
    group.dispose();
  });

  it('別の利用者が返信を受けた共有の実体で計算が始まらなければ、新しい実体へ初回猶予つきで1回だけ頼み直す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const workers = installWorkers(), group = createMathWorkerGroup(createBrowserMathWorker);
    const first = group.createPort(); first.postMessage('first'); workers[0].reply('done'); first.terminate();
    const client = new MathWorkerClient({ createWorker: group.createPort,
      decodeReply: value => typeof value === 'number' ? { serial: value, result: { definition: null,
        evaluation: { status: 'stopped', reason: 'budget' } } } : null });
    const request: MathWorkRequest = { identity: { documentId: 'part', documentVersion: 1, editorId: 'range', inputRevision: 0 },
      source: '2', notation: 'text', angleUnit: 'degree', coefficients: [] };
    const pending = client.evaluate(request, 5_000);
    await vi.advanceTimersByTimeAsync(4_999); expect(workers).toHaveLength(1); expect(workers[0].ended).toBe(0);
    await vi.advanceTimersByTimeAsync(1); expect(workers).toHaveLength(2); expect(workers[0].ended).toBe(1);
    expect(workers[1].sent).toEqual([workers[0].sent[1]]);
    await vi.advanceTimersByTimeAsync(14_999); expect(workers[1].ended).toBe(0);
    workers[1].reply(1); expect(await pending).toMatchObject({ status: 'result' });
    expect(workers).toHaveLength(2); client.dispose(); group.dispose();
  });
});
