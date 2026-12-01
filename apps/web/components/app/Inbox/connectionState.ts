/**
 * Estado del tiempo real de la Bandeja (web-52b): red del navegador y socket. Sin React, para probarlo.
 *
 * - El socket empieza «conectando» (salvo que ya esté conectado): si la primera conexión no llega en el
 *   umbral, también se avisa (antes solo se avisaba cuando se cortaba una conexión que ya existía).
 * - `downSince` es desde cuándo no hay tiempo real; el aviso sale cuando pasa el umbral.
 */
export type SocketPhase = 'connecting' | 'connected' | 'down';

export interface ConnectionState {
  socket: SocketPhase;
  network: boolean;
  /** Desde cuándo (ms) no hay tiempo real; null si está en línea. */
  downSince: number | null;
}

export type ConnectionEvent = 'connect' | 'disconnect' | 'connect_error' | 'network-on' | 'network-off';

export const OFFLINE_NOTICE_DELAY_MS = 4000;

export function initialConnection(now: number, socketConnected: boolean, network = true): ConnectionState {
  const socket: SocketPhase = socketConnected ? 'connected' : 'connecting';
  return { socket, network, downSince: socket === 'connected' && network ? null : now };
}

export function isOnline(s: ConnectionState): boolean {
  return s.network && s.socket === 'connected';
}

export function applyConnection(s: ConnectionState, event: ConnectionEvent, now: number): ConnectionState {
  let next: ConnectionState;
  switch (event) {
    case 'connect':
      next = { ...s, socket: 'connected' };
      break;
    case 'disconnect':
    case 'connect_error':
      next = { ...s, socket: 'down' };
      break;
    case 'network-on':
      next = { ...s, network: true };
      break;
    case 'network-off':
      next = { ...s, network: false };
      break;
  }
  next.downSince = isOnline(next) ? null : (s.downSince ?? now);
  return next;
}

/** El aviso «Sin conexión en tiempo real»: sin tiempo real durante al menos el umbral. */
export function showOfflineNotice(s: ConnectionState, now: number, delay = OFFLINE_NOTICE_DELAY_MS): boolean {
  return s.downSince !== null && now - s.downSince >= delay;
}
