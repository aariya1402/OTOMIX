import express from 'express';
import cors from 'cors';
import { mountCatalogFeaturesRoute } from './routes/catalog-features.js';
import type { MountCatalogFeaturesRouteDeps } from './routes/catalog-features.js';
import { mountMixPlanRoute } from './routes/mixplan.js';
import type { MixPlanDeps } from './routes/mixplan.js';
import { mountSetsRoute } from './routes/sets.js';
import type { SetsDeps } from './routes/sets.js';
import { mountAudioRoutes } from './routes/audio.js';
import type { AudioRoutesDeps } from './routes/audio.js';

export const gateway = { name: '@otomix/gateway' };

export { mountAudioRoutes } from './routes/audio.js';
export type { AudioRoutesDeps } from './routes/audio.js';

export function createGatewayApp(
  deps: MountCatalogFeaturesRouteDeps & {
    mixplan?: MixPlanDeps;
    sets?: SetsDeps;
    audio?: AudioRoutesDeps;
  }
): any {
  const app = express();
  app.use(cors({
    origin: ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175'],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }));
  app.use(express.json());

  // Apply interceptor as middleware for all routes if provided
  if (deps.interceptor) {
    app.use(deps.interceptor);
  }

  mountCatalogFeaturesRoute(app, deps);
  if (deps.mixplan) {
    mountMixPlanRoute(app, deps.mixplan);
  }
  if (deps.sets) {
    mountSetsRoute(app, deps.sets);
  }
  if (deps.audio) {
    mountAudioRoutes(app, deps.audio);
  }
  return app;
}
export * from './status-map.js';

export { createCspMiddleware, buildCspHeader, CspConfigError } from './csp.js';
export type { CspConfig } from './csp.js';
export { CSP_DEFAULTS } from './constants.js';

export { createDspParametersHandler } from './routes/dsp-parameters.js';
export type { DspParametersHandlerDeps } from './routes/dsp-parameters.js';
export { createInMemoryDspParametersStore } from './store/dsp-parameters-store.js';
export type { DspParametersStore } from './store/dsp-parameters-store.js';
export {
  DSP_PARAMS_CONFIG,
  isChopGrid,
  isValidCrossfadeBeats,
  maxCrossfadeBeats} from './config/dsp-params.js';
export type { DspParameters, ChopGrid } from './config/dsp-params.js';

export { createInterceptor, matchRoutePath } from './interceptor.js';
export type {
  InterceptorDeps,
  TokenClaims,
  TokenVerifier,
  InterceptResult} from './interceptor.js';

export { sniffForGateway } from './ingest/sniff.js';
export type { SniffResult, SniffDeps } from './ingest/sniff.js';

export { createSizeLimitMiddleware } from './ingest/limits.js';
export type { SizeLimitDeps } from './ingest/limits.js';

export { confineForGateway } from './ingest/confine.js';
export type { ConfineResult, ConfineDeps, ConfineReason } from './ingest/confine.js';

export { rejectForGateway } from './ingest/reject.js';
export type { RejectDeps, RejectFormat, RejectReason, RejectResult } from './ingest/reject.js';

export { extractTagsForGateway } from './ingest/tags.js';
export type { TagsDeps, TagsResult } from './ingest/tags.js';

export {
  createCatalogFeaturesHandler,
  mountCatalogFeaturesRoute} from './routes/catalog-features.js';
export type { CatalogFeaturesDeps, MountCatalogFeaturesRouteDeps } from './routes/catalog-features.js';
export { createMixPlanHandler, mountMixPlanRoute } from './routes/mixplan.js';
export type { MixPlanDeps, MixPlanRequest, MixPlanResponse } from './routes/mixplan.js';
export { createMixPlanAdapter } from './routes/mixplan-adapter.js';
export type { MixPlanAdapterDeps, TrackRepository as MixPlanTrackRepositoryAdapter } from './routes/mixplan-adapter.js';
export { TrackRepository } from './repository/track-repository.js';
export type { TrackRow } from './repository/track-repository.js';
