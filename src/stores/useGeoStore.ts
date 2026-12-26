import { create } from 'zustand';
import { CHINA, type Region } from '../data/regions';

interface GeoState {
  selectedRegion: Region | null;
  setRegion: (region: Region | null) => void;
}

export const useGeoStore = create<GeoState>((set) => ({
  selectedRegion: CHINA,
  setRegion: (region) => set({ selectedRegion: region }),
}));
