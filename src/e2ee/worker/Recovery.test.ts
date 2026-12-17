/**
 * @jest-environment node
 */
import { KEY_PROVIDER_DEFAULTS } from '../constants';
import { CryptorErrorReason } from '../errors';
import { importKey } from '../utils';
import { FrameCryptor } from './FrameCryptor';
import { ParticipantKeyHandler } from './ParticipantKeyHandler';

if (!globalThis.crypto?.subtle)
  Object.defineProperty(globalThis, 'crypto', {
    value: jest.requireActual('node:crypto').webcrypto,
  });

const options = { ...KEY_PROVIDER_DEFAULTS, ratchetWindowSize: 2 };
const material = (byte: number) => importKey(new Uint8Array(32).fill(byte), 'HKDF', 'derive');
const audio = () =>
  ({
    data: new Uint8Array([0xf8, 1, 2, 3]).buffer,
    timestamp: 100,
    getMetadata: () => ({ synchronizationSource: 42 }),
  } as RTCEncodedAudioFrame);

function endpoint() {
  const keys = new ParticipantKeyHandler('speaker', true, options);
  const cryptor = new FrameCryptor({ keys, participantId: 'speaker', keyProviderOptions: options });
  const errors = jest.fn();
  const enqueue = jest.fn();
  cryptor.on('cryptorError', errors);
  const controller = { enqueue } as unknown as TransformStreamDefaultController;
  return {
    keys,
    errors,
    enqueue,
    async encode() {
      const frame = audio();
      await cryptor.encodeFunction(frame, controller);
      return frame;
    },
    decode: (frame: RTCEncodedAudioFrame) => cryptor.decodeFunction(frame, controller),
  };
}

it('drops outgoing media until the key arrives, then encrypts without replacing the sender', async () => {
  const sender = endpoint();
  await sender.encode();
  expect(sender.enqueue).not.toHaveBeenCalled();
  expect(sender.errors).toHaveBeenCalledWith(
    expect.objectContaining({ reason: CryptorErrorReason.MissingKey }),
  );
  await sender.keys.setKey(await material(1));
  const frame = await sender.encode();
  expect(frame.data.byteLength).toBeGreaterThan(audio().data.byteLength);
  expect(sender.enqueue).toHaveBeenCalledWith(frame);
});

it('limits key searches per slot, drops invalid frames and recovers with the original key', async () => {
  const receiver = endpoint();
  const sender = endpoint();
  const wrong = endpoint();
  const search = jest.spyOn(receiver.keys, 'deriveNextKey');
  const advance = jest.fn();
  receiver.keys.on('keyRatcheted', advance);
  for (const index of [1, 2]) {
    const key = await material(index);
    await receiver.keys.setKey(key, index);
    await sender.keys.setKey(key, index);
    await wrong.keys.setKey(await material(3), index);
    await receiver.decode(await wrong.encode());
    await receiver.decode(await wrong.encode());
    expect(search).toHaveBeenCalledTimes(index * options.ratchetWindowSize);
    expect(receiver.errors).toHaveBeenCalledTimes(index);
  }
  expect(receiver.enqueue).not.toHaveBeenCalled();
  expect(advance).not.toHaveBeenCalled();
  await receiver.decode(await sender.encode());
  expect(receiver.enqueue).toHaveBeenCalledTimes(1);
  expect(new Uint8Array(receiver.enqueue.mock.calls[0][0].data)).toEqual(
    new Uint8Array(audio().data),
  );
  await receiver.decode(await wrong.encode());
  expect(search).toHaveBeenCalledTimes(3 * options.ratchetWindowSize);
  await receiver.keys.setKey(await material(3), 2);
  await receiver.decode(await wrong.encode());
  expect(receiver.enqueue).toHaveBeenCalledTimes(2);
});

it('commits only the authenticated key after a two-step ratchet', async () => {
  const sender = endpoint();
  const receiver = endpoint();
  const key = await material(1);
  await sender.keys.setKey(key);
  await receiver.keys.setKey(key);
  const advanced = jest.fn();
  receiver.keys.on('keyRatcheted', advanced);
  await sender.keys.ratchetKey();
  await sender.keys.ratchetKey();
  await receiver.decode(await sender.encode());
  await receiver.decode(await sender.encode());
  expect(advanced).toHaveBeenCalledTimes(1);
  expect(receiver.enqueue).toHaveBeenCalledTimes(2);
  expect(receiver.errors).not.toHaveBeenCalled();
});

it('routes both worker transports through the sender identity and isolates receiver state', async () => {
  const post = jest.fn();
  const scope = Object.assign(globalThis, {
    self: { RTCTransformEvent: true, onrtctransform: jest.fn() },
    postMessage: post,
    onmessage: jest.fn(),
  });
  const setup = jest.spyOn(FrameCryptor.prototype, 'setupTransform').mockImplementation(() => {});
  const install = jest.spyOn(ParticipantKeyHandler.prototype, 'setKey');
  const message = (kind: string, data: object) => scope.onmessage({ data: { kind, data } });
  try {
    await import('./e2ee.worker');
    message('init', { keyProviderOptions: options });
    message('enable', { enabled: true });
    message('setKey', { participantId: 'local-user', key: await material(9), keyIndex: 2 });
    message('setKey', { participantId: 'listener', key: await material(1), keyIndex: 3 });
    await Promise.all(install.mock.results.map((entry) => entry.value));
    message('encode', { participantId: 'local-user', trackId: 'one' });
    scope.self.onrtctransform({
      transformer: {
        options: {
          kind: 'encode',
          participantId: 'local-user',
          trackId: 'two',
        },
      },
    });
    message('decode', { participantId: 'listener', trackId: 'one' });
    const [first, second, receiver] = setup.mock.contexts as FrameCryptor[];
    expect(receiver).not.toBe(first);
    expect(receiver.getParticipantId()).toBe('listener');
    message('enable', { enabled: false, participantId: 'listener' });
    const enqueue = jest.fn();
    const destination = { enqueue } as unknown as TransformStreamDefaultController;
    for (const cryptor of [first, second]) {
      expect(cryptor.getParticipantId()).toBe('local-user');
      const frame = audio();
      await cryptor.encodeFunction(frame, destination);
      expect(new Uint8Array(frame.data)[frame.data.byteLength - 1]).toBe(2);
    }
    expect(enqueue).toHaveBeenCalledTimes(2);
    message('enable', { enabled: false });
    const clear = audio();
    await first.encodeFunction(clear, destination);
    expect(clear.data.byteLength).toBe(audio().data.byteLength);
    // A participant joining after a nonzero shared key was published must inherit the key index.
    message('init', { keyProviderOptions: { ...options, sharedKey: true } });
    message('setKey', { key: await material(7), keyIndex: 5 });
    message('enable', { enabled: true });
    message('decode', { participantId: 'late', trackId: 'three' });
    await Promise.all(install.mock.results.map((entry) => entry.value));
    const lateReceiver = setup.mock.contexts[3] as FrameCryptor;
    const encrypted = audio();
    await first.encodeFunction(encrypted, destination);
    expect(new Uint8Array(encrypted.data)[encrypted.data.byteLength - 1]).toBe(5);
    enqueue.mockClear();
    await lateReceiver.decodeFunction(encrypted, destination);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(encrypted.data)).toEqual(new Uint8Array(audio().data));
  } finally {
    jest.restoreAllMocks();
  }
});
