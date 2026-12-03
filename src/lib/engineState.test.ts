import { describe, it, expect } from 'vitest';
import { initialEngineState, reduceEngineState, EngineError } from './engineState';

describe('engine state transitions', () => {
  it('goes idle -> loading -> ready on successful init', () => {
    let state = initialEngineState;
    state = reduceEngineState(state, { type: 'INIT_START' });
    expect(state).toEqual({ status: 'loading', error: null });
    state = reduceEngineState(state, { type: 'INIT_OK' });
    expect(state).toEqual({ status: 'ready', error: null });
  });

  it('records an init failure and allows a retry', () => {
    let state = reduceEngineState(initialEngineState, { type: 'INIT_START' });
    state = reduceEngineState(state, { type: 'INIT_FAIL', error: 'boom' });
    expect(state.status).toBe('error');
    expect(state.error).toBe('boom');

    state = reduceEngineState(state, { type: 'INIT_START' });
    expect(state.status).toBe('loading');
    expect(state.error).toBeNull();
  });

  it('never reports ready after a timeout', () => {
    let state = reduceEngineState(initialEngineState, { type: 'INIT_OK' });
    expect(state.status).toBe('ready');
    state = reduceEngineState(state, { type: 'TIMEOUT', error: 'took too long' });
    expect(state.status).toBe('error');
    expect(state.error).toBe('took too long');
  });

  it('resets to idle on manual retry', () => {
    const errored = reduceEngineState(initialEngineState, { type: 'INIT_FAIL', error: 'x' });
    expect(reduceEngineState(errored, { type: 'RESET' })).toEqual(initialEngineState);
  });

  it('carries a typed kind on engine errors', () => {
    const error = new EngineError('timeout', 'timeout');
    expect(error).toBeInstanceOf(Error);
    expect(error.kind).toBe('timeout');
  });
});
