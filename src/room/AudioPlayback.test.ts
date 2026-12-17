/* eslint @typescript-eslint/dot-notation: ["error", { "allowPrivateClassPropertyAccess": true }] */
import { TrackInfo, TrackSource } from '../proto/livekit_models';
import MockMediaStreamTrack from '../test/MockMediaStreamTrack';
import DeviceManager from './DeviceManager';
import Room, { ConnectionState } from './Room';
import { ParticipantEvent, RoomEvent, TrackEvent } from './events';
import RemoteAudioTrack from './track/RemoteAudioTrack';
import RemoteTrackPublication from './track/RemoteTrackPublication';
import { Track } from './track/Track';
import { supportsSetSinkId } from './utils';

const safari = 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15';
const ios = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';

function userAgent(ua: string) {
  jest.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
}

function microphone(sid: string) {
  const info = TrackInfo.fromPartial({ sid, source: TrackSource.MICROPHONE });
  const pub = new RemoteTrackPublication(Track.Kind.Audio, info, true);
  const media = new MockMediaStreamTrack();
  media.kind = 'audio';
  const track = new RemoteAudioTrack(media, sid);
  pub.setTrack(track);
  return { pub, track, media, update: (muted: boolean) => pub.updateInfo({ ...info, muted }) };
}

afterEach(() => {
  jest.restoreAllMocks();
});

it('keeps the other microphone enabled and both subscriptions intact across repeated updates', () => {
  const steady = microphone('steady');
  const toggled = microphone('toggled');
  const unmuted = jest.fn();
  toggled.pub.on(TrackEvent.Unmuted, unmuted);
  for (let i = 0; i < 5; i++) {
    for (const mute of [true, true, false, false]) {
      toggled.update(mute);
      expect(toggled.media.enabled).toBe(!mute);
      expect(steady.media.enabled).toBe(true);
      expect(toggled.pub.track).toBe(toggled.track);
      expect(steady.pub.track).toBe(steady.track);
    }
  }
  expect(unmuted).toHaveBeenCalledTimes(5);
});

it.each([safari, ios, 'CriOS/145.0 Mobile/15E148 Safari/604.1'])(
  'leaves audio output to WebKit even if setSinkId is exposed (%s)',
  async (ua) => {
    userAgent(ua);
    const el = Object.assign(document.createElement('audio'), { setSinkId: jest.fn() });
    expect(supportsSetSinkId(el)).toBe(false);
    const mic = microphone('mic');
    mic.track.attachedElements.push(el);
    await mic.track.setSinkId('new');
    expect(el.setSinkId).not.toHaveBeenCalled();
    const room = new Room({ audioOutput: { deviceId: 'old' } });
    await expect(room.switchActiveDevice('audiooutput', 'new')).rejects.toThrow('setSinkId');
    const manager = DeviceManager.getInstance();
    const output = (deviceId: string) => ({ kind: 'audiooutput', deviceId } as MediaDeviceInfo);
    jest.spyOn(manager, 'previousDevices', 'get').mockReturnValue([output('old')]);
    jest.spyOn(manager, 'getDevices').mockResolvedValue([output('new')]);
    const change = jest.spyOn(room, 'switchActiveDevice');
    for (const id of ['old', 'removed']) {
      room.localParticipant.activeDeviceMap.set('audiooutput', id);
      await room['handleDeviceChange']();
    }
    expect(change).not.toHaveBeenCalled();
    await room.disconnect();
  },
);

it('keeps output selection available to supporting browsers', async () => {
  userAgent('Mozilla/5.0 Chrome/145.0.0.0 Safari/537.36');
  const el = Object.assign(document.createElement('audio'), { setSinkId: jest.fn() });
  const mic = microphone('mic');
  mic.track.attachedElements.push(el);
  await mic.track.setSinkId('speaker');
  expect(el.setSinkId).toHaveBeenCalledWith('speaker');
});

it('retries blocked playback on local capture and removes the listener on leave', async () => {
  const room = new Room();
  const element = document.createElement('audio');
  const play = jest
    .spyOn(element, 'play')
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValue(undefined);
  const mic = microphone('mic');
  mic.track.attachedElements.push(element);
  const peer = room['createParticipant']('peer');
  peer.audioTracks.set('mic', mic.pub);
  room.participants.set('peer', peer);
  room.state = ConnectionState.Connected;
  room['setupLocalParticipantEvents']();
  const changed = jest.fn();
  room.on(RoomEvent.AudioPlaybackStatusChanged, changed);
  room.localParticipant.emit(ParticipantEvent.AudioStreamAcquired);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(room.canPlaybackAudio).toBe(false);
  room.localParticipant.emit(ParticipantEvent.AudioStreamAcquired);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(room.canPlaybackAudio).toBe(true);
  expect(changed.mock.calls).toEqual([[false], [true]]);
  room.participants.clear();
  room['handleDisconnect']();
  room.localParticipant.emit(ParticipantEvent.AudioStreamAcquired);
  expect(play).toHaveBeenCalledTimes(2);
});

it('resumes iOS playback on foreground and releases the silent source on disconnect', async () => {
  userAgent(ios);
  const stop = jest.fn();
  const oscillator = { connect: jest.fn(), start: jest.fn(), stop, disconnect: jest.fn() };
  const ctx = {
    state: 'running',
    createGain: () => ({ gain: {}, connect: jest.fn(), disconnect: jest.fn() }),
    createOscillator: () => oscillator,
    createMediaStreamDestination: () => ({ stream: { getTracks: () => [] } }),
    close: jest.fn(),
  } as unknown as AudioContext;
  const room = new Room({ expWebAudioMix: { audioContext: ctx } });
  const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  await room.startAudio();
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(play).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(play).toHaveBeenCalledTimes(2);
  await room.disconnect();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(play).toHaveBeenCalledTimes(2);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(ctx.close).not.toHaveBeenCalled();
  expect(document.querySelector('audio')).toBeNull();
});
