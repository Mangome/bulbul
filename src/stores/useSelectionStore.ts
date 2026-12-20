import { create } from 'zustand';

interface Snapshot {
  selectedHashes: Set<string>;
  skipped: Set<string>;
}

interface SelectionStoreState extends Snapshot {
  selectedCount: number;
  history: Snapshot[];
  toggleSelection: (hash: string) => void;
  clearSelection: () => void;
  getSelectedInGroup: (hashes: string[]) => number;
  selectAllInGroup: (hashes: string[]) => void;
  deselectAllInGroup: (hashes: string[]) => void;
  toggleSkip: (hashes: string[]) => void;
  undo: () => void;
  resetSelection: () => void;
  reconcile: (hashes: Set<string>) => void;
}

function snapshot(selectedHashes = new Set<string>(), skipped = new Set<string>()) {
  return { selectedHashes, selectedCount: selectedHashes.size, skipped };
}

export const useSelectionStore = create<SelectionStoreState>((set, get) => {
  const edit = (hashes: string[], action: 'pick' | 'remove' | 'skip' | 'unskip') =>
    set((state) => {
      const selected = new Set(state.selectedHashes);
      const skipped = new Set(state.skipped);
      for (const hash of hashes) {
        if (action === 'pick') selected.add(hash);
        if (action === 'remove' || action === 'skip') selected.delete(hash);
        if (action === 'skip') skipped.add(hash);
        else skipped.delete(hash);
      }
      if (selected.size === state.selectedCount && skipped.size === state.skipped.size) return state;
      const previous = { selectedHashes: state.selectedHashes, skipped: state.skipped };
      return { ...snapshot(selected, skipped), history: [...state.history.slice(-49), previous] };
    });

  return {
    ...snapshot(),
    history: [],
    toggleSelection: (hash) => edit([hash], get().selectedHashes.has(hash) ? 'remove' : 'pick'),
    clearSelection: () => edit([...get().selectedHashes], 'remove'),
    getSelectedInGroup: (hashes) => hashes.filter((h) => get().selectedHashes.has(h)).length,
    selectAllInGroup: (hashes) => edit(hashes, 'pick'),
    deselectAllInGroup: (hashes) => edit(hashes, 'remove'),
    toggleSkip: (hashes) => edit(hashes, hashes.every((h) => get().skipped.has(h)) ? 'unskip' : 'skip'),
    undo: () =>
      set((state) => {
        const previous = state.history[state.history.length - 1];
        return previous
          ? {
              ...snapshot(previous.selectedHashes, previous.skipped),
              history: state.history.slice(0, -1),
            }
          : state;
      }),
    resetSelection: () => set({ ...snapshot(), history: [] }),
    reconcile: (hashes) =>
      set((state) => {
        const keep = (values: Set<string>) => new Set([...values].filter((h) => hashes.has(h)));
        const prune = (s: Snapshot) => snapshot(keep(s.selectedHashes), keep(s.skipped));
        return { ...prune(state), history: state.history.map(prune) };
      }),
  };
});
