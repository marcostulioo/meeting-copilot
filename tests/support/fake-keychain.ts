import type { SecretEncryptor } from '../../src/engine'

/**
 * Stands in for Electron's safeStorage: a reversible scrambling (so stored bytes never hold the
 * secret as text) that tests can make unavailable or failing, as a locked Keychain would be.
 */
export class FakeKeychain implements SecretEncryptor {
  available = true
  /** When set, decrypting fails with this error (e.g. the Keychain entry was deleted). */
  decryptError: Error | undefined

  async isAvailable(): Promise<boolean> {
    return this.available
  }

  async encrypt(plainText: string): Promise<Uint8Array> {
    if (!this.available) throw new Error('Encryption is not available')
    return Uint8Array.from(Buffer.from(plainText, 'utf8'), (byte) => byte ^ 0x5a).reverse()
  }

  async decrypt(encrypted: Uint8Array): Promise<string> {
    if (this.decryptError) throw this.decryptError
    return Buffer.from(
      Uint8Array.from(encrypted)
        .reverse()
        .map((byte) => byte ^ 0x5a)
    ).toString('utf8')
  }
}
