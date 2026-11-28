import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { firefox, webkit } from 'playwright';

// Run in the external consumer so the public entry point comes from its installed tarball.
const bundle = createRequire(import.meta.url).resolve('@dtelecom/livekit-client');
for (const engine of [firefox, webkit]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    await page.route('http://localhost/', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>SDK consumer</title>' }),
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
    console.log(engine.name() + ' loaded the SDK and attached and detached a synthetic audio track.');
  } finally {
    await browser.close();
  }
}
