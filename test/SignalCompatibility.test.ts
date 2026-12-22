import { SignalResponse } from '../src/proto/livekit_rtc';
import Room from '../src/room/Room';

// Binary frames were encoded independently with the dTelecom v1.0.23 schema.
// The JSON alongside each frame describes the same data. The numeric count
// control uses the browser schema's varint encoding of room field 11.
function decode(format: string, binary: string, json: object) {
  return format === 'binary'
    ? SignalResponse.decode(Uint8Array.from(atob(binary), (char) => char.charCodeAt(0)))
    : SignalResponse.fromJSON(json);
}

describe.each(['binary', 'JSON'])('%s dTelecom signaling', (format) => {
  it('keeps visible publications when the room has no publisher count', () => {
    const room = new Room();
    const { message } = decode(
      format,
      'CjgKDQoDUk0xSAJaBHJvb20SCgoDUEEyEgNhbm4aGwoDUEExEgNib2IYAiIHCgNUUjFIAmgBcAF4Kg==',
      {
        join: {
          room: { sid: 'RM1', numParticipants: 2, key: 'room' },
          participant: { sid: 'PA2', identity: 'ann' },
          otherParticipants: [
            {
              sid: 'PA1',
              identity: 'bob',
              state: 'ACTIVE',
              tracks: [{ sid: 'TR1', type: 'AUDIO', source: 'MICROPHONE' }],
              isPublisher: true,
              relayed: true,
              rttMs: 42,
            },
          ],
        },
      },
    );
    if (message?.$case !== 'join') throw new Error('Expected a join response');
    const { join } = message;
    expect(join.room).not.toHaveProperty('key');
    const [publisher] = join.otherParticipants;
    expect(publisher.isPublisher).toBe(true);
    expect(publisher).not.toHaveProperty('relayed');
    expect(publisher).not.toHaveProperty('rttMs');
    room['applyJoinResponse'](join);
    expect(room.sid).toBe('RM1');
    expect(room.numParticipants).toBe(2);
    expect(room.numPublishers).toBe(0);
    expect(room.getParticipantByIdentity('bob')?.tracks.has('TR1')).toBe(true);

    // A relayed participant and its media RTT do not set ICE policy or ping RTT.
    expect(room.engine['makeRTCConfiguration'](join).iceTransportPolicy).toBeUndefined();
    expect(room.engine.client.rtt).toBe(0);

    const update = (binary: string, fields: object) => {
      const frame = decode(format, binary, { roomUpdate: { room: { sid: 'RM1', ...fields } } });
      room.engine.client['handleSignalResponse'](frame);
    };
    update('WgsKCQoDUk0xSAhYBw==', { numParticipants: 8, numPublishers: 7 });
    expect(room.numPublishers).toBe(7);
    update('Wg8KDQoDUk0xSANaBHJvb20=', { numParticipants: 3, key: 'room' });
    expect(room.numParticipants).toBe(3);
    expect(room.numPublishers).toBe(0);
    update('WgkKBwoDUk0xSAQ=', { numParticipants: 4 });
    expect(room.numParticipants).toBe(4);
    expect(room.numPublishers).toBe(0);
  });
});

it('uses forceRelay for ICE policy and the signaling pong for latency', () => {
  const { engine } = new Room();
  const { message } = SignalResponse.fromJSON({
    join: { clientConfiguration: { forceRelay: 'ENABLED' } },
  });
  if (message?.$case !== 'join') throw new Error('Expected a join response');
  expect(engine['makeRTCConfiguration'](message.join).iceTransportPolicy).toBe('relay');

  const { client } = engine;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1012);
  client['pingTimeoutDuration'] = 5;
  try {
    client['handleSignalResponse'](
      SignalResponse.fromJSON({ pongResp: { lastPingTimestamp: 1000 } }),
    );
    expect(client.rtt).toBe(12);
  } finally {
    client['clearPingTimeout']();
    clock.mockRestore();
  }
});
