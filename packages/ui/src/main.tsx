import React from 'react';
import ReactDOM from 'react-dom/client';
import { MixPlanApp } from './components/MixPlanApp';
import { emptyLibraryState } from './state/library';
import { emptyQueueState } from './state/queue';

const libraryState = emptyLibraryState();
const queueState = emptyQueueState();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={() => {}}
      onRemoveFromQueue={() => {}}
      onReorderQueue={() => {}}
      onSetStarterTrack={() => {}}
      onTrackSelect={() => {}}
    />
  </React.StrictMode>
);