import { workerLogger } from '../../logger';
import { KEYRING_SIZE, KEY_PROVIDER_DEFAULTS } from '../constants';
import { CryptorErrorReason } from '../errors';
import type {
  E2EEWorkerMessage,
  EnableMessage,
  ErrorMessage,
  KeyProviderOptions,
  RatchetMessage,
  RatchetRequestMessage,
} from '../types';
import { FrameCryptor } from './FrameCryptor';
import { ParticipantKeyHandler } from './ParticipantKeyHandler';

const cryptors = {
  encode: new Map<string, FrameCryptor>(),
  decode: new Map<string, FrameCryptor>(),
};
const participantKeys = new Map<string | undefined, ParticipantKeyHandler>();
const sharedKeys = new Map<number, CryptoKey>();

let publisherId: string | undefined;
let isEncryptionEnabled = false;

let keyProviderOptions: KeyProviderOptions = KEY_PROVIDER_DEFAULTS;

workerLogger.setDefaultLevel('info');

onmessage = (ev) => {
  const { kind, data }: E2EEWorkerMessage = ev.data;

  switch (kind) {
    case 'init':
      workerLogger.info('worker initialized');
      keyProviderOptions = data.keyProviderOptions;
      // acknowledge init successful
      const enableMsg: EnableMessage = {
        kind: 'enable',
        data: { enabled: isEncryptionEnabled },
      };
      postMessage(enableMsg);
      break;
    case 'enable':
      setEncryptionEnabled(data.enabled, data.participantId);
      workerLogger.info('updated e2ee enabled status');
      // acknowledge enable call successful
      postMessage(ev.data);
      break;
    case 'decode':
    case 'encode':
      getTrackCryptor(kind, data.participantId, data.trackId).setupTransform(
        kind,
        data.readableStream,
        data.writableStream,
        data.trackId,
        data.codec,
      );
      break;
    case 'setKey':
      if (keyProviderOptions.sharedKey) {
        workerLogger.debug('set shared key');
        setSharedKey(data.key, data.keyIndex);
      } else if (data.participantId) {
        getParticipantKeyHandler(data.participantId).setKey(data.key, data.keyIndex);
      } else {
        workerLogger.error('no participant Id was provided and shared key usage is disabled');
      }
      break;
    case 'removeTransform':
      const receiver = cryptors.decode.get(data.trackId);
      if (receiver?.getParticipantId() === data.participantId) receiver.unsetParticipant();
      break;
    case 'updateCodec':
      getTrackCryptor('decode', data.participantId, data.trackId).setVideoCodec(data.codec);
      break;
    case 'setRTPMap':
      cryptors.encode.forEach((cr) => {
        cr.setRtpMap(data.map);
      });
      break;
    case 'ratchetRequest':
      handleRatchetRequest(data).catch((error) => postMessage({ kind: 'error', data: { error } }));
      break;
    default:
      break;
  }
};

async function handleRatchetRequest(data: RatchetRequestMessage['data']) {
  await getParticipantKeyHandler(data.participantId ?? publisherId).ratchetKey(data.keyIndex);
}

function getTrackCryptor(operation: 'encode' | 'decode', participantId: string, trackId: string) {
  const tracks = cryptors[operation];
  if (operation === 'encode') {
    // Local enable and shared-key ratchet messages can precede the first publication.
    const pending = participantKeys.get(undefined);
    if (pending && keyProviderOptions.sharedKey) {
      participantKeys.set(participantId, pending);
      participantKeys.delete(undefined);
    }
    publisherId = participantId;
  }
  const keys = getParticipantKeyHandler(participantId);
  if (operation === 'encode') keys.setEnabled(isEncryptionEnabled);
  let cryptor = tracks.get(trackId);
  if (!cryptor) {
    cryptor = new FrameCryptor({ participantId, keys, keyProviderOptions });
    setupCryptorErrorEvents(cryptor);
    tracks.set(trackId, cryptor);
  } else if (participantId !== cryptor.getParticipantId()) {
    cryptor.setParticipant(participantId, keys);
  }
  return cryptor;
}

function getParticipantKeyHandler(participantId?: string) {
  let keys = participantKeys.get(participantId);
  if (!keys) {
    keys = new ParticipantKeyHandler(participantId, true, keyProviderOptions);
    keys.on('keyRatcheted', (material, index) => {
      if (participantKeys.get(publisherId) === keys) emitRatchetedKeys(material, index);
    });
    for (const [index, key] of sharedKeys) {
      keys.setKey(key, index);
    }
    participantKeys.set(participantId, keys);
  }
  return keys;
}

function setEncryptionEnabled(enable: boolean, participantId?: string) {
  if (!participantId) {
    isEncryptionEnabled = enable;
    if (publisherId) getParticipantKeyHandler(publisherId).setEnabled(enable);
  } else {
    getParticipantKeyHandler(participantId).setEnabled(enable);
  }
}

function setSharedKey(key: CryptoKey, index = 0) {
  // Keep the most recently set slot last when a participant arrives later.
  index %= KEYRING_SIZE;
  sharedKeys.delete(index);
  sharedKeys.set(index, key);
  for (const keyHandler of participantKeys.values()) {
    keyHandler.setKey(key, index);
  }
}

function setupCryptorErrorEvents(cryptor: FrameCryptor) {
  cryptor.on('cryptorError', (error) => {
    const msg: ErrorMessage = {
      kind: 'error',
      data: { error: new Error(`${CryptorErrorReason[error.reason]}: ${error.message}`) },
    };
    postMessage(msg);
  });
}

function emitRatchetedKeys(material: CryptoKey, keyIndex?: number) {
  const msg: RatchetMessage = {
    kind: `ratchetKey`,
    data: {
      keyIndex,
      material,
    },
  };
  postMessage(msg);
}

// Operations using RTCRtpScriptTransform.
// @ts-ignore
if (self.RTCTransformEvent) {
  workerLogger.debug('setup transform event');
  // @ts-ignore
  self.onrtctransform = (event) => {
    const transformer = event.transformer;
    workerLogger.debug('transformer', transformer);
    transformer.handled = true;
    const { kind, participantId, trackId, codec } = transformer.options;
    const cryptor = getTrackCryptor(kind, participantId, trackId);
    workerLogger.debug('transform', { codec });
    cryptor.setupTransform(kind, transformer.readable, transformer.writable, trackId, codec);
  };
}
