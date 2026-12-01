/** The store persists through expo-file-system (ESM, not transformed in the node env): a no-op. */
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: '/tmp/bolid-test/',
  cacheDirectory: '/tmp/bolid-test/',
  getInfoAsync: jest.fn(async () => ({ exists: false })),
  readAsStringAsync: jest.fn(async () => ''),
  writeAsStringAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
}));

import { asyncHandler, useErrorLogStore } from './errorLogStore';

/** Let a rejected promise's `.catch` handler run. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('asyncHandler (plan 36)', () => {
  beforeEach(() => {
    useErrorLogStore.setState({ errors: [] });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('passes the callback arguments through and logs nothing on success', async () => {
    const fn = jest.fn(async (_a: number, _b: string) => 'ok');
    const handler = asyncHandler('test/ok', fn);
    expect(handler(1, 'x')).toBeUndefined();
    await flush();
    expect(fn).toHaveBeenCalledWith(1, 'x');
    expect(useErrorLogStore.getState().errors).toHaveLength(0);
  });

  it('records a rejection under its source instead of leaving it unhandled', async () => {
    asyncHandler('test/reject', async () => {
      throw new Error('adapter went away');
    })();
    await flush();
    expect(useErrorLogStore.getState().errors).toEqual([
      expect.objectContaining({ source: 'test/reject', message: 'adapter went away' }),
    ]);
  });

  it('records a synchronous throw from a promise-returning function too', () => {
    const notAsync = (): Promise<void> => {
      throw new Error('thrown before any promise');
    };
    expect(() => asyncHandler('test/sync', notAsync)()).not.toThrow();
    expect(useErrorLogStore.getState().errors).toEqual([
      expect.objectContaining({ source: 'test/sync', message: 'thrown before any promise' }),
    ]);
  });
});
