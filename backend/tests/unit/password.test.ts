import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';

describe('password hashing', () => {
  it('produces a self-describing scrypt hash without the plaintext', async () => {
    const hash = await hashPassword('Factory123!');
    expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(hash).not.toContain('Factory123!');
  });

  it('verifies the correct password and rejects a wrong one', async () => {
    const hash = await hashPassword('Factory123!');
    await expect(verifyPassword('Factory123!', hash)).resolves.toBe(true);
    await expect(verifyPassword('factory123!', hash)).resolves.toBe(false);
    await expect(verifyPassword('', hash)).resolves.toBe(false);
  });

  it('uses a fresh salt for every hash', async () => {
    const [a, b] = await Promise.all([hashPassword('same-password'), hashPassword('same-password')]);
    expect(a).not.toBe(b);
    await expect(verifyPassword('same-password', a)).resolves.toBe(true);
    await expect(verifyPassword('same-password', b)).resolves.toBe(true);
  });

  it('returns false for malformed or unsupported stored values', async () => {
    for (const stored of ['', 'plain-text', 'scrypt$16384$8$1$only-five-parts', 'bcrypt$1$2$3$4$5']) {
      await expect(verifyPassword('anything', stored)).resolves.toBe(false);
    }
  });

  it('rejects empty and oversized password input', async () => {
    await expect(hashPassword('')).rejects.toThrow('non-empty');
    await expect(hashPassword('a'.repeat(1_025))).rejects.toThrow('1024 bytes');
  });
});
