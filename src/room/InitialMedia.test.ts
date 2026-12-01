import { ClientConfigSetting } from '../proto/livekit_models';
import RTCEngine from './RTCEngine';
import Room from './Room';
import { ConnectionError, ConnectionErrorReason } from './errors';

const timeout = new ConnectionError('media timed out', ConnectionErrorReason.ServerUnreachable);
const tls = 'turns:turn.example:443?transport=tcp';
const udp = 'turn:turn.example:443?transport=udp';
const server = { urls: [udp, tls], username: 'username', credential: 'first' };

function fixture() {
  const engine = new RTCEngine(new Room().options) as any;
  const pc = () => ({
    getConfiguration: () => ({ bundlePolicy: 'max-bundle' }),
    setConfiguration: jest.fn(),
  });
  const publisher = { pc: pc(), createAndSendOffer: jest.fn() };
  const subscriber = { pc: pc(), restartingIce: false };
  Object.assign(engine, {
    publisher,
    subscriber,
    _isClosed: false,
    url: 'wss://node.example',
    token: 'grant',
    participantSid: 'same-participant',
    latestJoinResponse: { iceServers: [server] },
    hasPublished: true,
  });
  const wait = jest.spyOn(engine, 'waitForPCInitialConnection').mockResolvedValue(undefined);
  const resume = jest
    .spyOn(engine.client, 'reconnect')
    .mockResolvedValue({ iceServers: [{ ...server, credential: 'fresh' }] });
  const controller = new AbortController();
  const retry = { used: false };
  const connect = () => engine.connectInitialMedia(15_000, controller, retry);
  return { engine, publisher, subscriber, wait, resume, controller, retry, connect };
}

it('connects normally without changing configuration or resuming', async () => {
  const f = fixture();
  await f.connect();
  expect(f.resume).not.toHaveBeenCalled();
  expect(f.publisher.pc.setConfiguration).not.toHaveBeenCalled();
  expect(f.retry.used).toBe(false);
});

it('resumes the existing participant and changes both transports to TLS with renewed credentials', async () => {
  const f = fixture();
  f.wait.mockRejectedValueOnce(timeout);
  await f.connect();
  expect(f.resume).toHaveBeenCalledWith(
    'wss://node.example',
    'grant',
    'same-participant',
    expect.any(Number),
    f.controller.signal,
  );
  for (const pc of [f.publisher.pc, f.subscriber.pc]) {
    expect(pc.setConfiguration.mock.calls.map(([config]) => config)).toEqual(
      ['first', 'fresh'].map((credential) => ({
        bundlePolicy: 'max-bundle',
        iceTransportPolicy: 'relay',
        iceServers: [{ ...server, urls: [tls], credential }],
      })),
    );
  }
  expect(f.publisher.createAndSendOffer).toHaveBeenCalledWith({ iceRestart: true });
  expect(f.subscriber.restartingIce).toBe(true);
  expect(f.retry.used).toBe(true);
  expect(f.engine.rtcConfig).toEqual({});
});

it('does not spend another retry on a subsequent eligible timeout', async () => {
  const f = fixture();
  f.wait.mockRejectedValue(timeout);
  await expect(f.connect()).rejects.toBe(timeout);
  await expect(f.connect()).rejects.toBe(timeout);
  expect(f.resume).toHaveBeenCalledTimes(1);
});

it.each([
  { iceServers: [{ urls: udp }] },
  { iceServers: [{ urls: 'turns:custom.example:443' }] },
  { iceServers: [] },
  { iceServers: [{ urls: [tls, 'stun:node.example'] }], iceTransportPolicy: 'relay' },
])('preserves restricted or already TLS-only configurations', async (config) => {
  const f = fixture();
  f.engine.rtcConfig = config;
  f.wait.mockRejectedValue(timeout);
  await expect(f.connect()).rejects.toBe(timeout);
  expect(f.resume).not.toHaveBeenCalled();
  expect(f.retry.used).toBe(false);
});

it('skips recovery when the server disables resume', async () => {
  const f = fixture();
  f.engine.clientConfiguration = { resumeConnection: ClientConfigSetting.DISABLED };
  f.wait.mockRejectedValue(timeout);
  await expect(f.connect()).rejects.toBe(timeout);
  expect(f.resume).not.toHaveBeenCalled();
});

it('stops before ICE negotiation when leave cancels the signaling resume', async () => {
  const f = fixture();
  f.wait.mockRejectedValueOnce(timeout);
  f.resume.mockImplementation(async () => {
    f.controller.abort();
    throw Error('closed');
  });
  await expect(f.connect()).rejects.toMatchObject({ reason: ConnectionErrorReason.Cancelled });
  expect(f.publisher.createAndSendOffer).not.toHaveBeenCalled();
  expect(f.wait).toHaveBeenCalledTimes(1);
});
