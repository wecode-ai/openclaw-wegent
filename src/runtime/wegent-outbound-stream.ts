type StreamStateSnapshot = {
  hasSeenPartial: boolean;
  pendingDeliverBufferLen: number;
  emittedTextLen: number;
};

type ResolveDeltaResult = {
  delta: string;
  nextSnapshot: string;
  nonMonotonic: boolean;
};

type CreateWegentOutboundStreamParams = {
  emitDelta: (delta: string) => Promise<void>;
};

function resolveDeltaFromSnapshot(previous: string, next: string): ResolveDeltaResult {
  if (!next || next === previous) {
    return { delta: "", nextSnapshot: next, nonMonotonic: false };
  }
  if (next.startsWith(previous)) {
    return {
      delta: next.slice(previous.length),
      nextSnapshot: next,
      nonMonotonic: false,
    };
  }
  if (previous.startsWith(next)) {
    return {
      delta: "",
      nextSnapshot: next,
      nonMonotonic: true,
    };
  }

  let prefixLen = 0;
  const maxLen = Math.min(previous.length, next.length);
  while (prefixLen < maxLen && previous.charCodeAt(prefixLen) === next.charCodeAt(prefixLen)) {
    prefixLen += 1;
  }
  return {
    delta: next.slice(prefixLen),
    nextSnapshot: next,
    nonMonotonic: true,
  };
}

export function createWegentOutboundStream(params: CreateWegentOutboundStreamParams) {
  let hasSeenPartial = false;
  let lastPartialSnapshot = "";
  let emittedText = "";

  const emit = async (delta: string): Promise<void> => {
    if (!delta) {
      return;
    }
    emittedText += delta;
    await params.emitDelta(delta);
  };

  return {
    async pushPartialSnapshot(snapshot: string): Promise<void> {
      if (!snapshot) {
        return;
      }

      // Some runtimes emit non-final deliver chunks before partial snapshots.
      // Seed baseline with already-emitted text to avoid replaying duplicates.
      if (!hasSeenPartial && emittedText.length > 0 && lastPartialSnapshot.length === 0) {
        lastPartialSnapshot = emittedText;
      }
      hasSeenPartial = true;
      const deltaResult = resolveDeltaFromSnapshot(lastPartialSnapshot, snapshot);
      lastPartialSnapshot = deltaResult.nextSnapshot;
      if (!deltaResult.delta) {
        return;
      }
      await emit(deltaResult.delta);
    },

    async pushDeliverText(params: { text: string; isFinal: boolean }): Promise<void> {
      const text = params.text ?? "";
      if (!params.isFinal) {
        if (hasSeenPartial) {
          if (text.length > 0) {
            await this.pushPartialSnapshot(text);
          }
          return;
        }
        await emit(text);
        return;
      }

      if (hasSeenPartial) {
        if (text.length > 0) {
          await this.pushPartialSnapshot(text);
        }
        return;
      }

      const deltaResult = resolveDeltaFromSnapshot(emittedText, text);
      await emit(deltaResult.delta);
    },

    async settle(): Promise<void> {
      return;
    },

    snapshot(): StreamStateSnapshot {
      return {
        hasSeenPartial,
        pendingDeliverBufferLen: 0,
        emittedTextLen: emittedText.length,
      };
    },

    getEmittedText(): string {
      return emittedText;
    },
  };
}
