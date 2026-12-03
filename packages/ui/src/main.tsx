import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { MixPlanApp } from './components/MixPlanApp';
import { emptyLibraryState } from './state/library';
import { addToQueue, emptyQueueState, removeFromQueue, reorderQueue, setStarterTrack } from './state/queue';

const libraryState = emptyLibraryState();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MixPlanAppRoot />
  </React.StrictMode>
);

function MixPlanAppRoot(): React.ReactElement {
  const [queueState, setQueueState] = useState(emptyQueueState);

  return (
    <MixPlanApp
      libraryState={libraryState}
      queueState={queueState}
      onAddToQueue={(trackId) => setQueueState((state) => addToQueue(state, trackId))}
      onRemoveFromQueue={(trackId) => setQueueState((state) => removeFromQueue(state, trackId))}
      onReorderQueue={(fromIndex, toIndex) =>
        setQueueState((state) => reorderQueue(state, fromIndex, toIndex))
      }
      onSetStarterTrack={(trackId) => setQueueState((state) => setStarterTrack(state, trackId))}
      onTrackSelect={() => {}}
    />
  );
}