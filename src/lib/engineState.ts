/**
 * Pure state machine shared by the Pyodide and WebR hooks.
 *
 * Keeping the transitions in one tested reducer guarantees that a timeout
 * (which reboots the worker) always leaves the engine in `loading` or
 * `error` — never `ready` — and that a failed initialisation can be retried.
 */

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface EngineState {
  status: EngineStatus;
  error: string | null;
}

export type EngineEvent =
  | { type: 'INIT_START' }
  | { type: 'INIT_OK' }
  | { type: 'INIT_FAIL'; error: string }
  | { type: 'TIMEOUT'; error: string }
  | { type: 'RESET' };

export const initialEngineState: EngineState = { status: 'idle', error: null };

export function reduceEngineState(state: EngineState, event: EngineEvent): EngineState {
  switch (event.type) {
    case 'INIT_START':
      return { status: 'loading', error: null };
    case 'INIT_OK':
      return { status: 'ready', error: null };
    case 'INIT_FAIL':
      return { status: 'error', error: event.error };
    case 'TIMEOUT':
      // A timed-out worker is terminated and rebooted by the hook; until the
      // reboot posts READY the engine must not be advertised as ready.
      return { status: 'error', error: event.error };
    case 'RESET':
      return { status: 'idle', error: null };
    default:
      return state;
  }
}

export class EngineError extends Error {
  readonly kind: 'init' | 'timeout' | 'engine';

  constructor(message: string, kind: EngineError['kind'] = 'engine') {
    super(message);
    this.name = 'EngineError';
    this.kind = kind;
  }
}
