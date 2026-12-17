import EventEmitter from 'eventemitter3';
import { workerLogger } from '../../logger';
import { KEYRING_SIZE } from '../constants';
import type { KeyProviderOptions, KeySet, ParticipantKeyHandlerCallbacks } from '../types';
import { deriveKeys, importKey, ratchet } from '../utils';

// TODO ParticipantKeyHandlers currently don't get destroyed on participant disconnect
// we could do this by having a separate worker message on participant disconnected.

/**
 * ParticipantKeyHandler is responsible for providing a cryptor instance with the
 * en-/decryption key of a participant. It assumes that all tracks of a specific participant
 * are encrypted with the same key.
 * Additionally it exposes a method to ratchet a key which can be used by the cryptor either automatically
 * if decryption fails or can be triggered manually on both sender and receiver side.
 *
 */
export class ParticipantKeyHandler extends EventEmitter<ParticipantKeyHandlerCallbacks> {
  private currentKeyIndex: number;

  private cryptoKeyRing: Array<KeySet>;

  private enabled: boolean;

  private keyProviderOptions: KeyProviderOptions;

  private ratchetPromiseMap: Map<number, Promise<CryptoKey>>;

  private participantId: string | undefined;

  // A bad frame must not disable later frames or other key slots. Avoid repeating
  // a whole key search until this key authenticates a frame or is replaced.
  private exhausted = new WeakSet<KeySet>();

  constructor(
    participantId: string | undefined,
    isEnabled: boolean,
    keyProviderOptions: KeyProviderOptions,
  ) {
    super();
    this.currentKeyIndex = 0;
    this.cryptoKeyRing = new Array(KEYRING_SIZE);
    this.enabled = isEnabled;
    this.keyProviderOptions = keyProviderOptions;
    this.ratchetPromiseMap = new Map();
    this.participantId = participantId;
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }

  // Receiver searches derive successive candidates without committing them.
  async deriveNextKey(key: KeySet) {
    const { material } = key;
    const { ratchetSalt } = this.keyProviderOptions;
    const next = await importKey(
      await ratchet(material, ratchetSalt),
      material.algorithm.name,
      'derive',
    );
    return deriveKeys(next, ratchetSalt);
  }

  ratchetKey(keyIndex = this.currentKeyIndex): Promise<CryptoKey> {
    const existing = this.ratchetPromiseMap.get(keyIndex);
    if (existing) return existing;
    const initial = this.getKeySet(keyIndex);
    const pending = this.deriveNextKey(initial)
      .then((next) => {
        if (this.getKeySet(keyIndex) === initial) {
          this.setKeySet(next, keyIndex, true);
          this.setCurrentKeyIndex(keyIndex);
        }
        return next.material;
      })
      .finally(() => this.ratchetPromiseMap.delete(keyIndex));
    this.ratchetPromiseMap.set(keyIndex, pending);
    return pending;
  }

  async setKey(material: CryptoKey, keyIndex = 0) {
    workerLogger.debug('setting new key');
    const slot = keyIndex < 0 ? this.currentKeyIndex : keyIndex % this.cryptoKeyRing.length;
    this.currentKeyIndex = slot;
    const keySet = await deriveKeys(material, this.keyProviderOptions.ratchetSalt);
    this.setKeySet(keySet, slot);
  }

  setKeySet(keySet: KeySet, keyIndex: number, emitRatchetEvent = false) {
    this.cryptoKeyRing[keyIndex % this.cryptoKeyRing.length] = keySet;
    if (emitRatchetEvent) {
      this.emit('keyRatcheted', keySet.material, keyIndex, this.participantId);
    }
  }

  setCurrentKeyIndex(index: number) {
    this.currentKeyIndex = index % this.cryptoKeyRing.length;
  }

  isRatchetExhausted(key: KeySet) {
    return this.exhausted.has(key);
  }

  markRatchetExhausted(key: KeySet) {
    this.exhausted.add(key);
  }

  decryptionSuccess(key: KeySet) {
    this.exhausted.delete(key);
  }

  isEnabled() {
    return this.enabled;
  }

  getCurrentKeyIndex() {
    return this.currentKeyIndex;
  }

  /**
   * returns currently used KeySet or the one at `keyIndex` if provided
   * @param keyIndex
   * @returns
   */
  getKeySet(keyIndex?: number) {
    return this.cryptoKeyRing[keyIndex ?? this.currentKeyIndex];
  }
}
