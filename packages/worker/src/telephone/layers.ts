import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { databaseLayer } from "../database/layer";
import { ParticipantsLive } from "../participants/service";
import { TranscriptStoreLive } from "../transcripts/store";
import { InterviewModesLive } from "../interview/modes";
import { SophiaMemoryStoreLive } from "../interview/sophia/store";
import { PitchMemoryStoreLive } from "../interview/pitch/store";
import { MatchMemoryStoreLive } from "../interview/match/store";
import { summaryQueueLayer } from "../transcripts/queue";
import { telephoneConfigLayer } from "./config";
import { TelephoneAccessLive } from "./access";
import { TelephoneGatewayLive } from "./gateway";
import { TelephoneBackendLive } from "./backend";

export const telephoneServices = (bindings: unknown) => {
  const database = databaseLayer(bindings);
  const access = TelephoneAccessLive.pipe(Layer.provide(database), Layer.provide(telephoneConfigLayer(bindings)));
  const modes = InterviewModesLive.pipe(Layer.provide(Layer.mergeAll(SophiaMemoryStoreLive, PitchMemoryStoreLive, MatchMemoryStoreLive)), Layer.provide(database));
  const backend = TelephoneBackendLive.pipe(Layer.provide(Layer.mergeAll(access, modes,
    ParticipantsLive.pipe(Layer.provide(database)), TranscriptStoreLive.pipe(Layer.provide(database)),
    summaryQueueLayer(bindings), database)));
  const gateway = TelephoneGatewayLive.pipe(Layer.provide(telephoneConfigLayer(bindings)), Layer.provide(FetchHttpClient.layer));
  return Layer.mergeAll(access, backend, gateway);
};
