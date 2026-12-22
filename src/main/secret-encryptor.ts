import { safeStorage } from 'electron'
import type { SecretEncryptor } from '../engine'

/**
 * Electron's safeStorage as the engine's SecretEncryptor. On macOS the encryption key lives in
 * the Keychain, so other apps cannot decrypt what is stored. Thin on purpose: the engine decides
 * what to do when encryption is unavailable (it refuses to save rather than store plain text).
 */
export const safeStorageEncryptor: SecretEncryptor = {
  isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: async (plainText) => safeStorage.encryptStringAsync(plainText),
  decrypt: async (encrypted) =>
    (await safeStorage.decryptStringAsync(Buffer.from(encrypted))).result
}
