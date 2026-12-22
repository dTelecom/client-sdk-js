import { Room, ConnectionState } from '@dtelecom/livekit-client';
import type * as EncryptionWorker from '@dtelecom/livekit-client/e2ee-worker';

// A side-effect import alone does not require the compiler to resolve a module.
export type WorkerExports = typeof EncryptionWorker;

const room = new Room();
const state: ConnectionState = room.state;
const publishers: number = room.numPublishers;
const participants: number = room.numParticipants;
room.getParticipantByIdentity('alice');
// @ts-expect-error The API must reject a numeric identity.
room.getParticipantByIdentity(1);
// @ts-expect-error A count cannot be assigned to a string.
const invalid: string = room.numPublishers;
export { state, publishers, participants };
