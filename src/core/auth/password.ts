import bcrypt from 'bcryptjs';

const COST = 12;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** A real hash of a throw-away value, compared against when the email is unknown so both paths cost the same. */
export const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-for-timing', COST);

/** Minimum the setup and user screens enforce. Length only: no composition rules that push people to write it on paper. */
export const MIN_PASSWORD_LENGTH = 10;
