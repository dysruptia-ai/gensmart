import { AppError } from '../middleware/errorHandler';

/** IDs de Meta (WABA, teléfono): solo dígitos. */
export const WA_ID_RE = /^\d{5,30}$/;

const PHONE_UNIQUE_INDEX = 'uq_agents_whatsapp_phone_number_id';

// A concurrent request can win the race between the duplicate check and the UPDATE;
// the unique index then rejects the loser with 23505.
export function isPhoneUniqueViolation(err: unknown): boolean {
  const pgErr = err as { code?: string; constraint?: string } | null;
  return pgErr?.code === '23505' && pgErr.constraint === PHONE_UNIQUE_INDEX;
}

export function phoneAlreadyConnectedError(): AppError {
  return new AppError(409, 'This WhatsApp number is already connected to another agent', 'PHONE_ALREADY_CONNECTED');
}
