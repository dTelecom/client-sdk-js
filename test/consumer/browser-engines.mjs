import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium, firefox, webkit } from 'playwright';

// Run in the external consumer so the public entry point comes from its installed tarball.
const bundle = createRequire(import.meta.url).resolve('@dtelecom/livekit-client');
const requested = process.argv.slice(2);
for (const name of requested.length ? requested : ['firefox', 'webkit']) {
  const engine = { chromium, firefox, webkit }[name];
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://localhost/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<button>Start audio</button>' }),
    );
    await page.goto('http://localhost/');
    await page.addScriptTag({ path: bundle });
    const result = await page.evaluate(async () => {
      const { Room, LocalAudioTrack } = window.LivekitClient;
      const room = new Room();
      const context = new AudioContext();
      const destination = context.createMediaStreamDestination();
      const track = new LocalAudioTrack(destination.stream.getAudioTracks()[0]);
      try {
        const element = track.attach();
        const attached = element.srcObject.getAudioTracks()[0] === track.mediaStreamTrack;
        track.detach(element);
        return { room: room.state, attached, detached: track.attachedElements.length === 0 };
      } finally {
        track.stop();
        await context.close();
        await room.disconnect();
      }
    });
    assert.deepEqual(result, { room: 'disconnected', attached: true, detached: true });
    console.log(
      engine.name() + ' loaded the SDK and attached and detached a synthetic audio track.',
    );

    // Start both elements from a user gesture, as a call would. A mute update must
    // recover on its own without another click, a new track, or an extra play().
    await page.evaluate(() => {
      document.querySelector('button').onclick = () => {
        window.audioCheck = checkRemoteAudio();
      };

      async function checkRemoteAudio() {
        const { Room, RemoteParticipant, Track } = window.LivekitClient;
        const room = new Room();
        const source = new AudioContext();
        const meter = new AudioContext();
        const sink = meter.createGain();
        sink.gain.value = 0;
        sink.connect(meter.destination);

        function microphone(id, frequency) {
          const oscillator = source.createOscillator();
          oscillator.frequency.value = frequency;
          const { stream } = oscillator.connect(source.createMediaStreamDestination());
          oscillator.start();
          const [media] = stream.getAudioTracks();
          const peer = new RemoteParticipant({}, id, id);
          room.participants.set(id, peer);
          const info = {
            sid: 'TR_' + id,
            type: Track.kindToProto(Track.Kind.Audio),
            source: Track.sourceToProto(Track.Source.Microphone),
          };
          let version = 0;
          function update(muted) {
            peer.updateInfo({
              sid: id,
              identity: id,
              version: ++version,
              tracks: [{ ...info, muted }],
            });
          }
          update(false);
          const publication = peer.addSubscribedMediaTrack(media, info.sid, stream);
          const element = document.createElement('audio');
          element.volume = 0.001;
          document.body.append(element);
          publication.track.attach(element);

          // Sample the stream attached by the SDK. Check element playback separately.
          const analyser = meter.createAnalyser();
          meter.createMediaStreamSource(element.srcObject).connect(analyser).connect(sink);
          const samples = new Float32Array(analyser.fftSize);
          function hasAudio() {
            analyser.getFloatTimeDomainData(samples);
            return samples.some((value) => Math.abs(value) > 0.05);
          }
          return { media, element, publication, update, hasAudio };
        }

        const steady = microphone('steady', 440);
        const toggled = microphone('toggled', 660);
        async function expectPlayback(muted) {
          const deadline = performance.now() + 5000;
          for (const [mic, silent] of [
            [steady, false],
            [toggled, muted],
          ]) {
            const { media, element, publication } = mic;
            if (
              !publication.isSubscribed ||
              publication.isMuted !== silent ||
              media.enabled === silent ||
              element.srcObject?.getAudioTracks()[0] !== media
            ) {
              throw new Error(publication.trackSid + ' lost its subscription or mute state');
            }
            const start = element.currentTime;
            while (
              mic.hasAudio() === silent ||
              (!silent && (element.paused || element.muted || element.currentTime <= start))
            ) {
              if (performance.now() > deadline) {
                throw new Error(
                  publication.trackSid + ' expected ' + (silent ? 'silence' : 'playback'),
                );
              }
              await new Promise((resolve) => setTimeout(resolve, 40));
            }
          }
        }

        try {
          await Promise.race([
            Promise.all([source.resume(), meter.resume(), room.startAudio()]),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error('Audio start timed out')), 5000),
            ),
          ]);
          await expectPlayback(false);
          for (let cycle = 0; cycle < 3; cycle++) {
            toggled.update(true);
            await expectPlayback(true);
            toggled.update(false);
            await expectPlayback(false);
          }
        } finally {
          for (const mic of [steady, toggled]) {
            mic.publication.setTrack(undefined);
            mic.media.stop();
            mic.element.remove();
          }
          await Promise.all([source.close(), meter.close(), room.disconnect()]);
        }
      }
    });
    await page.click('button');
    await page.evaluate(() => window.audioCheck);
    console.log(
      engine.name() + ' verified independent remote audio over three mute/unmute cycles.',
    );
  } finally {
    await browser.close();
  }
}
