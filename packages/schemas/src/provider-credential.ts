import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function masterKey() {
  const secret = process.env.USER_PROVIDER_KEY_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('USER_PROVIDER_KEY_SECRET hoặc JWT_SECRET phải có ít nhất 32 ký tự');
  return createHash('sha256').update(secret).digest();
}

export function encryptProviderCredential(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptProviderCredential(value: string) {
  const [version, iv, tag, encrypted] = value.split(':');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new Error('Định dạng credential không hợp lệ');
  const decipher = createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}
